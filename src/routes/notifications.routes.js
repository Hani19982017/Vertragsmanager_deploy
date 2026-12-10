/** Notification centre — the bell. Each user reads only their own. */
const router = require('express').Router();
const A = require('../auth');
const { ok, asyncH, idParam } = require('../util');

router.use(A.requireAuth);
idParam(router);

router.get('/', asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => ({
    items: (await c.query(
      `SELECT id, type, payload, read_at, created_at FROM notifications
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60`, [req.user.id])).rows,
    unread: (await c.query(
      `SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [req.user.id])).rows[0].n
  }));
  ok(res, out);
}));

router.post('/read-all', asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query(
    'UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]));
  ok(res);
}));

router.post('/:id/read', asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query(
    'UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]));
  ok(res);
}));

module.exports = router;
