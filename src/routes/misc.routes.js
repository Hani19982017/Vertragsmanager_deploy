const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const M = require('../mailer');
const { raw } = require('../db');
const { ok, fail, asyncH, toCsv } = require('../util');

router.use(A.requireAuth);

// GET /api/stats — compact counters (navigation badges)
router.get('/stats', asyncH(async (req, res) => {
  const mine = P.full(req.perms, 'customers.view.all') ? '' : " AND assigned_user_id = current_setting('app.user_id')::uuid";
  const s = await A.scope(req, async (c) => {
    const one = async (sql) => (await c.query(sql)).rows[0];
    const k = await one(`SELECT
        count(*) FILTER (WHERE status IN ('active','renewal_due','contacted') AND reminder_muted = false
                           AND cancel_deadline - CURRENT_DATE BETWEEN 0 AND 14)::int AS urgent,
        count(*) FILTER (WHERE status IN ('active','renewal_due','contacted') AND reminder_muted = false
                           AND cancel_deadline - CURRENT_DATE BETWEEN 0 AND 60)::int AS in60,
        count(*) FILTER (WHERE follow_up_date IS NOT NULL AND follow_up_date <= CURRENT_DATE)::int AS followups,
        count(*) FILTER (WHERE submission_status IN ('submitted','review','rejected')
                           AND status IN ('active','renewal_due','contacted'))::int AS unconfirmed,
        count(*) FILTER (WHERE status = 'renewed')::int AS renewed,
        count(*) FILTER (WHERE status = 'lost')::int AS lost
      FROM contracts WHERE archived_at IS NULL ${mine}`);
    const cu = await one(`SELECT count(*)::int AS customers FROM customers WHERE is_active`);
    const inbox = P.has(req.perms, 'inbox.access') ? await one(
      `SELECT count(*)::int AS unread FROM inbox_messages WHERE folder = 'inbox' AND state = 'new' AND NOT is_read`) : { unread: 0 };
    const sug = await one(`SELECT count(*)::int AS suggestions FROM suggestions WHERE status = 'open'`);
    return Object.assign({}, k, cu, inbox, sug);
  });
  s.renewal_rate = (s.renewed + s.lost) ? Math.round(s.renewed / (s.renewed + s.lost) * 100) : 0;
  ok(res, s);
}));

// GET /api/export.csv — owner only, every export is logged with user, row count, IP and time
router.get('/export.csv', A.requirePerm('export.customers'), asyncH(async (req, res) => {
  const rows = await A.scope(req, async (c) => {
    const r = await c.query(
      `SELECT cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email, cu.street, cu.postal_code, cu.city,
              c.service_type, c.provider_name, c.contract_number, c.start_date, c.end_date, c.notice_period_days,
              c.cancel_deadline, c.status, c.submission_status
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.archived_at IS NULL AND cu.is_active
        ORDER BY cu.last_name, c.cancel_deadline`);
    await c.query(
      `INSERT INTO access_log (tenant_id, user_id, action, row_count, ip_address)
       VALUES (current_setting('app.tenant_id')::uuid, $1, 'export', $2, $3)`,
      [req.user.id, r.rowCount, String(req.ip || '').replace(/^::ffff:/, '') || null]);
    return r.rows;
  });
  const head = ['Vorname', 'Nachname', 'Telefon', 'WhatsApp', 'E-Mail', 'Straße', 'PLZ', 'Ort', 'Dienstleistung', 'Anbieter',
    'Vertragsnummer', 'Beginn', 'Ende', 'Kündigungsfrist', 'Kündigungstermin', 'Status', 'Anbieterstatus'];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="kunden.csv"');
  res.send(toCsv(head, rows.map(r => Object.values(r))));
}));

// GET /api/access-log — v1 compatibility
router.get('/access-log', A.requirePerm('audit.view'), asyncH(async (req, res) => {
  const r = await A.tenantScope(req, (c) => c.query(
    `SELECT a.*, u.name AS user_name FROM access_log a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
      WHERE a.action <> 'record_view' ORDER BY a.created_at DESC LIMIT 50`));
  ok(res, r.rows);
}));

// GET /api/storage — what this office stores: database rows and uploaded files
router.get('/storage', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const files = (await c.query(`SELECT COALESCE(SUM(size_bytes),0)::bigint AS b, count(*)::int AS n FROM documents`)).rows[0];
    const text = (await c.query(
      `SELECT (SELECT COALESCE(SUM(pg_column_size(cu.*)),0) FROM customers cu) +
              (SELECT COALESCE(SUM(pg_column_size(ct.*)),0) FROM contracts ct) +
              (SELECT COALESCE(SUM(pg_column_size(a.*)),0) FROM activities a) +
              (SELECT COALESCE(SUM(pg_column_size(d.*)),0) FROM documents d) AS b`)).rows[0].b;
    const n = (await c.query(`SELECT count(*)::int n FROM customers WHERE is_active`)).rows[0].n;
    return { files: Number(files.b), documents: files.n, text: Number(text), total: Number(files.b) + Number(text), customers: n };
  });
  ok(res, out);
}));

// POST /api/feedback { message } — a note to the platform team
router.post('/feedback', asyncH(async (req, res) => {
  const msg = String((req.body && req.body.message) || '').trim().slice(0, 5000);
  if (!msg) return fail(res, 400, 'empty');
  const to = process.env.FEEDBACK_EMAIL;
  if (!to) return fail(res, 501, 'feedback_not_configured');
  const sent = await M.send({
    to, subject: 'Feedback / Vorschlag von ' + (req.user.email || 'Nutzer'),
    text: 'Von: ' + (req.user.name || '') + ' <' + (req.user.email || '') + '>\nFirma: ' + (req.user.company_name || '') +
          ' (' + (req.user.tenant_id || '') + ')\n\n' + msg
  }).catch(() => false);
  if (!sent) return fail(res, 501, 'feedback_not_configured');
  ok(res);
}));

// GET /api/dbsize — owner only
router.get('/dbsize', A.requireOwner, asyncH(async (_req, res) => {
  const r = await raw(`SELECT pg_database_size(current_database()) AS bytes, pg_size_pretty(pg_database_size(current_database())) AS pretty`);
  ok(res, { bytes: Number(r.rows[0].bytes), pretty: r.rows[0].pretty });
}));

module.exports = router;
