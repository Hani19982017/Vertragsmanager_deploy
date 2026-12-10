/**
 * The command centre (specification 5.1). Each section is its own endpoint
 * so the interface can stream them independently and never block on the
 * slowest query. Everything follows the user's data scope: an agent sees
 * their own numbers only.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { ok, asyncH, str } = require('../util');

router.use(A.requireAuth);

const OPEN = `c.status IN ('active','renewal_due','contacted') AND c.archived_at IS NULL`;
/** Agents (no customers.view.all) only count what is assigned to them. */
const mine = (req, alias) => P.full(req.perms, 'customers.view.all') ? ''
  : ` AND (${alias || 'c'}.assigned_user_id = current_setting('app.user_id')::uuid) `;

// Greeting bar: one sentence of substance
router.get('/greeting', asyncH(async (req, res) => {
  const r = await A.scope(req, (c) => c.query(
    `SELECT
       count(*) FILTER (WHERE ${OPEN} AND c.reminder_muted = false AND c.cancel_deadline - CURRENT_DATE BETWEEN 0 AND 14)::int AS urgent,
       count(*) FILTER (WHERE c.archived_at IS NULL AND c.follow_up_date IS NOT NULL AND c.follow_up_date <= CURRENT_DATE)::int AS followups,
       count(*) FILTER (WHERE c.archived_at IS NULL AND c.submission_status = 'rejected')::int AS rejected
     FROM contracts c WHERE true ${mine(req)}`));
  const tasks = await A.scope(req, (c) => c.query(
    `SELECT count(*)::int n FROM tasks t WHERE t.done_at IS NULL AND t.due_date <= CURRENT_DATE
       ${P.full(req.perms, 'customers.view.all') ? '' : " AND t.user_id = current_setting('app.user_id')::uuid"}`));
  const x = r.rows[0];
  x.followups += tasks.rows[0].n;
  ok(res, Object.assign({ name: req.user.name }, x));
}));

// KPI row — six cards, each with a trend against the previous period
router.get('/kpis', asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const one = async (sql, p) => (await c.query(sql, p)).rows[0];
    const scoped = !P.full(req.perms, 'customers.view.all');
    const cnt = await one(`SELECT
        count(*) FILTER (WHERE ${OPEN} AND c.reminder_muted = false AND c.cancel_deadline - CURRENT_DATE BETWEEN 0 AND 14)::int AS urgent,
        count(*) FILTER (WHERE ${OPEN} AND c.reminder_muted = false AND c.cancel_deadline - CURRENT_DATE BETWEEN 0 AND 60)::int AS in60,
        count(*) FILTER (WHERE c.archived_at IS NULL AND c.follow_up_date IS NOT NULL AND c.follow_up_date <= CURRENT_DATE)::int AS followups,
        count(*) FILTER (WHERE c.archived_at IS NULL AND c.submission_status = 'confirmed' AND c.commission_received = false)::int AS commissions
      FROM contracts c WHERE true ${mine(req)}`);
    const tasks = await one(`SELECT count(*)::int n FROM tasks t WHERE t.done_at IS NULL AND t.due_date <= CURRENT_DATE
       ${scoped ? " AND t.user_id = current_setting('app.user_id')::uuid" : ''}`);
    const rr = await one(`SELECT
        count(*) FILTER (WHERE a.outcome = 'renewed' AND a.created_at > now() - interval '90 days')::int AS r1,
        count(*) FILTER (WHERE a.outcome = 'refused' AND a.created_at > now() - interval '90 days')::int AS l1,
        count(*) FILTER (WHERE a.outcome = 'renewed' AND a.created_at <= now() - interval '90 days'
                           AND a.created_at > now() - interval '180 days')::int AS r0,
        count(*) FILTER (WHERE a.outcome = 'refused' AND a.created_at <= now() - interval '90 days'
                           AND a.created_at > now() - interval '180 days')::int AS l0
      FROM activities a WHERE true ${scoped ? " AND a.user_id = current_setting('app.user_id')::uuid" : ''}`);
    const cu = await one(`SELECT count(*)::int AS n,
        count(*) FILTER (WHERE cu.created_at > now() - interval '30 days')::int AS net_new,
        count(*) FILTER (WHERE cu.created_at <= now() - interval '30 days')::int AS before
      FROM customers cu WHERE cu.is_active ${mine(req, 'cu')}`);
    // snapshots exist for the whole office only — agents get trends from live data
    const snap = scoped ? {} : {
      week: (await one(`SELECT metrics FROM kpi_snapshots WHERE day <= CURRENT_DATE - 7 ORDER BY day DESC LIMIT 1`) || {}).metrics,
      month: (await one(`SELECT metrics FROM kpi_snapshots WHERE day <= CURRENT_DATE - 30 ORDER BY day DESC LIMIT 1`) || {}).metrics
    };
    const rate = (r, l) => (r + l ? Math.round(r / (r + l) * 100) : null);
    const cards = [
      { key: 'urgent', value: cnt.urgent, prev: snap.week ? snap.week.urgent : null, period: 'week', tone: 'danger', link: '/kunden?f=urgent' },
      { key: 'in60', value: cnt.in60, prev: snap.month ? snap.month.in60 : null, period: 'month', tone: 'warning', link: '/kunden?f=due60' },
      { key: 'followups', value: cnt.followups + tasks.n, prev: null, period: null, tone: 'accent', link: '/kunden?f=followups' },
      { key: 'renewal', value: rate(rr.r1, rr.l1), prev: rate(rr.r0, rr.l0), period: '90d', tone: 'success', unit: '%', link: '/berichte' },
      { key: 'customers', value: cu.n, prev: cu.before, period: 'month', netNew: cu.net_new, tone: 'info', link: '/kunden' }
    ];
    if (P.has(req.perms, 'commission.view')) {
      cards.push({ key: 'commissions', value: cnt.commissions, prev: null, period: null, tone: 'neutral', link: '/kunden?f=commission' });
    }
    return cards;
  });
  ok(res, out);
}));

// Renewal pipeline — 12 months by cancellation-deadline month, stacked by sector
router.get('/pipeline', asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT to_char(date_trunc('month', c.cancel_deadline), 'YYYY-MM') AS m,
            coalesce(c.sector::text, 'other') AS s, count(*)::int AS n
       FROM contracts c
      WHERE ${OPEN}
        AND c.cancel_deadline >= date_trunc('month', CURRENT_DATE)
        AND c.cancel_deadline < date_trunc('month', CURRENT_DATE) + interval '12 months'
        ${mine(req)}
      GROUP BY 1, 2 ORDER BY 1`));
  const months = [];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    months.push({ m: d.toISOString().slice(0, 7), energy: 0, telecom: 0, insurance: 0, other: 0 });
  }
  for (const r of rows.rows) {
    const b = months.find(x => x.m === r.m);
    if (b) b[r.s] = (b[r.s] || 0) + r.n;
  }
  ok(res, months);
}));

const contactCols = `cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email`;

// Today's work queue — three columns
router.get('/queue', asyncH(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null;
  const sector = ['energy', 'telecom', 'insurance'].includes(req.query.sector) ? req.query.sector : null;
  const out = await A.scope(req, async (c) => {
    const followups = (await c.query(
      `SELECT 'contract' AS type, c.id, c.customer_id, c.service_type, c.provider_name, c.follow_up_date AS due,
              c.follow_up_note AS note, c.cancel_deadline, (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.archived_at IS NULL AND c.follow_up_date IS NOT NULL AND c.follow_up_date <= CURRENT_DATE ${mine(req)}
       UNION ALL
       SELECT 'task', t.id, t.customer_id, NULL, NULL, t.due_date, t.title, NULL, NULL,
              cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email
         FROM tasks t LEFT JOIN customers cu ON cu.id = t.customer_id
        WHERE t.done_at IS NULL AND t.due_date <= CURRENT_DATE
          ${P.full(req.perms, 'customers.view.all') ? '' : " AND t.user_id = current_setting('app.user_id')::uuid"}
        ORDER BY due LIMIT 60`)).rows;
    const due = (await c.query(
      `SELECT c.id, c.customer_id, c.service_type, c.sector, c.provider_name, c.end_date, c.cancel_deadline,
              c.submission_status, c.signed_date, c.follow_up_date, c.status,
              (c.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE ${OPEN} AND c.reminder_muted = false AND c.cancel_deadline >= CURRENT_DATE
          AND ${month ? `to_char(c.cancel_deadline, 'YYYY-MM') = $1` : `(c.cancel_deadline - CURRENT_DATE) <= greatest(c.reminder_lead_days, 60)`}
          ${sector ? ` AND c.sector = '${sector}'` : ''}
          ${mine(req)}
        ORDER BY c.cancel_deadline LIMIT 80`, month ? [month] : [])).rows;
    const attention = [];
    const push = (kind, rows) => rows.forEach(r => attention.push(Object.assign({ kind }, r)));
    push('rejected', (await c.query(
      `SELECT c.id, c.customer_id, c.service_type, c.provider_name, c.rejection_reason AS info, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.archived_at IS NULL AND c.submission_status = 'rejected'
          AND c.status IN ('active','renewal_due','contacted') ${mine(req)}
        ORDER BY c.updated_at DESC LIMIT 20`)).rows);
    push('past_deadline', (await c.query(
      `SELECT c.id, c.customer_id, c.service_type, c.provider_name, (CURRENT_DATE - c.cancel_deadline) AS info, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE ${OPEN} AND c.reminder_muted = false AND c.cancel_deadline < CURRENT_DATE ${mine(req)}
        ORDER BY c.cancel_deadline LIMIT 20`)).rows);
    push('withdrawal', (await c.query(
      `SELECT c.id, c.customer_id, c.service_type, c.provider_name, 14 - (CURRENT_DATE - c.signed_date) AS info, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.archived_at IS NULL AND c.signed_date IS NOT NULL
          AND 14 - (CURRENT_DATE - c.signed_date) BETWEEN 0 AND 3 ${mine(req)}
        LIMIT 20`)).rows);
    push('incomplete', (await c.query(
      `SELECT c.id, c.customer_id, c.service_type, c.provider_name, NULL AS info, ${contactCols}
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE ${OPEN} AND (c.provider_name IS NULL OR btrim(c.provider_name) IN ('', '—', '-')) ${mine(req)}
        ORDER BY c.cancel_deadline LIMIT 20`)).rows);
    if (P.has(req.perms, 'integrations.manage') || P.full(req.perms, 'customers.view.all')) {
      push('sync_failed', (await c.query(
        `SELECT i.id, NULL::uuid AS customer_id, NULL AS service_type, i.kind AS provider_name, i.last_error AS info,
                NULL AS first_name, NULL AS last_name, NULL AS phone, NULL AS whatsapp, NULL AS email
           FROM integrations i WHERE i.status = 'error'`)).rows);
      const s = (await c.query(`SELECT count(*)::int n FROM suggestions WHERE status = 'open'`)).rows[0].n;
      if (s) attention.push({ kind: 'suggestions', info: s });
    }
    return { followups, due, attention };
  });
  ok(res, out);
}));

// Activity feed — the last 20 team actions (agents: their own)
router.get('/activity', asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT e.id, e.kind, e.payload, e.created_at, e.customer_id, e.contract_id,
            u.name AS user_name, cu.first_name, cu.last_name
       FROM events e
       LEFT JOIN users u ON u.id = e.user_id AND u.tenant_id = e.tenant_id
       LEFT JOIN customers cu ON cu.id = e.customer_id
      WHERE true ${P.full(req.perms, 'customers.view.all') ? '' : " AND e.user_id = current_setting('app.user_id')::uuid"}
      ORDER BY e.created_at DESC LIMIT 20`));
  ok(res, rows.rows);
}));

module.exports = router;
