/**
 * Integrations (specification 7): provider connections, sync status, logs.
 * Credentials are encrypted (AES-256-GCM) in integrations.credentials_enc and
 * are never returned by any response, never logged, never shown after saving.
 */
const router = require('express').Router();
const crypto = require('crypto');
const A = require('../auth');
const REG = require('../integrations');
const W = require('../jobs/worker');
const { seal } = require('../crypto');
const { logEvent } = require('../events');
const { ok, fail, asyncH, str, bool, idParam } = require('../util');

router.use(A.requireAuth, A.requirePerm('integrations.manage'));
idParam(router);

const PUBLIC = `id, kind, name, status, sandbox, config, last_sync_at, last_error, created_at, updated_at,
                (credentials_enc IS NOT NULL) AS has_credentials`;

function cleanConfig(adapter, cfg) {
  const out = {};
  for (const [k, v] of Object.entries(cfg || {})) {
    if (adapter.secretFields.includes(k)) continue;           // secrets never land in config
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
  }
  return out;
}

router.get('/', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => ({
    adapters: REG.list(),
    configured: (await c.query(`SELECT ${PUBLIC} FROM integrations ORDER BY created_at`)).rows,
    email: (await c.query(`SELECT email, provider, last_sync_at, last_error FROM mail_accounts ORDER BY created_at LIMIT 1`)).rows[0] || null,
    webhookBase: (process.env.APP_URL || '') + '/api/hooks/' + req.user.tenant_id + '/'
  }));
  ok(res, out);
}));

// POST /api/integrations { kind, name, config, secrets, sandbox } — create or update by kind
router.post('/', asyncH(async (req, res) => {
  const b = req.body || {};
  const adapter = REG.get(b.kind);
  if (!adapter) return fail(res, 400, 'unknown_integration');
  const secrets = {};
  for (const k of adapter.secretFields) if (b.secrets && typeof b.secrets[k] === 'string' && b.secrets[k]) secrets[k] = b.secrets[k];
  const out = await A.tenantScope(req, async (c) => {
    const cur = (await c.query('SELECT * FROM integrations WHERE kind = $1', [adapter.kind])).rows[0];
    let merged = secrets;
    if (cur && cur.credentials_enc) merged = Object.assign(W.secretsOf(cur), secrets);
    const enc = Object.keys(merged).length ? seal(JSON.stringify(merged)) : null;
    const sandbox = b.sandbox === undefined ? (cur ? cur.sandbox : true) : bool(b.sandbox);
    let row, secret = null;
    if (cur) {
      row = (await c.query(
        `UPDATE integrations SET name = coalesce($2, name), config = $3, credentials_enc = coalesce($4, credentials_enc),
                sandbox = $5 WHERE id = $1 RETURNING ${PUBLIC}`,
        [cur.id, str(b.name, 120), JSON.stringify(cleanConfig(adapter, b.config)), enc, sandbox])).rows[0];
    } else {
      secret = crypto.randomBytes(24).toString('hex');
      row = (await c.query(
        `INSERT INTO integrations (tenant_id, kind, name, status, sandbox, credentials_enc, config, webhook_secret, created_by)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${PUBLIC}`,
        [adapter.kind, str(b.name, 120) || adapter.name, sandbox ? 'sandbox' : 'disconnected', sandbox, enc,
         JSON.stringify(cleanConfig(adapter, b.config)), secret, req.user.id])).rows[0];
    }
    await logEvent(c, req, cur ? 'integration.updated' : 'integration.created', { payload: { kind: adapter.kind, sandbox } });
    return { row, secret };
  });
  ok(res, Object.assign({}, out.row, out.secret ? { webhook_secret: out.secret } : {}));
}));

async function load(req) {
  return A.tenantScope(req, async (c) => (await c.query('SELECT * FROM integrations WHERE id = $1', [req.params.id])).rows[0]);
}

// POST /api/integrations/:id/test
router.post('/:id/test', asyncH(async (req, res) => {
  const row = await load(req);
  if (!row) return fail(res, 404, 'not_found');
  const adapter = REG.get(row.kind);
  let r;
  try { r = await adapter.testConnection(row.config, { sandbox: row.sandbox, secrets: W.secretsOf(row) }); }
  catch (e) { r = { ok: false, message: e.message }; }
  await A.tenantScope(req, (c) => c.query(
    `UPDATE integrations SET status = $2, last_error = $3 WHERE id = $1`,
    [row.id, r.ok ? (row.sandbox ? 'sandbox' : 'connected') : 'error', r.ok ? null : r.message]));
  ok(res, r);
}));

// POST /api/integrations/:id/sync — queued for the background worker
router.post('/:id/sync', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const row = (await c.query('SELECT * FROM integrations WHERE id = $1', [req.params.id])).rows[0];
    if (!row) return null;
    const adapter = REG.get(row.kind);
    if (!adapter.listCapabilities().some(x => x === 'documents' || x === 'portfolio')) return { err: 'not_supported' };
    const run = (await c.query(
      `INSERT INTO sync_runs (tenant_id, integration_id, trigger) VALUES (current_setting('app.tenant_id')::uuid, $1, 'manual')
       RETURNING *`, [row.id])).rows[0];
    await W.enqueue(c, req.user.tenant_id, 'sync', run.id, 0);
    return { run };
  });
  if (!out) return fail(res, 404, 'not_found');
  if (out.err) return fail(res, 400, out.err);
  ok(res, out.run);
}));

router.get('/:id/runs', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => ({
    runs: (await c.query(`SELECT * FROM sync_runs WHERE integration_id = $1 ORDER BY created_at DESC LIMIT 50`, [req.params.id])).rows,
    webhooks: (await c.query(`SELECT id, source, signature_ok, processed_at, error, created_at FROM webhook_events
                               WHERE integration_id = $1 ORDER BY created_at DESC LIMIT 30`, [req.params.id])).rows
  }));
  ok(res, out);
}));

// POST /api/integrations/:id/quote — tariff offers (energy comparison, TAA)
router.post('/:id/quote', asyncH(async (req, res) => {
  const row = await load(req);
  if (!row) return fail(res, 404, 'not_found');
  const adapter = REG.get(row.kind);
  if (!adapter.listCapabilities().includes('tariff')) return fail(res, 400, 'not_supported');
  try {
    const offers = await adapter.quote({
      postal_code: str(req.body.postal_code, 10), consumption_kwh: parseInt(req.body.consumption_kwh, 10) || 2500,
      service_type: req.body.service_type === 'gas' ? 'gas' : 'electricity'
    }, row.config, { sandbox: row.sandbox, secrets: W.secretsOf(row) });
    ok(res, { offers, sandbox: row.sandbox });
  } catch (e) { fail(res, 502, e.message); }
}));

// POST /api/integrations/:id/rotate — a new webhook secret, shown once
router.post('/:id/rotate', asyncH(async (req, res) => {
  const secret = crypto.randomBytes(24).toString('hex');
  const r = await A.tenantScope(req, (c) => c.query('UPDATE integrations SET webhook_secret = $2 WHERE id = $1', [req.params.id, secret]));
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, { webhook_secret: secret });
}));

router.delete('/:id', asyncH(async (req, res) => {
  await A.tenantScope(req, async (c) => {
    const r = await c.query('DELETE FROM integrations WHERE id = $1 RETURNING kind', [req.params.id]);
    if (r.rowCount) await logEvent(c, req, 'integration.removed', { payload: { kind: r.rows[0].kind } });
  });
  ok(res);
}));

module.exports = router;
