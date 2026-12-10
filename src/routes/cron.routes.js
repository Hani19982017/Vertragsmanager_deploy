/**
 * Protected by a shared secret. The in-process scheduler runs the daily job
 * on its own; this endpoint lets an external cron (or an operator) trigger it.
 */
const router = require('express').Router();
const crypto = require('crypto');
const daily = require('../jobs/daily');
const worker = require('../jobs/worker');
const { ok, asyncH } = require('../util');

function guard(req, res, next) {
  const s = process.env.CRON_SECRET;
  const given = String(req.get('x-cron-secret') || '');
  if (!s || given.length !== s.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s)))
    return res.status(403).json({ error: 'forbidden' });
  next();
}

router.post('/daily', guard, asyncH(async (_req, res) => {
  const r = await daily.runDue(true);
  ok(res, r || { ok: true, results: [], note: 'already_ran_today' });
}));

router.post('/queue', guard, asyncH(async (_req, res) => {
  ok(res, { processed: await worker.tick(20) });
}));

module.exports = router;
