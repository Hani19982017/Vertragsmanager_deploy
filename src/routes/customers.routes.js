/**
 * Customers (specification 5.2, 5.3). Nothing is hard-deleted by a user
 * action: customers are deactivated or merged, never erased (principle 4).
 * The legal deletion request lives in privacy.routes.js.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, date, bool, uuid, uuids, toCsv, idParam, EMAIL } = require('../util');

router.use(A.requireAuth);
idParam(router);

const OPEN = `x.status IN ('active','renewal_due','contacted') AND x.archived_at IS NULL`;

/** Agents without a full edit grant may only touch customers assigned to them. */
async function assertEditable(c, req, id) {
  const r = await c.query('SELECT id, assigned_user_id FROM customers WHERE id = $1', [id]);
  if (!r.rowCount) return 'not_found';
  if (A.ownOnly(req, 'customers.edit') && r.rows[0].assigned_user_id !== req.user.id) return 'forbidden';
  return null;
}

const FILTERS = {
  all: '',
  urgent: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND x.reminder_muted = false
             AND x.cancel_deadline - CURRENT_DATE BETWEEN 0 AND 14)`,
  due60: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND x.reminder_muted = false
             AND x.cancel_deadline - CURRENT_DATE BETWEEN 0 AND 60)`,
  due: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND x.reminder_muted = false
             AND (x.status IN ('renewal_due','contacted') OR x.cancel_deadline - CURRENT_DATE <= x.reminder_lead_days))`,
  followups: `AND (EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND x.archived_at IS NULL
                   AND x.follow_up_date IS NOT NULL AND x.follow_up_date <= CURRENT_DATE)
              OR EXISTS (SELECT 1 FROM tasks t WHERE t.customer_id = cu.id AND t.done_at IS NULL AND t.due_date <= CURRENT_DATE))`,
  renewed: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND x.status = 'renewed' AND x.archived_at IS NULL)`,
  lost: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND x.status = 'lost' AND x.archived_at IS NULL)`,
  no_document: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}
             AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.contract_id = x.id AND d.archived_at IS NULL))`,
  incomplete: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}
             AND (x.provider_name IS NULL OR btrim(x.provider_name) IN ('', '—', '-') OR x.notice_period_days IS NULL))`,
  dormant: `AND cu.dormant_since IS NOT NULL`,
  moved: `AND cu.moved_at IS NOT NULL`,
  no_contact: `AND cu.phone IS NULL AND cu.whatsapp IS NULL AND cu.email IS NULL`,
  commission: `AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND x.archived_at IS NULL
             AND x.submission_status = 'confirmed' AND x.commission_received = false)`,
  inactive: ''
};

// GET /api/customers?q=&f=&agent=&tag=&sector=
router.get('/', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const q = str(req.query.q, 80);
  const f = FILTERS[req.query.f] !== undefined ? req.query.f : 'all';
  if (f === 'commission' && !P.has(req.perms, 'commission.view')) return fail(res, 403, 'forbidden');
  const p = [];
  let w = f === 'inactive' ? 'WHERE NOT cu.is_active' : 'WHERE cu.is_active';
  w += ' ' + FILTERS[f];
  if (!P.full(req.perms, 'customers.view.all') && !req.scopeUser) {
    // restrict_agents switched off: agents may browse everyone — the list still starts with their own
  }
  const agent = uuid(req.query.agent);
  if (agent) { p.push(agent); w += ` AND cu.assigned_user_id = $${p.length}`; }
  if (req.query.agent === 'none') w += ' AND cu.assigned_user_id IS NULL';
  const tag = uuid(req.query.tag);
  if (tag) { p.push(tag); w += ` AND EXISTS (SELECT 1 FROM customer_tags ct WHERE ct.customer_id = cu.id AND ct.tag_id = $${p.length})`; }
  if (['energy', 'telecom', 'insurance'].includes(req.query.sector)) {
    p.push(req.query.sector);
    w += ` AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND x.sector::text = $${p.length})`;
  }
  if (q) {
    p.push('%' + q.toLowerCase() + '%');
    const like = '$' + p.length;
    p.push(q);
    const fts = '$' + p.length;
    w += ` AND (lower(cu.first_name || ' ' || cu.last_name) LIKE ${like}
             OR lower(cu.last_name || ' ' || cu.first_name) LIKE ${like}
             OR lower(coalesce(cu.email,'')) LIKE ${like}
             OR regexp_replace(coalesce(cu.phone,'') || ' ' || coalesce(cu.whatsapp,''), '[^0-9+]', '', 'g')
                LIKE '%' || regexp_replace(${like}, '[^0-9+]', '', 'g') || '%' AND length(regexp_replace(${like}, '[^0-9]', '', 'g')) >= 3
             OR lower(coalesce(cu.street,'') || ' ' || coalesce(cu.postal_code,'') || ' ' || coalesce(cu.city,'')) LIKE ${like}
             OR EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id
                        AND (lower(coalesce(x.contract_number,'')) LIKE ${like} OR lower(coalesce(x.policy_number,'')) LIKE ${like}
                             OR lower(coalesce(x.meter_number,'')) LIKE ${like} OR lower(coalesce(x.provider_name,'')) LIKE ${like}))
             OR EXISTS (SELECT 1 FROM documents d WHERE d.customer_id = cu.id AND d.archived_at IS NULL
                        AND to_tsvector('german', coalesce(d.extracted_text,'')) @@ plainto_tsquery('german', ${fts})))`;
  }
  const limit = Math.min(parseInt(req.query.limit, 10) || 10000, 10000);
  const rows = await A.scope(req, async (c) => (await c.query(
    `WITH agg AS (
       SELECT x.customer_id,
              count(*) FILTER (WHERE x.archived_at IS NULL)::int AS contract_count,
              min(x.cancel_deadline) FILTER (WHERE ${OPEN}) AS next_deadline,
              array_remove(array_agg(DISTINCT x.sector::text) FILTER (WHERE ${OPEN}), NULL) AS sectors,
              bool_or(${OPEN} AND (x.status IN ('renewal_due','contacted') OR x.cancel_deadline - CURRENT_DATE <= x.reminder_lead_days)) AS is_due,
              bool_or(x.status = 'renewed') AS has_renewed,
              bool_or(x.status = 'lost') AS has_lost
         FROM contracts x GROUP BY x.customer_id)
     SELECT cu.id, cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email, cu.city, cu.postal_code,
            cu.assigned_user_id, u.name AS agent_name, cu.is_active, cu.moved_at, cu.dormant_since,
            cu.last_contact_at, cu.created_at, cu.marketing_consent,
            coalesce(agg.contract_count, 0) AS contract_count, agg.next_deadline,
            (agg.next_deadline - CURRENT_DATE) AS days_remaining,
            coalesce(agg.sectors, '{}') AS sectors, coalesce(agg.is_due, false) AS is_due,
            coalesce(agg.has_renewed, false) AS has_renewed, coalesce(agg.has_lost, false) AS has_lost,
            coalesce((SELECT array_agg(ct.tag_id) FROM customer_tags ct WHERE ct.customer_id = cu.id), '{}') AS tags
       FROM customers cu
       LEFT JOIN agg ON agg.customer_id = cu.id
       LEFT JOIN users u ON u.id = cu.assigned_user_id AND u.tenant_id = cu.tenant_id
       ${w}
      ORDER BY agg.next_deadline NULLS LAST, lower(cu.last_name), lower(cu.first_name)
      LIMIT ${limit}`, p)).rows);
  ok(res, rows);
}));

// GET /api/customers/:id — the full record
router.get('/:id', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const id = req.params.id;
  const out = await A.scope(req, async (c) => {
    const cu = (await c.query(
      `SELECT cu.*, u.name AS agent_name, m.first_name AS merged_first, m.last_name AS merged_last
         FROM customers cu
         LEFT JOIN users u ON u.id = cu.assigned_user_id AND u.tenant_id = cu.tenant_id
         LEFT JOIN customers m ON m.id = cu.merged_into
        WHERE cu.id = $1`, [id])).rows[0];
    if (!cu) return null;
    const contracts = (await c.query(
      `SELECT x.*, (x.cancel_deadline - CURRENT_DATE) AS days_remaining,
              14 - (CURRENT_DATE - x.signed_date) AS withdrawal_left,
              u.name AS agent_name
         FROM contracts x LEFT JOIN users u ON u.id = x.assigned_user_id AND u.tenant_id = x.tenant_id
        WHERE x.customer_id = $1
        ORDER BY (x.archived_at IS NOT NULL), (x.status IN ('renewed','lost','expired','cancelled_early')), x.cancel_deadline`, [id])).rows;
    if (!P.has(req.perms, 'commission.view')) contracts.forEach(k => { delete k.commission_received; });
    const documents = (await c.query(
      `SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.contract_id, d.created_at, d.version, d.version_of,
              d.extraction_status, d.doc_type, d.archived_at, u.name AS uploaded_by_name
         FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by AND u.tenant_id = d.tenant_id
        WHERE d.customer_id = $1 ORDER BY d.created_at DESC`, [id])).rows;
    const tags = (await c.query(
      `SELECT t.id, t.name, t.colour FROM customer_tags ct JOIN tags t ON t.id = ct.tag_id
        WHERE ct.customer_id = $1 ORDER BY t.name`, [id])).rows;
    const household = (await c.query(
      `SELECT id, first_name, last_name FROM customers
        WHERE id <> $1 AND is_active AND street IS NOT NULL AND postal_code = $2
          AND lower(street) = lower($3) LIMIT 12`, [id, cu.postal_code, cu.street || ''])).rows;
    const cross = (await c.query(`SELECT service FROM v_cross_sell WHERE customer_id = $1`, [id])).rows.map(r => r.service);
    const consent = (await c.query(
      `SELECT l.consent, l.source, l.created_at, u.name AS user_name FROM consent_log l
         LEFT JOIN users u ON u.id = l.user_id AND u.tenant_id = l.tenant_id
        WHERE l.customer_id = $1 ORDER BY l.created_at DESC LIMIT 20`, [id])).rows;
    const tasks = (await c.query(
      `SELECT t.*, u.name AS user_name FROM tasks t LEFT JOIN users u ON u.id = t.user_id AND u.tenant_id = t.tenant_id
        WHERE t.customer_id = $1 ORDER BY (t.done_at IS NOT NULL), t.due_date NULLS LAST LIMIT 50`, [id])).rows;

    // one merged chronological stream
    const timeline = [];
    (await c.query(
      `SELECT a.id, a.channel, a.outcome, a.note, a.created_at, a.contract_id, u.name AS user_name
         FROM activities a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.customer_id = $1 ORDER BY a.created_at DESC LIMIT 200`, [id])).rows
      .forEach(r => timeline.push(Object.assign({ type: 'contact' }, r)));
    (await c.query(
      `SELECT e.id, e.kind, e.payload, e.created_at, e.contract_id, u.name AS user_name
         FROM events e LEFT JOIN users u ON u.id = e.user_id AND u.tenant_id = e.tenant_id
        WHERE e.customer_id = $1 ORDER BY e.created_at DESC LIMIT 200`, [id])).rows
      .forEach(r => timeline.push(Object.assign({ type: 'event' }, r)));
    const cids = contracts.map(k => k.id);
    if (cids.length) {
      (await c.query(
        `SELECT l.id, l.record_id AS contract_id, l.field_name, l.old_value, l.new_value, l.created_at, u.name AS user_name
           FROM audit_log l LEFT JOIN users u ON u.id = l.user_id AND u.tenant_id = l.tenant_id
          WHERE l.table_name = 'contracts' AND l.record_id = ANY($1) ORDER BY l.created_at DESC LIMIT 200`, [cids])).rows
        .forEach(r => timeline.push(Object.assign({ type: 'change' }, r)));
    }
    (await c.query(
      `SELECT m.id, m.subject, m.from_email, m.from_name, m.folder, m.received_at AS created_at, m.classification
         FROM inbox_messages m WHERE m.customer_id = $1 ORDER BY m.received_at DESC LIMIT 100`, [id])).rows
      .forEach(r => timeline.push(Object.assign({ type: 'email' }, r)));
    (await c.query(
      `SELECT r.id, r.status, r.sent_at AS created_at, k.name AS campaign, k.channel
         FROM campaign_recipients r JOIN campaigns k ON k.id = r.campaign_id
        WHERE r.customer_id = $1 AND r.sent_at IS NOT NULL ORDER BY r.sent_at DESC LIMIT 50`, [id])).rows
      .forEach(r => timeline.push(Object.assign({ type: 'campaign' }, r)));
    timeline.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // agents opening many records — a flag for the owner, never a block
    if (!P.full(req.perms, 'customers.view.all')) {
      await c.query(
        `INSERT INTO access_log (tenant_id, user_id, action, row_count, ip_address)
         VALUES (current_setting('app.tenant_id')::uuid, $1, 'record_view', 1, $2)`,
        [req.user.id, String(req.ip || '').replace(/^::ffff:/, '') || null]);
    }
    return { customer: cu, contracts, documents, tags, household, cross, consent, tasks, timeline: timeline.slice(0, 300) };
  });
  if (!out) return fail(res, 404, 'not_found');
  if (!P.full(req.perms, 'customers.view.all')) flagCheck(req).catch(() => {});
  ok(res, out);
}));

async function flagCheck(req) {
  await A.tenantScope(req, async (c) => {
    const t = (await c.query(`SELECT flag_threshold FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
    const n = (await c.query(
      `SELECT count(*)::int n FROM access_log WHERE user_id = $1 AND action = 'record_view'
          AND created_at > now() - interval '1 hour'`, [req.user.id])).rows[0].n;
    if (n > (t.flag_threshold || 50)) {
      const hour = new Date().toISOString().slice(0, 13);
      await notify(c, 'agent.flag', { user_id: req.user.id, name: req.user.name, count: n },
        { roles: ['owner'], dedupe: 'flag:' + req.user.id + ':' + hour });
    }
  });
}

function customerFields(b) {
  return {
    salutation: str(b.salutation, 20), first_name: str(b.first_name, 80), last_name: str(b.last_name, 80),
    phone: str(b.phone, 40), whatsapp: str(b.whatsapp, 40), email: str(b.email, 160),
    street: str(b.street, 160), postal_code: str(b.postal_code, 10), city: str(b.city, 80),
    notes: str(b.notes, 4000), birth_date: date(b.birth_date),
    iban_last4: str(b.iban_last4, 8) ? String(b.iban_last4).replace(/\s+/g, '').toUpperCase().slice(-4) : null,
    preferred_channel: ['whatsapp', 'email', 'phone', 'letter'].includes(b.preferred_channel) ? b.preferred_channel : null
  };
}

// POST /api/customers
router.post('/', A.requirePerm('customers.create'), asyncH(async (req, res) => {
  const b = req.body || {};
  const f = customerFields(b);
  if (!f.first_name || !f.last_name) return fail(res, 400, 'name_required');
  if (f.email && !EMAIL.test(f.email)) return fail(res, 400, 'bad_email');
  // agents always own what they create; others may assign
  const assigned = P.full(req.perms, 'customers.edit') ? (uuid(b.assigned_user_id) || req.user.id) : req.user.id;
  const out = await A.scope(req, async (c) => {
    const n = (await c.query('SELECT count(*)::int n FROM customers WHERE is_active')).rows[0].n;
    if (n >= req.user.max_customers) return { err: 'customer_limit_reached' };
    if (!bool(b.force)) {
      const dup = (await c.query(
        `SELECT id, first_name, last_name, phone, email, city FROM customers
          WHERE is_active AND (
            (lower(first_name) = lower($1) AND lower(last_name) = lower($2) AND ($3::text IS NULL OR postal_code = $3))
            OR ($4::text IS NOT NULL AND regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g') = regexp_replace($4, '[^0-9]', '', 'g'))
            OR ($5::text IS NOT NULL AND lower(email) = lower($5)))
          LIMIT 5`, [f.first_name, f.last_name, f.postal_code, f.phone, f.email])).rows;
      if (dup.length) return { err: 'possible_duplicate', candidates: dup };
    }
    const consent = bool(b.marketing_consent);
    const r = (await c.query(
      `INSERT INTO customers
        (tenant_id, salutation, first_name, last_name, phone, whatsapp, email, street, postal_code, city,
         notes, birth_date, iban_last4, preferred_channel, marketing_consent, consent_at, consent_source,
         assigned_user_id, created_by)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
               CASE WHEN $14 THEN now() END,$15,$16,$17)
       RETURNING *`,
      [f.salutation, f.first_name, f.last_name, f.phone, f.whatsapp || f.phone, f.email, f.street, f.postal_code,
       f.city, f.notes, f.birth_date, f.iban_last4, f.preferred_channel, consent, str(b.consent_source, 80),
       assigned, req.user.id])).rows[0];
    if (consent) {
      await c.query(`INSERT INTO consent_log (tenant_id, customer_id, consent, source, user_id)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, true, $2, $3)`,
        [r.id, str(b.consent_source, 80) || 'erfasst', req.user.id]);
    }
    await logEvent(c, req, 'customer.created', { customer_id: r.id });
    return { row: r };
  });
  if (out.err === 'customer_limit_reached') return fail(res, 402, out.err);
  if (out.err) return fail(res, 409, out.err, { candidates: out.candidates });
  ok(res, out.row);
}));

// PATCH /api/customers/:id
router.patch('/:id', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const b = req.body || {};
  const f = customerFields(b);
  const cols = ['salutation', 'first_name', 'last_name', 'phone', 'whatsapp', 'email', 'street', 'postal_code',
                'city', 'notes', 'birth_date', 'iban_last4', 'preferred_channel'];
  const sets = [], params = [];
  for (const k of cols) {
    if (b[k] === undefined) continue;
    if ((k === 'first_name' || k === 'last_name') && !f[k]) return fail(res, 400, 'name_required');
    if (k === 'email' && f.email && !EMAIL.test(f.email)) return fail(res, 400, 'bad_email');
    params.push(f[k]); sets.push(`${k} = $${params.length}`);
  }
  if (b.assigned_user_id !== undefined) {
    if (!P.full(req.perms, 'customers.edit')) return fail(res, 403, 'forbidden');
    params.push(uuid(b.assigned_user_id)); sets.push(`assigned_user_id = $${params.length}`);
  }
  let consentChange = null;
  if (b.marketing_consent !== undefined) {
    consentChange = bool(b.marketing_consent);
    params.push(consentChange); sets.push(`marketing_consent = $${params.length}`);
    sets.push(`consent_at = CASE WHEN $${params.length} THEN now() ELSE consent_at END`);
    params.push(str(b.consent_source, 80)); sets.push(`consent_source = coalesce($${params.length}, consent_source)`);
  }
  if (!sets.length) return fail(res, 400, 'nothing_to_update');
  const out = await A.scope(req, async (c) => {
    const e = await assertEditable(c, req, req.params.id);
    if (e) return { err: e };
    const before = (await c.query('SELECT marketing_consent, assigned_user_id FROM customers WHERE id = $1', [req.params.id])).rows[0];
    params.push(req.params.id);
    const r = (await c.query(`UPDATE customers SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`, params)).rows[0];
    if (consentChange !== null && consentChange !== before.marketing_consent) {
      await c.query(`INSERT INTO consent_log (tenant_id, customer_id, consent, source, user_id)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)`,
        [r.id, consentChange, str(b.consent_source, 80) || 'manuell', req.user.id]);
    }
    if (b.assigned_user_id !== undefined && before.assigned_user_id !== r.assigned_user_id) {
      await c.query(`UPDATE contracts SET assigned_user_id = $1 WHERE customer_id = $2 AND archived_at IS NULL`,
        [r.assigned_user_id, r.id]);
      await logEvent(c, req, 'customer.assigned', { customer_id: r.id, payload: { to: r.assigned_user_id } });
    } else {
      await logEvent(c, req, 'customer.updated', { customer_id: r.id, payload: { fields: Object.keys(b).slice(0, 12) } });
    }
    return { row: r };
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 403, out.err);
  ok(res, out.row);
}));

// POST /api/customers/:id/move — Umzug: energy contracts end, new contracts become possible
router.post('/:id/move', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const d = date(req.body.moved_at);
  if (!d) return fail(res, 400, 'date_required');
  const out = await A.scope(req, async (c) => {
    const e = await assertEditable(c, req, req.params.id);
    if (e) return { err: e };
    await c.query(
      `UPDATE customers SET moved_at = $1, street = coalesce($2, street),
              postal_code = coalesce($3, postal_code), city = coalesce($4, city) WHERE id = $5`,
      [d, str(req.body.street, 160), str(req.body.postal_code, 10), str(req.body.city, 80), req.params.id]);
    const r = await c.query(
      `UPDATE contracts SET status = 'renewal_due', follow_up_date = $1, follow_up_note = 'Umzug'
        WHERE customer_id = $2 AND service_type IN ('electricity','gas') AND archived_at IS NULL
          AND status IN ('active','renewal_due','contacted') RETURNING id`, [d, req.params.id]);
    await logEvent(c, req, 'customer.moved', { customer_id: req.params.id, payload: { moved_at: d, contracts: r.rowCount } });
    return { affected_contracts: r.rowCount };
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 403, out.err);
  ok(res, out);
}));

async function setActive(req, res, active) {
  const out = await A.scope(req, async (c) => {
    const e = await assertEditable(c, req, req.params.id);
    if (e) return { err: e };
    await c.query(
      `UPDATE customers SET is_active = $1, deactivated_at = CASE WHEN $1 THEN NULL ELSE now() END,
              deactivated_by = CASE WHEN $1 THEN NULL ELSE $2::uuid END WHERE id = $3`,
      [active, req.user.id, req.params.id]);
    await logEvent(c, req, active ? 'customer.reactivated' : 'customer.deactivated', { customer_id: req.params.id });
    return {};
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 403, out.err);
  ok(res);
}
router.post('/:id/deactivate', A.requirePerm('customers.edit'), asyncH((req, res) => setActive(req, res, false)));
router.post('/:id/reactivate', A.requirePerm('customers.edit'), asyncH((req, res) => setActive(req, res, true)));
// DELETE keeps its old URL but never erases: the customer is deactivated
router.delete('/:id', A.requirePerm('customers.edit'), asyncH((req, res) => setActive(req, res, false)));

// POST /api/customers/:id/merge { source_id } — the source is merged into :id and deactivated
router.post('/:id/merge', A.requirePerm('customers.merge'), asyncH(async (req, res) => {
  const target = req.params.id, source = uuid(req.body.source_id);
  if (!source || source === target) return fail(res, 400, 'bad_request');
  const out = await A.scope(req, async (c) => {
    const rows = (await c.query('SELECT * FROM customers WHERE id = ANY($1)', [[target, source]])).rows;
    const t = rows.find(r => r.id === target), s = rows.find(r => r.id === source);
    if (!t || !s) return { err: 'not_found' };
    const fill = ['salutation', 'phone', 'whatsapp', 'email', 'street', 'postal_code', 'city', 'birth_date', 'iban_last4', 'preferred_channel'];
    const sets = [], p = [];
    for (const k of fill) if (t[k] == null && s[k] != null) { p.push(s[k]); sets.push(`${k} = $${p.length}`); }
    if (s.notes) { p.push([t.notes, s.notes].filter(Boolean).join('\n\n')); sets.push(`notes = $${p.length}`); }
    if (s.marketing_consent && !t.marketing_consent) {
      sets.push('marketing_consent = true'); p.push(s.consent_at); sets.push(`consent_at = $${p.length}`);
      p.push(s.consent_source); sets.push(`consent_source = $${p.length}`);
    }
    if (sets.length) { p.push(target); await c.query(`UPDATE customers SET ${sets.join(', ')} WHERE id = $${p.length}`, p); }
    for (const tbl of ['contracts', 'documents', 'activities', 'tasks', 'inbox_messages', 'suggestions', 'consent_log']) {
      await c.query(`UPDATE ${tbl} SET customer_id = $1 WHERE customer_id = $2`, [target, source]);
    }
    await c.query(`UPDATE events SET customer_id = $1 WHERE customer_id = $2`, [target, source]);
    await c.query(`INSERT INTO customer_tags (tenant_id, customer_id, tag_id)
                   SELECT tenant_id, $1, tag_id FROM customer_tags WHERE customer_id = $2 ON CONFLICT DO NOTHING`, [target, source]);
    await c.query(`DELETE FROM customer_tags WHERE customer_id = $1`, [source]);
    await c.query(`DELETE FROM campaign_recipients r WHERE r.customer_id = $2
                     AND EXISTS (SELECT 1 FROM campaign_recipients x WHERE x.campaign_id = r.campaign_id AND x.customer_id = $1)`, [target, source]);
    await c.query(`UPDATE campaign_recipients SET customer_id = $1 WHERE customer_id = $2`, [target, source]);
    await c.query(`UPDATE customers SET is_active = false, merged_into = $1, deactivated_at = now(), deactivated_by = $3
                    WHERE id = $2`, [target, source, req.user.id]);
    await logEvent(c, req, 'customer.merged', { customer_id: target,
      payload: { source_id: source, source_name: s.first_name + ' ' + s.last_name } });
    return {};
  });
  if (out.err) return fail(res, 404, out.err);
  ok(res);
}));

// GET /api/customers/:id/export — the customer's complete file (Art. 15/20 GDPR), owner only, logged
router.get('/:id/export', A.requirePerm('export.customers'), asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const one = async (sql) => (await c.query(sql, [req.params.id])).rows;
    const cu = (await one('SELECT * FROM customers WHERE id = $1'))[0];
    if (!cu) return null;
    const data = {
      exported_at: new Date().toISOString(), customer: cu,
      contracts: await one('SELECT * FROM contracts WHERE customer_id = $1 ORDER BY created_at'),
      documents: await one(`SELECT id, file_name, mime_type, size_bytes, created_at, extracted_text FROM documents
                             WHERE customer_id = $1 ORDER BY created_at`),
      contacts: await one('SELECT channel, outcome, note, created_at FROM activities WHERE customer_id = $1 ORDER BY created_at'),
      consent: await one('SELECT consent, source, created_at FROM consent_log WHERE customer_id = $1 ORDER BY created_at'),
      emails: await one(`SELECT from_email, to_email, subject, received_at, folder FROM inbox_messages
                          WHERE customer_id = $1 ORDER BY received_at`),
      tasks: await one('SELECT title, note, due_date, done_at FROM tasks WHERE customer_id = $1')
    };
    await c.query(`INSERT INTO access_log (tenant_id, user_id, action, row_count, ip_address)
                   VALUES (current_setting('app.tenant_id')::uuid, $1, 'export_customer_file', 1, $2)`,
      [req.user.id, String(req.ip || '').replace(/^::ffff:/, '') || null]);
    await logEvent(c, req, 'customer.exported', { customer_id: req.params.id });
    return data;
  });
  if (!out) return fail(res, 404, 'not_found');
  const name = ('kunde-' + out.customer.last_name + '-' + out.customer.first_name).replace(/[^A-Za-z0-9\-]/g, '_');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '.json"');
  res.send(JSON.stringify(out, null, 2));
}));

// Tags on a customer
router.post('/:id/tags', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const tag = uuid(req.body.tag_id);
  if (!tag) return fail(res, 400, 'bad_request');
  const out = await A.scope(req, async (c) => {
    const e = await assertEditable(c, req, req.params.id);
    if (e) return { err: e };
    await c.query(`INSERT INTO customer_tags (tenant_id, customer_id, tag_id)
                   VALUES (current_setting('app.tenant_id')::uuid, $1, $2) ON CONFLICT DO NOTHING`, [req.params.id, tag]);
    return {};
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 403, out.err);
  ok(res);
}));
router.delete('/:id/tags/:tag', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const tag = uuid(req.params.tag);
  if (!tag) return fail(res, 404, 'not_found');
  await A.scope(req, (c) => c.query('DELETE FROM customer_tags WHERE customer_id = $1 AND tag_id = $2', [req.params.id, tag]));
  ok(res);
}));

// POST /api/customers/bulk { ids, action, ... } — assign, follow-up, tag, export
router.post('/bulk', asyncH(async (req, res) => {
  const ids = uuids(req.body.ids);
  const action = req.body.action;
  if (!ids.length) return fail(res, 400, 'nothing_selected');
  if (action === 'export') {
    if (!P.has(req.perms, 'export.customers')) return fail(res, 403, 'forbidden');
    const rows = await A.scope(req, async (c) => {
      const r = (await c.query(
        `SELECT cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email, cu.street, cu.postal_code, cu.city,
                x.service_type, x.provider_name, x.contract_number, x.start_date, x.end_date, x.notice_period_days,
                x.cancel_deadline, x.status
           FROM customers cu LEFT JOIN contracts x ON x.customer_id = cu.id AND x.archived_at IS NULL
          WHERE cu.id = ANY($1) ORDER BY cu.last_name, x.cancel_deadline`, [ids])).rows;
      await c.query(`INSERT INTO access_log (tenant_id, user_id, action, row_count, ip_address)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, 'export', $2, $3)`,
        [req.user.id, r.length, String(req.ip || '').replace(/^::ffff:/, '') || null]);
      return r;
    });
    const head = ['Vorname', 'Nachname', 'Telefon', 'WhatsApp', 'E-Mail', 'Straße', 'PLZ', 'Ort', 'Dienstleistung',
      'Anbieter', 'Vertragsnummer', 'Beginn', 'Ende', 'Kündigungsfrist', 'Kündigungstermin', 'Status'];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="auswahl.csv"');
    return res.send(toCsv(head, rows.map(r => Object.values(r).map(v => v instanceof Date ? v.toISOString().slice(0, 10) : v))));
  }
  if (action === 'assign') {
    if (!P.full(req.perms, 'customers.edit')) return fail(res, 403, 'forbidden');
    const to = uuid(req.body.user_id);
    if (!to) return fail(res, 400, 'bad_request');
    const n = await A.scope(req, async (c) => {
      const u = await c.query(`SELECT 1 FROM users WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid
                                  AND status = 'active'`, [to]);
      if (!u.rowCount) return -1;
      const r = await c.query('UPDATE customers SET assigned_user_id = $1 WHERE id = ANY($2)', [to, ids]);
      await c.query('UPDATE contracts SET assigned_user_id = $1 WHERE customer_id = ANY($2) AND archived_at IS NULL', [to, ids]);
      await logEvent(c, req, 'customers.bulk_assigned', { payload: { count: r.rowCount, to } });
      return r.rowCount;
    });
    if (n < 0) return fail(res, 400, 'bad_user');
    return ok(res, { updated: n });
  }
  if (action === 'followup') {
    if (!P.has(req.perms, 'customers.edit')) return fail(res, 403, 'forbidden');
    const d = date(req.body.due_date);
    if (!d) return fail(res, 400, 'date_required');
    const n = await A.scope(req, async (c) => {
      const visible = (await c.query(`SELECT id, assigned_user_id FROM customers WHERE id = ANY($1)`, [ids])).rows;
      for (const v of visible) {
        await c.query(`INSERT INTO tasks (tenant_id, user_id, customer_id, title, due_date, created_by)
                       VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
          [req.scopeUser ? req.user.id : (v.assigned_user_id || req.user.id), v.id,
           str(req.body.title, 200) || 'Wiedervorlage', d, req.user.id]);
      }
      return visible.length;
    });
    return ok(res, { created: n });
  }
  if (action === 'tag' || action === 'untag') {
    if (!P.has(req.perms, 'customers.edit')) return fail(res, 403, 'forbidden');
    const tag = uuid(req.body.tag_id);
    if (!tag) return fail(res, 400, 'bad_request');
    await A.scope(req, (c) => action === 'tag'
      ? c.query(`INSERT INTO customer_tags (tenant_id, customer_id, tag_id)
                 SELECT current_setting('app.tenant_id')::uuid, id, $2 FROM customers WHERE id = ANY($1)
                 ON CONFLICT DO NOTHING`, [ids, tag])
      : c.query('DELETE FROM customer_tags WHERE customer_id = ANY($1) AND tag_id = $2', [ids, tag]));
    return ok(res);
  }
  fail(res, 400, 'unknown_action');
}));

module.exports = router;
