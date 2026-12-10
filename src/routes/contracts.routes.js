/**
 * Contracts — the renewal engine. cancel_deadline is computed by the
 * database (end_date − notice_period_days) and never written here.
 * Contracts are hidden ("archived_at"), never deleted.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, int, date, bool, uuid, idParam,
        SERVICES, SUBMISSION, OUTCOMES, CHANNELS } = require('../util');

router.use(A.requireAuth);
idParam(router);

const OPEN = `c.status IN ('active','renewal_due','contacted') AND c.archived_at IS NULL`;
const mine = (req) => P.full(req.perms, 'customers.view.all') ? ''
  : ` AND (c.assigned_user_id = current_setting('app.user_id')::uuid
          OR EXISTS (SELECT 1 FROM customers ox WHERE ox.id = c.customer_id
                     AND ox.assigned_user_id = current_setting('app.user_id')::uuid)) `;
const view = A.requirePerm('customers.view.own');

/** 'own' grants: the contract (or its customer) must be assigned to the user. */
async function loadOwned(c, req, id, perm) {
  const r = await c.query(
    `SELECT c.*, cu.assigned_user_id AS customer_owner FROM contracts c
       JOIN customers cu ON cu.id = c.customer_id WHERE c.id = $1`, [id]);
  const row = r.rows[0];
  if (!row) return { err: 'not_found' };
  if (A.ownOnly(req, perm) && row.assigned_user_id !== req.user.id && row.customer_owner !== req.user.id)
    return { err: 'forbidden' };
  return { row };
}
const sendErr = (res, e) => fail(res, e === 'not_found' ? 404 : 403, e);

const contactCols = `cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email`;

router.get('/due', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.*, (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}
       FROM contracts c JOIN customers cu ON cu.id = c.customer_id
      WHERE ${OPEN} AND c.reminder_muted = false
        AND (c.cancel_deadline - CURRENT_DATE) <= c.reminder_lead_days ${mine(req)}
      ORDER BY c.cancel_deadline LIMIT 300`));
  ok(res, rows.rows);
}));

router.get('/followups', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.*, (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}
       FROM contracts c JOIN customers cu ON cu.id = c.customer_id
      WHERE c.archived_at IS NULL AND c.follow_up_date IS NOT NULL AND c.follow_up_date <= CURRENT_DATE ${mine(req)}
      ORDER BY c.follow_up_date LIMIT 300`));
  ok(res, rows.rows);
}));

router.get('/unconfirmed', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.*, (CURRENT_DATE - c.submitted_at) AS days_waiting, ${contactCols}
       FROM contracts c JOIN customers cu ON cu.id = c.customer_id
      WHERE c.archived_at IS NULL AND c.submission_status IN ('submitted','review','rejected')
        AND c.status IN ('active','renewal_due','contacted') ${mine(req)}
      ORDER BY (c.submission_status = 'rejected') DESC, c.submitted_at NULLS LAST LIMIT 300`));
  ok(res, rows.rows);
}));

router.get('/withdrawal', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.*, 14 - (CURRENT_DATE - c.signed_date) AS days_left, ${contactCols}
       FROM contracts c JOIN customers cu ON cu.id = c.customer_id
      WHERE c.archived_at IS NULL AND c.signed_date IS NOT NULL AND (CURRENT_DATE - c.signed_date) BETWEEN 0 AND 13 ${mine(req)}
      ORDER BY c.signed_date`));
  ok(res, rows.rows);
}));

router.get('/by-provider/:name', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.*, (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}, cu.marketing_consent
       FROM contracts c JOIN customers cu ON cu.id = c.customer_id
      WHERE lower(coalesce(c.provider_name,'')) = lower($1) AND ${OPEN} AND cu.is_active ${mine(req)}
      ORDER BY cu.last_name`, [String(req.params.name).slice(0, 120)]));
  ok(res, rows.rows);
}));

router.get('/providers', view, asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT c.provider_name AS name, count(*)::int AS n FROM contracts c
      WHERE c.provider_name IS NOT NULL AND btrim(c.provider_name) NOT IN ('', '—', '-') AND ${OPEN} ${mine(req)}
      GROUP BY c.provider_name ORDER BY n DESC, c.provider_name`));
  ok(res, rows.rows);
}));

// GET /api/contracts/:id — with the renewal chain across the years
router.get('/:id', view, asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const k = (await c.query(
      `SELECT c.*, (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!k) return null;
    const chain = (await c.query(
      `WITH RECURSIVE back AS (
         SELECT id, previous_contract_id, provider_name, start_date, end_date, status, 0 AS depth FROM contracts WHERE id = $1
         UNION ALL
         SELECT p.id, p.previous_contract_id, p.provider_name, p.start_date, p.end_date, p.status, b.depth - 1
           FROM contracts p JOIN back b ON p.id = b.previous_contract_id WHERE b.depth > -20),
       fwd AS (
         SELECT id, previous_contract_id, provider_name, start_date, end_date, status, 0 AS depth FROM contracts WHERE id = $1
         UNION ALL
         SELECT n.id, n.previous_contract_id, n.provider_name, n.start_date, n.end_date, n.status, f.depth + 1
           FROM contracts n JOIN fwd f ON n.previous_contract_id = f.id WHERE f.depth < 20)
       SELECT DISTINCT ON (id) * FROM (SELECT * FROM back UNION ALL SELECT * FROM fwd) x ORDER BY id, depth`,
      [req.params.id])).rows.sort((a, b) => a.depth - b.depth);
    if (!P.has(req.perms, 'commission.view')) delete k.commission_received;
    return { contract: k, chain };
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

function contractFields(b) {
  return {
    service_type: SERVICES.includes(b.service_type) ? b.service_type : null,
    provider_name: str(b.provider_name, 120), contract_number: str(b.contract_number, 60),
    tariff_name: str(b.tariff_name, 120), tariff_code: str(b.tariff_code, 60),
    meter_number: str(b.meter_number, 60), policy_number: str(b.policy_number, 60),
    signed_date: date(b.signed_date), start_date: date(b.start_date), end_date: date(b.end_date),
    duration_months: int(b.duration_months), notice_period_days: int(b.notice_period_days),
    reminder_lead_days: int(b.reminder_lead_days), consumption_kwh: int(b.consumption_kwh)
  };
}

/**
 * Duplicate check before save: same customer, same sector and product, and
 * overlapping dates. (Electricity and gas share a sector but are different
 * products — a household holding both is normal, not a duplicate.)
 */
async function duplicates(c, customerId, service, start, end, exceptId) {
  return (await c.query(
    `SELECT c.id, c.service_type, c.provider_name, c.contract_number, c.start_date, c.end_date
       FROM contracts c
      WHERE c.customer_id = $1 AND c.archived_at IS NULL AND c.id IS DISTINCT FROM $5
        AND c.status IN ('active','renewal_due','contacted')
        AND c.service_type = $2::service_t
        AND daterange(coalesce(c.start_date, c.end_date - 3650), c.end_date, '[]')
            && daterange(coalesce($3::date, $4::date - 3650), $4::date, '[]')`,
    [customerId, service, start, end, exceptId || null])).rows;
}

// POST /api/contracts/check-duplicate — same customer, sector and overlapping dates
router.post('/check-duplicate', A.requirePerm('contracts.create'), asyncH(async (req, res) => {
  const b = req.body || {};
  const f = contractFields(b);
  const cid = uuid(b.customer_id);
  if (!cid || !f.service_type || !f.end_date) return ok(res, []);
  ok(res, await A.scope(req, (c) => duplicates(c, cid, f.service_type, f.start_date, f.end_date)));
}));

// POST /api/contracts — archive (file) a signed contract
router.post('/', A.requirePerm('contracts.create'), asyncH(async (req, res) => {
  const b = req.body || {};
  const f = contractFields(b);
  const customerId = uuid(b.customer_id);
  if (!customerId) return fail(res, 400, 'customer_required');
  if (!f.end_date) return fail(res, 400, 'end_date_required');
  if (!f.service_type) return fail(res, 400, 'service_required');
  if (f.start_date && f.end_date < f.start_date) return fail(res, 400, 'end_before_start');
  const notice = f.notice_period_days === null ? 42 : f.notice_period_days;
  if (notice < 0 || notice > 365) return fail(res, 400, 'bad_notice_period');
  const out = await A.scope(req, async (c) => {
    const cu = (await c.query('SELECT id, assigned_user_id FROM customers WHERE id = $1', [customerId])).rows[0];
    if (!cu) return { err: 'customer_not_found' };
    if (!bool(b.force)) {
      const d = await duplicates(c, customerId, f.service_type, f.start_date, f.end_date);
      if (d.length) return { dup: d };
    }
    const docId = uuid(b.source_document_id);
    const src = ['manual', 'upload', 'email', 'api'].includes(b.source) ? b.source : (docId ? 'upload' : 'manual');
    const assigned = req.scopeUser ? req.user.id : (uuid(b.assigned_user_id) || cu.assigned_user_id || req.user.id);
    const r = (await c.query(
      `INSERT INTO contracts
        (tenant_id, customer_id, service_type, provider_name, contract_number, tariff_name, tariff_code,
         meter_number, policy_number, signed_date, start_date, duration_months, end_date, notice_period_days,
         reminder_lead_days, submission_status, submitted_at, consumption_kwh, assigned_user_id,
         source_document_id, source, external_id, created_by)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
               CURRENT_DATE,$16,$17,$18,$19,$20,$21)
       RETURNING *`,
      [customerId, f.service_type, f.provider_name, f.contract_number, f.tariff_name, f.tariff_code,
       f.meter_number, f.policy_number, f.signed_date, f.start_date, f.duration_months, f.end_date, notice,
       f.reminder_lead_days === null ? req.user.default_lead_days : f.reminder_lead_days,
       SUBMISSION.includes(b.submission_status) ? b.submission_status : 'submitted',
       f.consumption_kwh, assigned, docId, src, str(b.external_id, 120), req.user.id])).rows[0];
    if (docId) {
      await c.query(`UPDATE documents SET contract_id = $1, customer_id = coalesce(customer_id, $3),
                            extraction_status = CASE WHEN extraction_status IN ('pending','extracted') THEN 'verified' ELSE extraction_status END,
                            verified_by = $4, verified_at = now()
                      WHERE id = $2`, [r.id, docId, customerId, req.user.id]);
    }
    const mail = uuid(b.inbox_message_id);
    if (mail) await c.query(`UPDATE inbox_messages SET state = 'archived', customer_id = $2, contract_id = $3 WHERE id = $1`,
      [mail, customerId, r.id]);
    const sug = uuid(b.suggestion_id);
    if (sug) await c.query(`UPDATE suggestions SET status = 'confirmed', decided_by = $2, decided_at = now(),
                              contract_id = $3, customer_id = $4 WHERE id = $1`, [sug, req.user.id, r.id, customerId]);
    await logEvent(c, req, 'contract.filed', { customer_id: customerId, contract_id: r.id,
      payload: { service: r.service_type, provider: r.provider_name, source: src } });
    return { row: r };
  });
  if (out.err) return fail(res, 404, out.err);
  if (out.dup) return fail(res, 409, 'possible_duplicate', { candidates: out.dup });
  ok(res, out.row);
}));

// PATCH /api/contracts/:id
router.patch('/:id', A.requirePerm('contracts.edit.dates', 'contracts.change.status', 'commission.view'),
  asyncH(async (req, res) => {
    const b = req.body || {};
    const f = contractFields(b);
    const sets = [], params = [];
    const push = (col, v) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    const dataCols = ['provider_name', 'contract_number', 'tariff_name', 'tariff_code', 'meter_number', 'policy_number',
      'signed_date', 'start_date', 'end_date', 'duration_months', 'notice_period_days', 'reminder_lead_days', 'consumption_kwh'];
    const touchesData = dataCols.some(k => b[k] !== undefined) || b.service_type !== undefined || b.reminder_muted !== undefined;
    const touchesStatus = b.submission_status !== undefined || b.rejection_reason !== undefined ||
                          b.follow_up_date !== undefined || b.follow_up_note !== undefined;
    if (touchesData && !P.has(req.perms, 'contracts.edit.dates')) return fail(res, 403, 'forbidden');
    if (touchesStatus && !P.has(req.perms, 'contracts.change.status')) return fail(res, 403, 'forbidden');
    if (b.commission_received !== undefined && !P.has(req.perms, 'commission.view')) return fail(res, 403, 'forbidden');
    if (b.assigned_user_id !== undefined && !P.full(req.perms, 'customers.edit')) return fail(res, 403, 'forbidden');

    for (const k of dataCols) if (b[k] !== undefined) {
      if (k === 'end_date' && !f.end_date) return fail(res, 400, 'end_date_required');
      if (k === 'notice_period_days' && (f.notice_period_days === null || f.notice_period_days < 0 || f.notice_period_days > 365))
        return fail(res, 400, 'bad_notice_period');
      push(k, f[k]);
    }
    if (b.service_type !== undefined) { if (!f.service_type) return fail(res, 400, 'service_required'); push('service_type', f.service_type); }
    if (b.reminder_muted !== undefined) push('reminder_muted', bool(b.reminder_muted));
    if (b.submission_status !== undefined) {
      if (!SUBMISSION.includes(b.submission_status)) return fail(res, 400, 'bad_status');
      push('submission_status', b.submission_status);
      if (b.submission_status === 'confirmed') sets.push('rejection_reason = NULL');
    }
    if (b.rejection_reason !== undefined) push('rejection_reason', str(b.rejection_reason, 300));
    if (b.follow_up_date !== undefined) push('follow_up_date', date(b.follow_up_date));
    if (b.follow_up_note !== undefined) push('follow_up_note', str(b.follow_up_note, 500));
    if (b.commission_received !== undefined) push('commission_received', bool(b.commission_received));
    if (b.assigned_user_id !== undefined) push('assigned_user_id', uuid(b.assigned_user_id));
    if (!sets.length) return fail(res, 400, 'nothing_to_update');

    const out = await A.scope(req, async (c) => {
      const perm = touchesData ? 'contracts.edit.dates' : 'contracts.change.status';
      const o = await loadOwned(c, req, req.params.id, perm);
      if (o.err) return o;
      if (o.row.archived_at) return { err: 'archived' };
      const start = b.start_date !== undefined ? f.start_date : o.row.start_date;
      const end = b.end_date !== undefined ? f.end_date : o.row.end_date;
      if (start && end && String(end).slice(0, 10) < String(start).slice(0, 10)) return { err: 'end_before_start' };
      params.push(req.params.id);
      const r = (await c.query(`UPDATE contracts SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`, params)).rows[0];
      if (b.submission_status === 'rejected' && o.row.submission_status !== 'rejected') {
        const cu = (await c.query('SELECT first_name, last_name FROM customers WHERE id = $1', [r.customer_id])).rows[0];
        const payload = { contract_id: r.id, customer_id: r.customer_id, name: cu ? cu.first_name + ' ' + cu.last_name : '',
          provider: r.provider_name, reason: r.rejection_reason };
        await notify(c, 'contract.rejected', payload, { dedupe: 'rejected:' + r.id });
        if (r.assigned_user_id && r.assigned_user_id !== req.user.id)
          await notify(c, 'contract.rejected', payload, { userId: r.assigned_user_id, dedupe: 'rejected:' + r.id });
      }
      await logEvent(c, req, 'contract.updated', { customer_id: r.customer_id, contract_id: r.id,
        payload: { fields: Object.keys(b).slice(0, 12) } });
      return { row: r };
    });
    if (out.err === 'end_before_start' || out.err === 'archived') return fail(res, 400, out.err);
    if (out.err) return sendErr(res, out.err);
    if (!P.has(req.perms, 'commission.view')) delete out.row.commission_received;
    ok(res, out.row);
  }));

/**
 * POST /api/contracts/:id/outcome — the heart of the renewal loop.
 *  renewed  → closes this contract and opens the successor
 *  refused  → marks lost AND records the competitor's contract, so the
 *             customer returns to the queue for the next cycle
 *  postponed / no_answer → sets a follow-up date
 */
router.post('/:id/outcome', A.requirePerm('contracts.change.status'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!OUTCOMES.includes(b.outcome)) return fail(res, 400, 'bad_outcome');
  const channel = CHANNELS.includes(b.channel) ? b.channel : 'phone';
  const out = await A.scope(req, async (c) => {
    const o = await loadOwned(c, req, req.params.id, 'contracts.change.status');
    if (o.err) return o;
    const cur = o.row;
    await c.query(
      `INSERT INTO activities (tenant_id, customer_id, contract_id, user_id, channel, outcome, note)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6)`,
      [cur.customer_id, cur.id, req.user.id, channel, b.outcome, str(b.note, 2000)]);
    const months = Math.min(Math.max(int(b.duration_months, 24), 1), 120);
    let result;
    if (b.outcome === 'renewed') {
      await c.query(`UPDATE contracts SET status = 'renewed', follow_up_date = NULL WHERE id = $1`, [cur.id]);
      const nw = (await c.query(
        `INSERT INTO contracts
          (tenant_id, customer_id, service_type, provider_name, tariff_name, meter_number, policy_number,
           signed_date, start_date, duration_months, end_date, notice_period_days, reminder_lead_days,
           submission_status, submitted_at, previous_contract_id, assigned_user_id, created_by, source)
         VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,CURRENT_DATE,$7,$8,
                 ($7::date + make_interval(months => $8::int))::date,$9,$10,'submitted',CURRENT_DATE,$11,$12,$13,'manual')
         RETURNING *`,
        [cur.customer_id, cur.service_type, str(b.provider_name, 120) || cur.provider_name, str(b.tariff_name, 120) || cur.tariff_name,
         cur.meter_number, cur.policy_number, cur.end_date, months, cur.notice_period_days, cur.reminder_lead_days,
         cur.id, cur.assigned_user_id, req.user.id])).rows[0];
      result = { status: 'renewed', successor: nw };
    } else if (b.outcome === 'refused') {
      await c.query(`UPDATE contracts SET status = 'lost', follow_up_date = NULL WHERE id = $1`, [cur.id]);
      const prov = str(b.new_provider, 120);
      let follow = null;
      if (prov) {
        follow = (await c.query(
          `INSERT INTO contracts
            (tenant_id, customer_id, service_type, provider_name, start_date, duration_months,
             end_date, notice_period_days, reminder_lead_days, submission_status,
             previous_contract_id, assigned_user_id, created_by, source)
           VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,
                   ($4::date + make_interval(months => $5::int))::date,$6,$7,'confirmed',$8,$9,$10,'manual')
           RETURNING *`,
          [cur.customer_id, cur.service_type, prov, cur.end_date, months, cur.notice_period_days,
           cur.reminder_lead_days, cur.id, cur.assigned_user_id, req.user.id])).rows[0];
      }
      result = { status: 'lost', competitor_contract: follow };
    } else {
      const fup = date(b.follow_up_date) ||
        (b.outcome === 'no_answer' ? new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) : null);
      await c.query(`UPDATE contracts SET status = 'contacted', follow_up_date = $1, follow_up_note = $2 WHERE id = $3`,
        [fup, str(b.note, 500), cur.id]);
      result = { status: 'contacted', follow_up_date: fup };
    }
    await logEvent(c, req, 'contract.outcome', { customer_id: cur.customer_id, contract_id: cur.id,
      payload: { outcome: b.outcome, channel, provider: cur.provider_name, new_provider: str(b.new_provider, 120) } });
    return result;
  });
  if (out.err) return sendErr(res, out.err);
  ok(res, out);
}));

// POST /api/contracts/:id/followup
router.post('/:id/followup', A.requirePerm('contracts.change.status'), asyncH(async (req, res) => {
  const d = req.body.clear ? null : date(req.body.follow_up_date);
  if (!req.body.clear && !d) return fail(res, 400, 'date_required');
  const out = await A.scope(req, async (c) => {
    const o = await loadOwned(c, req, req.params.id, 'contracts.change.status');
    if (o.err) return o;
    const r = (await c.query(`UPDATE contracts SET follow_up_date = $1, follow_up_note = $2 WHERE id = $3 RETURNING *`,
      [d, req.body.clear ? null : str(req.body.follow_up_note, 500), req.params.id])).rows[0];
    await logEvent(c, req, req.body.clear ? 'followup.done' : 'followup.set',
      { customer_id: r.customer_id, contract_id: r.id, payload: { date: d } });
    return { row: r };
  });
  if (out.err) return sendErr(res, out.err);
  ok(res, out.row);
}));

// Hide / restore — status changes only, nothing is deleted
async function setArchived(req, res, hide) {
  const out = await A.scope(req, async (c) => {
    const o = await loadOwned(c, req, req.params.id, 'contracts.change.status');
    if (o.err) return o;
    await c.query(
      `UPDATE contracts SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
              archived_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END,
              archive_reason = CASE WHEN $2 THEN $4 ELSE NULL END WHERE id = $1`,
      [req.params.id, hide, req.user.id, str(req.body && req.body.reason, 300)]);
    await logEvent(c, req, hide ? 'contract.hidden' : 'contract.restored',
      { customer_id: o.row.customer_id, contract_id: o.row.id, payload: { reason: str(req.body && req.body.reason, 300) } });
    return {};
  });
  if (out.err) return sendErr(res, out.err);
  ok(res);
}
router.post('/:id/archive', A.requirePerm('contracts.change.status'), asyncH((req, res) => setArchived(req, res, true)));
router.post('/:id/restore', A.requirePerm('contracts.change.status'), asyncH((req, res) => setArchived(req, res, false)));
router.delete('/:id', A.requirePerm('contracts.change.status'), asyncH((req, res) => setArchived(req, res, true)));

module.exports = router;
