/** Tasks — follow-ups that are not tied to a contract date. */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, date, uuid, idParam } = require('../util');

router.use(A.requireAuth, A.requirePerm('customers.view.own'));
idParam(router);

router.get('/', asyncH(async (req, res) => {
  const mineOnly = req.query.scope !== 'all' || !P.full(req.perms, 'customers.view.all');
  const done = req.query.status === 'done';
  const rows = await A.scope(req, (c) => c.query(
    `SELECT t.*, u.name AS user_name, cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email
       FROM tasks t
       LEFT JOIN users u ON u.id = t.user_id AND u.tenant_id = t.tenant_id
       LEFT JOIN customers cu ON cu.id = t.customer_id
      WHERE ${done ? 't.done_at IS NOT NULL' : 't.done_at IS NULL'}
        ${mineOnly ? " AND (t.user_id = current_setting('app.user_id')::uuid OR t.created_by = current_setting('app.user_id')::uuid)" : ''}
      ORDER BY ${done ? 't.done_at DESC' : 't.due_date NULLS LAST, t.created_at'} LIMIT 300`));
  ok(res, rows.rows);
}));

router.post('/', asyncH(async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 200);
  if (!title) return fail(res, 400, 'title_required');
  let assignee = uuid(b.user_id) || req.user.id;
  if (assignee !== req.user.id && !(P.full(req.perms, 'customers.edit') || P.has(req.perms, 'team.manage'))) assignee = req.user.id;
  const row = await A.scope(req, async (c) => {
    const r = (await c.query(
      `INSERT INTO tasks (tenant_id, user_id, customer_id, contract_id, title, note, due_date, created_by)
       VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [assignee, uuid(b.customer_id), uuid(b.contract_id), title, str(b.note, 2000), date(b.due_date), req.user.id])).rows[0];
    await logEvent(c, req, 'task.created', { customer_id: r.customer_id, contract_id: r.contract_id, payload: { title, due: r.due_date } });
    if (assignee !== req.user.id) await notify(c, 'task.assigned', { task_id: r.id, title, by: req.user.name, due: r.due_date },
      { userId: assignee });
    return r;
  });
  ok(res, row);
}));

router.patch('/:id', asyncH(async (req, res) => {
  const b = req.body || {};
  const r = await A.scope(req, (c) => c.query(
    `UPDATE tasks SET title = coalesce($2, title), note = CASE WHEN $3::boolean THEN $4 ELSE note END,
            due_date = CASE WHEN $5::boolean THEN $6::date ELSE due_date END WHERE id = $1 RETURNING *`,
    [req.params.id, str(b.title, 200), b.note !== undefined, str(b.note, 2000), b.due_date !== undefined, date(b.due_date)]));
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}));

async function setDone(req, res, done) {
  const r = await A.scope(req, async (c) => {
    const x = await c.query(
      `UPDATE tasks SET done_at = CASE WHEN $2 THEN now() ELSE NULL END, done_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
        WHERE id = $1 RETURNING *`, [req.params.id, done, req.user.id]);
    if (x.rowCount && done) await logEvent(c, req, 'task.done', { customer_id: x.rows[0].customer_id, payload: { title: x.rows[0].title } });
    return x;
  });
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}
router.post('/:id/done', asyncH((req, res) => setDone(req, res, true)));
router.post('/:id/reopen', asyncH((req, res) => setDone(req, res, false)));

module.exports = router;
