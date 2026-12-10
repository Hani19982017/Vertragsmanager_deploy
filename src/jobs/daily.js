/**
 * The daily job — runs per tenant, inside that tenant's row level security
 * context, without anyone opening the application (principle 6):
 *   1. moves contracts into the due state (and long-past ones to expired)
 *   2. marks dormant customers
 *   3. writes the KPI snapshot used for the dashboard trends
 *   4. raises notifications (escalation steps, withdrawal windows closing)
 *   5. sends the morning digest
 *   6. applies the retention periods (inbox content, access log)
 */
const { withTenant, raw } = require('../db');
const M = require('../mailer');
const { notify } = require('../events');

async function metrics(c) {
  const one = async (sql) => (await c.query(sql)).rows[0];
  const open = `status IN ('active','renewal_due','contacted') AND archived_at IS NULL AND reminder_muted = false`;
  const m = await one(`SELECT
      count(*) FILTER (WHERE ${open} AND cancel_deadline - CURRENT_DATE BETWEEN 0 AND 14)::int AS urgent,
      count(*) FILTER (WHERE ${open} AND cancel_deadline - CURRENT_DATE BETWEEN 0 AND 60)::int AS in60,
      count(*) FILTER (WHERE archived_at IS NULL AND follow_up_date IS NOT NULL AND follow_up_date <= CURRENT_DATE)::int AS followups,
      count(*) FILTER (WHERE archived_at IS NULL AND submission_status = 'confirmed' AND commission_received = false)::int AS open_commissions
    FROM contracts`);
  const cu = await one(`SELECT count(*)::int AS customers FROM customers WHERE is_active`);
  const rr = await one(`SELECT
      count(*) FILTER (WHERE outcome = 'renewed')::int AS renewed,
      count(*) FILTER (WHERE outcome = 'refused')::int AS lost
    FROM activities WHERE created_at > now() - interval '90 days'`);
  const rate = rr.renewed + rr.lost ? Math.round(rr.renewed / (rr.renewed + rr.lost) * 100) : null;
  return Object.assign({}, m, cu, { renewal_rate: rate });
}

async function runForTenant(t) {
  const info = { tenant: t.id };
  await withTenant(t.id, null, async (c) => {
    info.due = (await c.query(
      `UPDATE contracts SET status = 'renewal_due'
        WHERE status = 'active' AND reminder_muted = false AND archived_at IS NULL
          AND (cancel_deadline - CURRENT_DATE) <= reminder_lead_days`)).rowCount;
    info.expired = (await c.query(
      `UPDATE contracts SET status = 'expired'
        WHERE status IN ('active','renewal_due','contacted') AND archived_at IS NULL
          AND end_date < CURRENT_DATE - 30`)).rowCount;
    info.dormant = (await c.query(
      `UPDATE customers cu SET dormant_since = CURRENT_DATE
        WHERE cu.is_active AND cu.dormant_since IS NULL
          AND coalesce(cu.last_contact_at, cu.created_at) < now() - interval '12 months'
          AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND x.archived_at IS NULL
                        AND x.status IN ('active','renewal_due','contacted'))`)).rowCount;

    const m = await metrics(c);
    await c.query(
      `INSERT INTO kpi_snapshots (tenant_id, day, metrics) VALUES ($1, CURRENT_DATE, $2)
       ON CONFLICT (tenant_id, day) DO UPDATE SET metrics = EXCLUDED.metrics`, [t.id, JSON.stringify(m)]);
    info.metrics = m;

    // escalation steps: one grouped notification per responsible user and day
    const steps = (t.escalation_days && t.escalation_days.length ? t.escalation_days : [90, 45, 14]);
    const hits = (await c.query(
      `SELECT c.id, c.assigned_user_id, (c.cancel_deadline - CURRENT_DATE) AS d
         FROM contracts c
        WHERE c.status IN ('active','renewal_due','contacted') AND c.archived_at IS NULL
          AND c.reminder_muted = false AND (c.cancel_deadline - CURRENT_DATE) = ANY($1::int[])`, [steps])).rows;
    const byUser = new Map();
    for (const h of hits) {
      const k = h.assigned_user_id || 'owners';
      byUser.set(k, (byUser.get(k) || 0) + 1);
    }
    const dayKey = new Date().toISOString().slice(0, 10);
    for (const [k, n] of byUser) {
      await notify(c, 'deadline.approaching', { count: n },
        k === 'owners' ? { dedupe: 'deadline:' + dayKey } : { userId: k, dedupe: 'deadline:' + dayKey });
    }
    const wd = (await c.query(
      `SELECT c.id, c.customer_id, c.assigned_user_id, cu.first_name, cu.last_name,
              14 - (CURRENT_DATE - c.signed_date) AS days_left
         FROM contracts c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.signed_date IS NOT NULL AND c.archived_at IS NULL
          AND 14 - (CURRENT_DATE - c.signed_date) BETWEEN 0 AND 3`)).rows;
    for (const w of wd) {
      await notify(c, 'withdrawal.closing',
        { contract_id: w.id, customer_id: w.customer_id, name: w.first_name + ' ' + w.last_name, days_left: w.days_left },
        w.assigned_user_id ? { userId: w.assigned_user_id, dedupe: 'withdrawal:' + w.id } : { dedupe: 'withdrawal:' + w.id });
    }

    // retention
    info.inboxPurged = (await c.query(
      `DELETE FROM inbox_messages WHERE received_at < now() - make_interval(months => $1::int)`,
      [t.inbox_retention_months || 24])).rowCount;
    info.logPurged = (await c.query(
      `DELETE FROM access_log WHERE created_at < now() - make_interval(months => $1::int)`,
      [t.log_retention_months || 24])).rowCount;
    await c.query(`DELETE FROM notifications WHERE read_at IS NOT NULL AND read_at < now() - interval '90 days'`);

    // morning digest
    if (t.digest_enabled && M.enabled() && (m.urgent || m.followups)) {
      const owners = (await c.query(
        `SELECT email, name, locale FROM users
          WHERE tenant_id = $1 AND status = 'active' AND role IN ('owner','manager')`, [t.id])).rows;
      const unconfirmed = (await c.query(
        `SELECT count(*)::int n FROM contracts WHERE archived_at IS NULL
            AND submission_status IN ('submitted','review','rejected')`)).rows[0].n;
      for (const o of owners) {
        const ar = o.locale === 'ar';
        const lines = ar ? [
          'صباح الخير ' + o.name + '،', '', 'ملخص اليوم — ' + t.company_name + ':', '',
          '· ' + m.urgent + ' عقود تحتاج تواصلاً فوراً',
          '· ' + m.followups + ' مواعيد متابعة مستحقة',
          '· ' + unconfirmed + ' عقود لم يؤكدها المزوّد بعد'
        ] : [
          'Guten Morgen ' + o.name + ',', '', 'Ihre Übersicht für heute — ' + t.company_name + ':', '',
          '· ' + m.urgent + ' Verträge müssen sofort kontaktiert werden',
          '· ' + m.followups + ' Wiedervorlagen sind fällig',
          '· ' + unconfirmed + ' Verträge sind beim Anbieter noch nicht bestätigt'
        ];
        lines.push('', (process.env.APP_URL || '') + '/', '', 'Vertragsmanager');
        try {
          await M.send({ to: o.email,
            subject: ar ? 'اليوم: ' + m.urgent + ' عقود، ' + m.followups + ' متابعات'
                        : 'Heute: ' + m.urgent + ' Verträge, ' + m.followups + ' Wiedervorlagen',
            text: lines.join('\n') });
          info.digests = (info.digests || 0) + 1;
        } catch (_) { /* one bad address must not stop the run */ }
      }
    }
  });
  return info;
}

/** Berlin local hour — the product's users work in German time. */
function berlinHour(d) {
  return parseInt(new Intl.DateTimeFormat('de-DE', { hour: '2-digit', hour12: false, timeZone: 'Europe/Berlin' })
    .format(d || new Date()), 10);
}

/**
 * Runs the daily job for every tenant that has not had it today and whose
 * digest hour has passed. `force` runs it regardless of the hour.
 */
async function runDue(force) {
  const started = new Date();
  const hour = berlinHour(started);
  const tenants = (await raw(
    `SELECT t.id, t.company_name, t.digest_enabled, t.digest_hour, t.escalation_days,
            t.inbox_retention_months, t.log_retention_months,
            EXISTS (SELECT 1 FROM kpi_snapshots s WHERE s.tenant_id = t.id AND s.day = CURRENT_DATE) AS done_today
       FROM tenants t WHERE t.status <> 'cancelled'`)).rows;
  const todo = tenants.filter(t => !t.done_today && (force || hour >= (t.digest_hour || 7)));
  if (!todo.length) return null;
  const run = (await raw(`INSERT INTO job_runs (job) VALUES ('daily') RETURNING id`)).rows[0];
  const results = [];
  let ok = true;
  for (const t of todo) {
    const lock = await raw(`SELECT pg_try_advisory_lock(hashtext('daily:' || $1)) AS got`, [t.id]);
    if (!lock.rows[0].got) continue;
    try { results.push(await runForTenant(t)); }
    catch (e) { ok = false; results.push({ tenant: t.id, error: e.message }); console.error(JSON.stringify({ level: 'error', msg: 'daily job failed', tenant: t.id, err: e.message })); }
    finally { await raw(`SELECT pg_advisory_unlock(hashtext('daily:' || $1))`, [t.id]).catch(() => {}); }
  }
  await raw(`UPDATE job_runs SET finished_at = now(), ok = $2, info = $3 WHERE id = $1`,
    [run.id, ok, JSON.stringify({ tenants: results.length, results: results.map(r => ({ tenant: r.tenant, due: r.due, error: r.error })) })]);
  return { ok, results };
}

/** Last successful run — used by /healthz and the missed-run alert. */
async function lastRun() {
  const r = await raw(`SELECT max(finished_at) AS at FROM job_runs WHERE job = 'daily' AND ok`);
  return r.rows[0].at;
}

module.exports = { runDue, runForTenant, metrics, lastRun, berlinHour };
