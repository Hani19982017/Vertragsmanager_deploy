/**
 * Background worker for provider syncs and inbound webhooks
 * (specification 7.3). The web process only enqueues; this loop does the
 * work asynchronously, retries with exponential backoff (max five attempts)
 * and then surfaces a visible error. Every run is written to sync_runs.
 *
 * Results never file anything: every document or contract that arrives
 * becomes a suggestion that a human confirms (principle 3).
 */
const { pool, withTenant } = require('../db');
const REG = require('../integrations');
const storage = require('../storage');
const { open } = require('../crypto');
const { notify } = require('../events');

const MAX_ATTEMPTS = 5;

function secretsOf(row) {
  if (!row.credentials_enc) return {};
  try { return JSON.parse(open(row.credentials_enc)); } catch (_) { return {}; }
}

async function enqueue(c, tenantId, kind, refId, delaySec) {
  await c.query(
    `INSERT INTO job_queue (tenant_id, kind, ref_id, run_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
    [tenantId, kind, refId, delaySec || 0]);
}

/** Turns normalised provider objects into open suggestions (deduplicated by external id). */
async function suggest(c, integration, docs, contracts) {
  let created = 0;
  for (const d of docs) {
    if (d.external_id) {
      const dup = await c.query(
        `SELECT 1 FROM suggestions WHERE integration_id = $1 AND payload->>'external_id' = $2`,
        [integration.id, d.external_id]);
      if (dup.rowCount) continue;
    }
    let documentId = null;
    if (d.content_base64) {
      const buf = Buffer.from(d.content_base64, 'base64');
      const key = await storage.put(d.file_name, buf);
      documentId = (await c.query(
        `INSERT INTO documents (tenant_id, file_name, storage_key, mime_type, size_bytes,
                                extraction_status, extracted_text, doc_type)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, 'pending', $5, $6) RETURNING id`,
        [d.file_name, key, d.mime_type, buf.length, d.text, d.doc_type])).rows[0].id;
    }
    const customer = await matchCustomer(c, d.customer, d.contract_number);
    const payload = Object.assign({}, d, { content_base64: undefined });
    await c.query(
      `INSERT INTO suggestions (tenant_id, source, kind, title, payload, customer_id, document_id, integration_id)
       VALUES (current_setting('app.tenant_id')::uuid, 'api', $1, $2, $3, $4, $5, $6)`,
      [d.doc_type === 'other' ? 'document' : d.doc_type,
       [d.provider_name, d.file_name].filter(Boolean).join(' — '),
       JSON.stringify(payload), customer, documentId, integration.id]);
    created++;
  }
  for (const k of contracts) {
    if (k.external_id) {
      const dup = await c.query(
        `SELECT 1 FROM suggestions WHERE integration_id = $1 AND payload->>'external_id' = $2`,
        [integration.id, k.external_id]);
      if (dup.rowCount) continue;
      const known = await c.query(`SELECT 1 FROM contracts WHERE external_id = $1`, [k.external_id]);
      if (known.rowCount) continue;
    }
    const customer = await matchCustomer(c, k.customer, k.contract_number || k.policy_number);
    await c.query(
      `INSERT INTO suggestions (tenant_id, source, kind, title, payload, customer_id, integration_id)
       VALUES (current_setting('app.tenant_id')::uuid, 'api', 'contract', $1, $2, $3, $4)`,
      [[k.provider_name, k.policy_number || k.contract_number].filter(Boolean).join(' — '),
       JSON.stringify(k), customer, integration.id]);
    created++;
  }
  return created;
}

async function matchCustomer(c, cu, number) {
  if (number) {
    const r = await c.query(
      `SELECT customer_id FROM contracts WHERE archived_at IS NULL AND
         (contract_number = $1 OR policy_number = $1) LIMIT 1`, [number]);
    if (r.rowCount) return r.rows[0].customer_id;
  }
  if (cu && cu.email) {
    const r = await c.query(`SELECT id FROM customers WHERE is_active AND lower(email) = lower($1) LIMIT 1`, [cu.email]);
    if (r.rowCount) return r.rows[0].id;
  }
  if (cu && cu.last_name && cu.first_name) {
    const r = await c.query(
      `SELECT id FROM customers WHERE is_active AND lower(last_name) = lower($1) AND lower(first_name) = lower($2)
         AND ($3::text IS NULL OR postal_code = $3) LIMIT 2`, [cu.last_name, cu.first_name, cu.postal_code || null]);
    if (r.rowCount === 1) return r.rows[0].id;
  }
  return null;
}

async function runSync(c, job) {
  const run = (await c.query('SELECT * FROM sync_runs WHERE id = $1', [job.ref_id])).rows[0];
  if (!run) return;
  const integ = (await c.query('SELECT * FROM integrations WHERE id = $1', [run.integration_id])).rows[0];
  const adapter = integ && REG.get(integ.kind);
  if (!adapter) throw new Error('unknown_integration');
  await c.query(`UPDATE sync_runs SET status = 'running', attempt = attempt + 1, started_at = now() WHERE id = $1`, [run.id]);
  const ctx = { sandbox: integ.sandbox, secrets: secretsOf(integ) };
  const since = integ.last_sync_at ? integ.last_sync_at.toISOString() : null;
  const caps = adapter.listCapabilities();
  const docs = caps.includes('documents') ? await adapter.fetchDocuments(since, integ.config, ctx) : [];
  const contracts = caps.includes('portfolio') ? await adapter.fetchPortfolio(since, integ.config, ctx) : [];
  const created = await suggest(c, integ, docs, contracts);
  await c.query(
    `UPDATE sync_runs SET status = 'ok', items_in = $2, items_created = $3, finished_at = now(), error_text = NULL
      WHERE id = $1`, [run.id, docs.length + contracts.length, created]);
  await c.query(
    `UPDATE integrations SET last_sync_at = now(), last_error = NULL,
            status = CASE WHEN sandbox THEN 'sandbox' ELSE 'connected' END WHERE id = $1`, [integ.id]);
  if (created) await notify(c, 'suggestion.new', { count: created, source: integ.kind },
    { roles: ['owner', 'manager', 'backoffice'] });
}

async function runWebhook(c, job) {
  const ev = (await c.query('SELECT * FROM webhook_events WHERE id = $1', [job.ref_id])).rows[0];
  if (!ev || ev.processed_at) return;
  const integ = ev.integration_id
    ? (await c.query('SELECT * FROM integrations WHERE id = $1', [ev.integration_id])).rows[0] : null;
  const adapter = integ && REG.get(integ.kind);
  if (!adapter) throw new Error('unknown_integration');
  const parsed = await adapter.parseWebhook(ev.payload || {}, integ.config, { sandbox: integ.sandbox, secrets: secretsOf(integ) });
  await suggest(c, integ, parsed.documents || [], parsed.contracts || []);
  await c.query(`UPDATE webhook_events SET processed_at = now(), error = NULL WHERE id = $1`, [ev.id]);
}

async function failed(c, job, err) {
  if (job.kind === 'sync') {
    const final = job.attempts + 1 >= MAX_ATTEMPTS;
    await c.query(
      `UPDATE sync_runs SET status = $2, error_text = $3, finished_at = CASE WHEN $2 = 'failed' THEN now() ELSE NULL END
        WHERE id = $1`, [job.ref_id, final ? 'failed' : 'retry', err]);
    const run = (await c.query('SELECT integration_id FROM sync_runs WHERE id = $1', [job.ref_id])).rows[0];
    if (run) {
      await c.query(`UPDATE integrations SET last_error = $2, status = CASE WHEN $3 THEN 'error' ELSE status END
                      WHERE id = $1`, [run.integration_id, err, final]);
      if (final) {
        const integ = (await c.query('SELECT kind FROM integrations WHERE id = $1', [run.integration_id])).rows[0];
        await notify(c, 'sync.failed', { integration_id: run.integration_id, kind: integ && integ.kind, error: err },
          { roles: ['owner'], dedupe: 'syncfail:' + job.ref_id });
      }
    }
  } else if (job.kind === 'webhook') {
    await c.query(`UPDATE webhook_events SET error = $2 WHERE id = $1`, [job.ref_id, err]);
  }
}

/** Processes up to `limit` due jobs. Returns the number handled. */
async function tick(limit) {
  const c = await pool.connect();
  let jobs;
  try {
    await c.query('BEGIN');
    jobs = (await c.query(
      `SELECT * FROM job_queue
        WHERE done_at IS NULL AND run_at <= now()
          AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
        ORDER BY run_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit || 5])).rows;
    if (jobs.length) await c.query(`UPDATE job_queue SET locked_at = now() WHERE id = ANY($1)`, [jobs.map(j => j.id)]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }

  for (const job of jobs) {
    try {
      await withTenant(job.tenant_id, null, (tc) => job.kind === 'sync' ? runSync(tc, job) : runWebhook(tc, job));
      await pool.query(`UPDATE job_queue SET done_at = now(), locked_at = NULL, last_error = NULL WHERE id = $1`, [job.id]);
    } catch (e) {
      const err = String(e.message || e).slice(0, 300);
      const attempts = job.attempts + 1;
      await withTenant(job.tenant_id, null, (tc) => failed(tc, job, err)).catch(() => {});
      await pool.query(
        `UPDATE job_queue SET attempts = $2, last_error = $3, locked_at = NULL,
                run_at = now() + make_interval(mins => $4::int),
                done_at = CASE WHEN $2 >= $5 THEN now() ELSE NULL END
          WHERE id = $1`, [job.id, attempts, err, Math.pow(2, attempts), MAX_ATTEMPTS]);
    }
  }
  return jobs.length;
}

module.exports = { tick, enqueue, suggest, secretsOf, MAX_ATTEMPTS };
