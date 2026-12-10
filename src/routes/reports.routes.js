/**
 * Reports (specification 5.9) and the data quality panel. Every report can
 * be exported as CSV or XLSX. Agents with reports.view = 'own' see their
 * own numbers only.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const X = require('../xlsx');
const { ok, fail, asyncH, toCsv } = require('../util');

router.use(A.requireAuth, A.requirePerm('reports.view'));

const own = (req, col) => P.full(req.perms, 'reports.view') && P.full(req.perms, 'customers.view.all') ? ''
  : ` AND ${col} = current_setting('app.user_id')::uuid `;
const LIVE = `k.archived_at IS NULL`;
const OPEN = `k.archived_at IS NULL AND k.status IN ('active','renewal_due','contacted')`;

async function overview(req) {
  return A.scope(req, async (c) => {
    const q = async (sql) => (await c.query(sql)).rows;
    const mine = own(req, 'k.assigned_user_id');
    const bySector = await q(`SELECT coalesce(k.sector::text,'other') AS sector, count(*)::int AS n,
        count(*) FILTER (WHERE ${OPEN})::int AS open FROM contracts k WHERE ${LIVE} ${mine} GROUP BY 1 ORDER BY n DESC`);
    const byService = await q(`SELECT k.service_type, count(*)::int AS n FROM contracts k WHERE ${LIVE} ${mine} GROUP BY 1 ORDER BY n DESC`);
    const byProvider = await q(`SELECT coalesce(nullif(btrim(k.provider_name),''),'—') AS provider, count(*)::int AS n,
        count(*) FILTER (WHERE k.status = 'renewed')::int AS renewed, count(*) FILTER (WHERE k.status = 'lost')::int AS lost
        FROM contracts k WHERE ${LIVE} ${mine} GROUP BY 1 ORDER BY n DESC LIMIT 25`);
    const byAgent = await q(`SELECT coalesce(u.name,'—') AS agent, count(k.id)::int AS n,
        count(*) FILTER (WHERE k.status = 'renewed')::int AS renewed, count(*) FILTER (WHERE k.status = 'lost')::int AS lost,
        count(*) FILTER (WHERE ${OPEN})::int AS open
        FROM contracts k LEFT JOIN users u ON u.id = k.assigned_user_id AND u.tenant_id = k.tenant_id
        WHERE ${LIVE} ${mine} GROUP BY 1 ORDER BY n DESC`);
    const byMonth = await q(`SELECT to_char(date_trunc('month', k.cancel_deadline),'YYYY-MM') AS month,
        count(*) FILTER (WHERE k.sector = 'energy')::int AS energy, count(*) FILTER (WHERE k.sector = 'telecom')::int AS telecom,
        count(*) FILTER (WHERE k.sector = 'insurance')::int AS insurance, count(*) FILTER (WHERE k.sector IS NULL)::int AS other,
        count(*)::int AS n
        FROM contracts k WHERE ${OPEN} ${mine}
          AND k.cancel_deadline >= date_trunc('month', CURRENT_DATE) AND k.cancel_deadline < date_trunc('month', CURRENT_DATE) + interval '12 months'
        GROUP BY 1 ORDER BY 1`);
    const mineA = own(req, 'a.user_id');
    const renewalTrend = await q(`SELECT to_char(date_trunc('month', a.created_at),'YYYY-MM') AS month,
        count(*) FILTER (WHERE a.outcome = 'renewed')::int AS renewed, count(*) FILTER (WHERE a.outcome = 'refused')::int AS lost
        FROM activities a WHERE a.outcome IN ('renewed','refused') AND a.created_at > date_trunc('month', now()) - interval '11 months' ${mineA}
        GROUP BY 1 ORDER BY 1`);
    const renewalBySector = await q(`SELECT coalesce(k.sector::text,'other') AS sector,
        count(*) FILTER (WHERE a.outcome = 'renewed')::int AS renewed, count(*) FILTER (WHERE a.outcome = 'refused')::int AS lost
        FROM activities a JOIN contracts k ON k.id = a.contract_id
        WHERE a.outcome IN ('renewed','refused') AND a.created_at > now() - interval '12 months' ${mineA} GROUP BY 1`);
    const renewalByAgent = await q(`SELECT coalesce(u.name,'—') AS agent,
        count(*) FILTER (WHERE a.outcome = 'renewed')::int AS renewed, count(*) FILTER (WHERE a.outcome = 'refused')::int AS lost
        FROM activities a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.outcome IN ('renewed','refused') AND a.created_at > now() - interval '12 months' ${mineA} GROUP BY 1 ORDER BY 2 DESC`);
    const funnel = (await q(`SELECT count(*)::int AS archived,
        count(*) FILTER (WHERE k.status IN ('renewal_due','contacted','renewed','lost','expired')
                            OR (k.status = 'active' AND k.cancel_deadline - CURRENT_DATE <= k.reminder_lead_days))::int AS due,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM activities a WHERE a.contract_id = k.id))::int AS contacted,
        count(*) FILTER (WHERE k.status = 'renewed')::int AS renewed,
        count(*) FILTER (WHERE k.status = 'lost')::int AS lost
        FROM contracts k WHERE ${LIVE} ${mine}`))[0];
    const commission = P.has(req.perms, 'commission.view') ? (await q(`SELECT
        count(*) FILTER (WHERE k.submission_status = 'confirmed' AND k.commission_received)::int AS received,
        count(*) FILTER (WHERE k.submission_status = 'confirmed' AND NOT k.commission_received)::int AS outstanding,
        count(*) FILTER (WHERE k.submission_status IN ('submitted','review'))::int AS pending
        FROM contracts k WHERE ${LIVE} ${mine}`))[0] : null;
    return { bySector, byService, byProvider, byAgent, byMonth, renewalTrend, renewalBySector, renewalByAgent, funnel, commission };
  });
}

async function quality(req) {
  return A.scope(req, async (c) => {
    const q = async (sql) => (await c.query(sql)).rows;
    const mine = own(req, 'k.assigned_user_id');
    const base = `SELECT k.id, k.customer_id, k.service_type, k.provider_name, k.end_date, k.notice_period_days,
        k.cancel_deadline, (k.cancel_deadline - CURRENT_DATE) AS days_remaining, cu.first_name, cu.last_name
        FROM contracts k JOIN customers cu ON cu.id = k.customer_id WHERE ${OPEN} ${mine}`;
    return {
      no_end: await q(`${base} AND k.end_date IS NULL LIMIT 200`),
      no_notice: await q(`${base} AND k.notice_period_days IS NULL LIMIT 200`),
      no_provider: await q(`${base} AND (k.provider_name IS NULL OR btrim(k.provider_name) IN ('', '—', '-')) ORDER BY k.cancel_deadline LIMIT 200`),
      no_document: await q(`${base} AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.contract_id = k.id AND d.archived_at IS NULL)
                            ORDER BY k.cancel_deadline LIMIT 200`),
      past_deadline: await q(`${base} AND k.reminder_muted = false AND k.cancel_deadline < CURRENT_DATE ORDER BY k.cancel_deadline LIMIT 200`),
      duplicates: await q(`SELECT a.id AS a_id, a.first_name AS a_first, a.last_name AS a_last, a.phone AS a_phone, a.email AS a_email,
            b.id AS b_id, b.first_name AS b_first, b.last_name AS b_last, b.phone AS b_phone, b.email AS b_email,
            CASE WHEN a.email IS NOT NULL AND lower(a.email) = lower(b.email) THEN 'email'
                 WHEN a.phone IS NOT NULL AND regexp_replace(a.phone,'[^0-9]','','g') = regexp_replace(b.phone,'[^0-9]','','g') THEN 'phone'
                 ELSE 'name' END AS reason
          FROM customers a JOIN customers b ON a.id < b.id AND a.is_active AND b.is_active
           AND ((a.email IS NOT NULL AND lower(a.email) = lower(b.email))
             OR (a.phone IS NOT NULL AND length(regexp_replace(a.phone,'[^0-9]','','g')) >= 6
                 AND regexp_replace(a.phone,'[^0-9]','','g') = regexp_replace(b.phone,'[^0-9]','','g'))
             OR (lower(a.first_name) = lower(b.first_name) AND lower(a.last_name) = lower(b.last_name)
                 AND coalesce(a.postal_code,'') = coalesce(b.postal_code,'')))
          ${P.full(req.perms, 'customers.view.all') ? '' : " WHERE a.assigned_user_id = current_setting('app.user_id')::uuid"}
          LIMIT 100`),
      no_contact: await q(`SELECT cu.id AS customer_id, cu.first_name, cu.last_name, cu.city FROM customers cu
          WHERE cu.is_active AND cu.phone IS NULL AND cu.whatsapp IS NULL AND cu.email IS NULL
          ${own(req, 'cu.assigned_user_id')} ORDER BY cu.last_name LIMIT 200`)
    };
  });
}

router.get('/', asyncH(async (req, res) => ok(res, await overview(req))));
router.get('/quality', asyncH(async (req, res) => ok(res, await quality(req))));

// GET /api/reports/export?report=&format=csv|xlsx
const SECTOR_DE = { energy: 'Energie', telecom: 'Telekommunikation', insurance: 'Versicherung', other: 'Sonstige' };
router.get('/export', asyncH(async (req, res) => {
  const report = String(req.query.report || 'overview');
  const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  const sheets = [];
  if (['overview', 'sectors', 'providers', 'agents', 'months', 'renewal', 'funnel', 'commission'].includes(report)) {
    const o = await overview(req);
    const rate = (r, l) => (r + l ? Math.round(r / (r + l) * 100) : '');
    if (report === 'overview' || report === 'sectors')
      sheets.push({ name: 'Sparten', head: ['Sparte', 'Verträge', 'Offen'], rows: o.bySector.map(r => [SECTOR_DE[r.sector] || r.sector, r.n, r.open]) });
    if (report === 'overview' || report === 'providers')
      sheets.push({ name: 'Anbieter', head: ['Anbieter', 'Verträge', 'Verlängert', 'Verloren'], rows: o.byProvider.map(r => [r.provider, r.n, r.renewed, r.lost]) });
    if (report === 'overview' || report === 'agents')
      sheets.push({ name: 'Mitarbeiter', head: ['Mitarbeiter', 'Verträge', 'Offen', 'Verlängert', 'Verloren', 'Quote %'],
        rows: o.byAgent.map(r => [r.agent, r.n, r.open, r.renewed, r.lost, rate(r.renewed, r.lost)]) });
    if (report === 'overview' || report === 'months')
      sheets.push({ name: 'Fälligkeiten', head: ['Monat', 'Energie', 'Telekommunikation', 'Versicherung', 'Sonstige', 'Gesamt'],
        rows: o.byMonth.map(r => [r.month, r.energy, r.telecom, r.insurance, r.other, r.n]) });
    if (report === 'overview' || report === 'renewal')
      sheets.push({ name: 'Verlängerungsquote', head: ['Monat', 'Verlängert', 'Verloren', 'Quote %'],
        rows: o.renewalTrend.map(r => [r.month, r.renewed, r.lost, rate(r.renewed, r.lost)]) });
    if (report === 'overview' || report === 'funnel')
      sheets.push({ name: 'Funnel', head: ['Stufe', 'Anzahl'], rows: [['Archiviert', o.funnel.archived], ['Fällig', o.funnel.due],
        ['Kontaktiert', o.funnel.contacted], ['Verlängert', o.funnel.renewed], ['Verloren', o.funnel.lost]] });
    if ((report === 'overview' || report === 'commission') && o.commission)
      sheets.push({ name: 'Provisionen', head: ['Status', 'Anzahl'], rows: [['Erhalten', o.commission.received],
        ['Offen', o.commission.outstanding], ['Noch nicht bestätigt', o.commission.pending]] });
  } else if (report === 'quality') {
    const qd = await quality(req);
    const names = { no_provider: 'Ohne Anbieter', no_document: 'Ohne Dokument', past_deadline: 'Frist überschritten',
      no_end: 'Ohne Vertragsende', no_notice: 'Ohne Kündigungsfrist' };
    for (const [k, title] of Object.entries(names)) {
      sheets.push({ name: title, head: ['Kunde', 'Dienstleistung', 'Anbieter', 'Vertragsende', 'Kündigungstermin'],
        rows: qd[k].map(r => [r.first_name + ' ' + r.last_name, r.service_type, r.provider_name || '', r.end_date, r.cancel_deadline]) });
    }
    sheets.push({ name: 'Dubletten', head: ['Kunde A', 'Kunde B', 'Grund'],
      rows: qd.duplicates.map(r => [r.a_first + ' ' + r.a_last, r.b_first + ' ' + r.b_last, r.reason]) });
    sheets.push({ name: 'Ohne Kontaktweg', head: ['Kunde', 'Ort'], rows: qd.no_contact.map(r => [r.first_name + ' ' + r.last_name, r.city || '']) });
  } else return fail(res, 400, 'unknown_report');

  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="bericht-${report}-${stamp}.xlsx"`);
    return res.send(X.write(sheets));
  }
  const sh = sheets[0] || { head: [], rows: [] };
  const body = sheets.length === 1 ? toCsv(sh.head, sh.rows)
    : sheets.map(s => s.name + '\r\n' + toCsv(s.head, s.rows).replace(/^﻿/, '')).join('\r\n\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bericht-${report}-${stamp}.csv"`);
  res.send(sheets.length === 1 ? body : '﻿' + body);
}));

module.exports = router;
