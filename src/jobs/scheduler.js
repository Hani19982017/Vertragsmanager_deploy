/**
 * In-process scheduler. The web service runs continuously, so the daily job
 * and the work queue live here — no separate paid cron service is needed.
 * Advisory locks make it safe when more than one instance runs.
 * Disable with SCHEDULER=off (e.g. in tests).
 */
const daily = require('./daily');
const worker = require('./worker');
const { raw } = require('../db');

const log = (o) => console.log(JSON.stringify(Object.assign({ level: 'info', at: new Date().toISOString() }, o)));
let timers = [];

async function dailyTick() {
  try {
    const before = await daily.lastRun().catch(() => null);
    const r = await daily.runDue(false);
    if (r) {
      log({ msg: 'daily job ran', tenants: r.results.length, ok: r.ok });
      // a gap of more than 26 hours means a run was missed — tell the owners
      if (before && Date.now() - new Date(before).getTime() > 26 * 3600 * 1000) {
        const { withTenant } = require('../db');
        const { notify } = require('../events');
        for (const t of r.results) {
          await withTenant(t.tenant, null, (c) => notify(c, 'job.missed', { since: before },
            { roles: ['owner'], dedupe: 'jobmissed:' + new Date().toISOString().slice(0, 10) })).catch(() => {});
        }
      }
    }
  } catch (e) { log({ level: 'error', msg: 'daily tick failed', err: e.message }); }
}

async function queueTick() {
  try { await worker.tick(5); }
  catch (e) { log({ level: 'error', msg: 'queue tick failed', err: e.message }); }
}

function start() {
  if (process.env.SCHEDULER === 'off') return;
  timers.push(setTimeout(dailyTick, 20 * 1000));
  timers.push(setInterval(dailyTick, 5 * 60 * 1000));
  timers.push(setInterval(queueTick, 15 * 1000));
  timers.forEach(t => t.unref && t.unref());
  log({ msg: 'scheduler started' });
}

function stop() { timers.forEach(t => { clearTimeout(t); clearInterval(t); }); timers = []; }

async function health() {
  const at = await daily.lastRun().catch(() => null);
  const q = await raw(`SELECT count(*)::int n FROM job_queue WHERE done_at IS NULL AND attempts > 0`).catch(() => ({ rows: [{ n: null }] }));
  return { dailyLastRun: at, dailyStale: !at || Date.now() - new Date(at).getTime() > 26 * 3600 * 1000, queueRetrying: q.rows[0].n };
}

module.exports = { start, stop, health, dailyTick, queueTick };
