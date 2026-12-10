/**
 * Settings (specification 5.11) — grouped, not one long page:
 * Firma, Dienstleistungen, Anbieter, Vorlagen, Erinnerungen, Sicherheit,
 * Datenschutz, Absender. Every change to the office's configuration is
 * owner-only (settings.tenant); senders and templates may also be kept by
 * managers.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const L = require('../letters');
const { logEvent } = require('../events');
const { ok, fail, asyncH, str, int, bool, uuid, idParam, EMAIL, SERVICES, SECTOR_OF } = require('../util');

router.use(A.requireAuth);
idParam(router);
const owner = A.requirePerm('settings.tenant');
const content = A.requirePerm('settings.tenant', 'team.manage');

const TENANT_COLS = `company_name, street, postal_code, city, phone, contact_email, website, letterhead,
  services, default_lead_days, escalation_days, digest_enabled, digest_hour, restrict_agents, require_2fa,
  session_hours, ip_allowlist, flag_threshold, inbox_retention_months, log_retention_months, amounts_enabled,
  avv_accepted_at, onboarding_done, plan, max_customers, max_seats, status, trial_ends_at`;

// GET /api/settings
router.get('/', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const t = (await c.query(`SELECT ${TENANT_COLS} FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
    const senders = (await c.query(
      `SELECT s.*, u.name AS user_name FROM sender_addresses s
         LEFT JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id ORDER BY s.is_default DESC, s.email`)).rows;
    const mail = (await c.query(
      `SELECT id, email, imap_host, imap_port, smtp_host, smtp_port, provider, last_sync_at, last_error
         FROM mail_accounts ORDER BY created_at LIMIT 1`)).rows[0] || null;
    return { tenant: t, senders, mail_account: mail };
  });
  if (!P.has(req.perms, 'settings.tenant')) {
    const t = out.tenant;
    out.tenant = { company_name: t.company_name, services: t.services, default_lead_days: t.default_lead_days,
      require_2fa: t.require_2fa, restrict_agents: t.restrict_agents, plan: t.plan, letterhead: t.letterhead,
      street: t.street, postal_code: t.postal_code, city: t.city, phone: t.phone, contact_email: t.contact_email };
  }
  ok(res, out);
}));

// PATCH /api/settings — owner only
router.patch('/', owner, asyncH(async (req, res) => {
  const b = req.body || {};
  const sets = [], p = [];
  const push = (col, v) => { p.push(v); sets.push(col + ' = $' + p.length); };
  const text = { company_name: 160, street: 160, postal_code: 10, city: 80, phone: 40, website: 160, letterhead: 2000 };
  for (const [k, n] of Object.entries(text)) if (b[k] !== undefined) {
    if (k === 'company_name' && !str(b[k], n)) return fail(res, 400, 'name_required');
    push(k, str(b[k], n));
  }
  if (b.contact_email !== undefined) {
    if (b.contact_email && !EMAIL.test(b.contact_email)) return fail(res, 400, 'bad_email');
    push('contact_email', str(b.contact_email, 160));
  }
  if (b.default_lead_days !== undefined) push('default_lead_days', Math.min(Math.max(int(b.default_lead_days, 90), 7), 365));
  if (Array.isArray(b.escalation_days)) {
    const steps = [...new Set(b.escalation_days.map(x => int(x)).filter(x => x !== null && x >= 0 && x <= 365))].sort((a, c) => c - a).slice(0, 6);
    push('escalation_days', steps.length ? steps : [90, 45, 14]);
  }
  if (b.digest_enabled !== undefined) push('digest_enabled', bool(b.digest_enabled));
  if (b.digest_hour !== undefined) push('digest_hour', Math.min(Math.max(int(b.digest_hour, 7), 0), 23));
  if (b.restrict_agents !== undefined) push('restrict_agents', bool(b.restrict_agents));
  if (b.require_2fa !== undefined) push('require_2fa', bool(b.require_2fa));
  if (b.session_hours !== undefined) push('session_hours', Math.min(Math.max(int(b.session_hours, 168), 1), 720));
  if (Array.isArray(b.ip_allowlist)) {
    const list = b.ip_allowlist.map(x => String(x).trim()).filter(x => /^[0-9a-fA-F:.]+\*?$/.test(x)).slice(0, 50);
    push('ip_allowlist', list);
  }
  if (b.flag_threshold !== undefined) push('flag_threshold', Math.min(Math.max(int(b.flag_threshold, 50), 10), 1000));
  if (b.inbox_retention_months !== undefined) push('inbox_retention_months', Math.min(Math.max(int(b.inbox_retention_months, 24), 1), 120));
  if (b.log_retention_months !== undefined) push('log_retention_months', Math.min(Math.max(int(b.log_retention_months, 24), 6), 120));
  if (b.amounts_enabled !== undefined) push('amounts_enabled', bool(b.amounts_enabled));
  if (b.onboarding_done !== undefined) push('onboarding_done', bool(b.onboarding_done));
  if (Array.isArray(b.services)) {
    const clean = [...new Set(b.services.filter(s => SERVICES.includes(s)))];
    if (!clean.length) return fail(res, 400, 'services_required');
    push('services', clean);
  }
  if (!sets.length) return fail(res, 400, 'nothing_to_update');
  if (b.ip_allowlist && b.ip_allowlist.length) {
    // never lock the owner out: the current address must be on the list
    const me = String(req.ip || '').replace(/^::ffff:/, '');
    const list = p[sets.findIndex(s => s.startsWith('ip_allowlist'))];
    if (list.length && !list.some(x => x === me || (x.endsWith('*') && me.startsWith(x.slice(0, -1)))))
      return fail(res, 400, 'own_ip_missing', { ip: me });
  }
  p.push(req.user.tenant_id);
  const r = await A.tenantScope(req, async (c) => {
    const x = await c.query(`UPDATE tenants SET ${sets.join(', ')} WHERE id = $${p.length} RETURNING ${TENANT_COLS}`, p);
    await logEvent(c, req, 'settings.changed', { payload: { fields: Object.keys(b).slice(0, 20) } });
    return x;
  });
  ok(res, r.rows[0]);
}));

// ---------- sender addresses (multiple; default per tenant and per user) ----------
router.post('/senders', content, asyncH(async (req, res) => {
  const email = str(req.body.email, 160);
  if (!email || !EMAIL.test(email)) return fail(res, 400, 'bad_email');
  const r = await A.tenantScope(req, (c) => c.query(
    `INSERT INTO sender_addresses (tenant_id, email, label, signature, user_id, is_default)
     VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4, NOT EXISTS (SELECT 1 FROM sender_addresses))
     ON CONFLICT (tenant_id, email) DO UPDATE SET label = EXCLUDED.label, signature = coalesce(EXCLUDED.signature, sender_addresses.signature)
     RETURNING *`, [email, str(req.body.label, 80), str(req.body.signature, 2000), uuid(req.body.user_id)]));
  ok(res, r.rows[0]);
}));
router.patch('/senders/:id', content, asyncH(async (req, res) => {
  const b = req.body || {};
  const r = await A.tenantScope(req, (c) => c.query(
    `UPDATE sender_addresses SET label = coalesce($2, label), signature = CASE WHEN $3::boolean THEN $4 ELSE signature END,
            user_id = CASE WHEN $5::boolean THEN $6::uuid ELSE user_id END WHERE id = $1 RETURNING *`,
    [req.params.id, str(b.label, 80), b.signature !== undefined, str(b.signature, 2000),
     b.user_id !== undefined, uuid(b.user_id)]));
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}));
router.post('/senders/:id/default', content, asyncH(async (req, res) => {
  await A.tenantScope(req, async (c) => {
    await c.query('UPDATE sender_addresses SET is_default = (id = $1)', [req.params.id]);
  });
  ok(res);
}));
router.delete('/senders/:id', content, asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query('DELETE FROM sender_addresses WHERE id = $1', [req.params.id]));
  ok(res);
}));

// ---------- provider directory (global + own) ----------
router.get('/providers', asyncH(async (req, res) => {
  const r = await A.tenantScope(req, (c) => c.query(
    `SELECT p.id, p.name, p.service_type, p.sector, p.default_notice_days, p.domains, p.contact_email, p.bipro_id,
            p.api_adapter, (p.tenant_id IS NULL) AS global,
            (SELECT count(*)::int FROM contracts k WHERE lower(k.provider_name) = lower(p.name) AND k.archived_at IS NULL) AS contracts
       FROM providers p ORDER BY p.sector NULLS LAST, lower(p.name)`));
  ok(res, r.rows);
}));
function providerFields(b) {
  const service = SERVICES.includes(b.service_type) ? b.service_type : null;
  return {
    name: str(b.name, 120), service_type: service, sector: service ? SECTOR_OF[service] : null,
    default_notice_days: b.default_notice_days === '' || b.default_notice_days === null || b.default_notice_days === undefined
      ? null : Math.min(Math.max(int(b.default_notice_days, 42), 0), 365),
    domains: (Array.isArray(b.domains) ? b.domains : String(b.domains || '').split(/[,;\s]+/))
      .map(d => String(d).trim().toLowerCase().replace(/^@/, '')).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 10),
    contact_email: str(b.contact_email, 160), bipro_id: str(b.bipro_id, 40)
  };
}
router.post('/providers', content, asyncH(async (req, res) => {
  const f = providerFields(req.body || {});
  if (!f.name) return fail(res, 400, 'name_required');
  const r = await A.tenantScope(req, (c) => c.query(
    `INSERT INTO providers (tenant_id, name, service_type, sector, default_notice_days, domains, contact_email, bipro_id)
     VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [f.name, f.service_type, f.sector, f.default_notice_days, f.domains, f.contact_email, f.bipro_id]));
  ok(res, r.rows[0]);
}));
router.patch('/providers/:id', content, asyncH(async (req, res) => {
  const f = providerFields(req.body || {});
  const r = await A.tenantScope(req, (c) => c.query(
    `UPDATE providers SET name = coalesce($2, name), service_type = coalesce($3, service_type), sector = coalesce($4, sector),
            default_notice_days = $5, domains = $6, contact_email = $7, bipro_id = $8
      WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid RETURNING *`,
    [req.params.id, f.name, f.service_type, f.sector, f.default_notice_days, f.domains, f.contact_email, f.bipro_id]));
  if (!r.rowCount) return fail(res, 404, 'not_found_or_global');
  ok(res, r.rows[0]);
}));
router.delete('/providers/:id', content, asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query(
    `DELETE FROM providers WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [req.params.id]));
  ok(res);
}));

// ---------- templates (letters and messages, editable, with variables) ----------
router.get('/templates', asyncH(async (req, res) => {
  const r = await A.tenantScope(req, (c) => c.query(
    `SELECT t.*, u.name AS created_by_name FROM templates t
       LEFT JOIN users u ON u.id = t.created_by AND u.tenant_id = t.tenant_id ORDER BY t.kind, t.language, t.name`));
  ok(res, { templates: r.rows, variables: L.VARIABLES, kinds: L.KINDS });
}));
function templateFields(b) {
  return {
    kind: str(b.kind, 40) || 'custom', language: b.language === 'ar' ? 'ar' : 'de',
    name: str(b.name, 120), channel: ['letter', 'email', 'whatsapp'].includes(b.channel) ? b.channel : 'letter',
    subject: str(b.subject, 300), body: String(b.body || '').slice(0, 20000)
  };
}
const usedVars = (t) => [...new Set((t.match(/\{\{\s*([a-zäöü.]+)\s*\}\}/gi) || []).map(x => x.replace(/[{}\s]/g, '').toLowerCase()))]
  .filter(v => L.VARIABLES.includes(v));
router.post('/templates', content, asyncH(async (req, res) => {
  const f = templateFields(req.body || {});
  if (!f.name || !f.body.trim()) return fail(res, 400, 'name_and_body_required');
  const r = await A.tenantScope(req, (c) => c.query(
    `INSERT INTO templates (tenant_id, kind, language, name, channel, subject, body, variables, created_by)
     VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [f.kind, f.language, f.name, f.channel, f.subject, f.body, usedVars((f.subject || '') + ' ' + f.body), req.user.id]));
  ok(res, r.rows[0]);
}));
router.patch('/templates/:id', content, asyncH(async (req, res) => {
  const f = templateFields(req.body || {});
  if (!f.name || !f.body.trim()) return fail(res, 400, 'name_and_body_required');
  const r = await A.tenantScope(req, (c) => c.query(
    `UPDATE templates SET kind = $2, language = $3, name = $4, channel = $5, subject = $6, body = $7, variables = $8,
            is_active = coalesce($9, is_active) WHERE id = $1 RETURNING *`,
    [req.params.id, f.kind, f.language, f.name, f.channel, f.subject, f.body,
     usedVars((f.subject || '') + ' ' + f.body), req.body.is_active === undefined ? null : bool(req.body.is_active)]));
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}));
router.delete('/templates/:id', content, asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query('DELETE FROM templates WHERE id = $1', [req.params.id]));
  ok(res);
}));
// POST /api/settings/templates/preview { subject, body, customer_id?, contract_id? } — live preview against a real customer
router.post('/templates/preview', asyncH(async (req, res) => {
  const b = req.body || {};
  const out = await A.scope(req, async (c) => {
    const cu = uuid(b.customer_id)
      ? (await c.query('SELECT * FROM customers WHERE id = $1', [b.customer_id])).rows[0]
      : (await c.query(`SELECT cu.* FROM customers cu WHERE cu.is_active
                          ORDER BY (SELECT count(*) FROM contracts x WHERE x.customer_id = cu.id) DESC, cu.created_at LIMIT 1`)).rows[0];
    const k = cu ? (uuid(b.contract_id)
      ? (await c.query('SELECT * FROM contracts WHERE id = $1', [b.contract_id])).rows[0]
      : (await c.query(`SELECT * FROM contracts WHERE customer_id = $1 AND archived_at IS NULL
                          ORDER BY (status IN ('active','renewal_due','contacted')) DESC, cancel_deadline LIMIT 1`, [cu.id])).rows[0]) : null;
    const t = (await c.query(`SELECT * FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
    const missing = cu ? (await c.query('SELECT service FROM v_cross_sell WHERE customer_id = $1', [cu.id])).rows.map(r => r.service) : [];
    const ctx = L.context(cu, k, t, req.user, { missing });
    return { subject: L.render(b.subject || '', ctx), body: L.render(b.body || '', ctx),
             customer: cu ? { id: cu.id, name: cu.first_name + ' ' + cu.last_name } : null };
  });
  ok(res, out);
}));

// ---------- data protection: AVV (Art. 28 GDPR) ----------
router.get('/avv', owner, asyncH(async (req, res) => {
  const t = await A.tenantScope(req, (c) => c.query(
    `SELECT company_name, street, postal_code, city, avv_accepted_at FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`));
  ok(res, t.rows[0]);
}));
router.post('/avv/accept', owner, asyncH(async (req, res) => {
  await A.tenantScope(req, async (c) => {
    await c.query(`UPDATE tenants SET avv_accepted_at = now(), avv_accepted_by = $1 WHERE id = current_setting('app.tenant_id')::uuid`,
      [req.user.id]);
    await logEvent(c, req, 'avv.accepted');
  });
  ok(res);
}));

module.exports = router;
