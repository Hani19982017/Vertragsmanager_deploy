/** Customer tags. */
const router = require('express').Router();
const A = require('../auth');
const { ok, fail, asyncH, str, idParam } = require('../util');

router.use(A.requireAuth);
idParam(router);
const COLOURS = ['blue', 'green', 'amber', 'red', 'violet', 'teal', 'pink', 'gray'];

router.get('/', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const r = await A.scope(req, (c) => c.query(
    `SELECT t.*, (SELECT count(*)::int FROM customer_tags ct JOIN customers cu ON cu.id = ct.customer_id
                   WHERE ct.tag_id = t.id AND cu.is_active) AS customers
       FROM tags t ORDER BY lower(t.name)`));
  ok(res, r.rows);
}));

router.post('/', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const name = str(req.body.name, 40);
  if (!name) return fail(res, 400, 'name_required');
  const colour = COLOURS.includes(req.body.colour) ? req.body.colour : 'blue';
  const r = await A.tenantScope(req, (c) => c.query(
    `INSERT INTO tags (tenant_id, name, colour) VALUES (current_setting('app.tenant_id')::uuid, $1, $2)
     ON CONFLICT (tenant_id, name) DO UPDATE SET colour = EXCLUDED.colour RETURNING *`, [name, colour]));
  ok(res, r.rows[0]);
}));

router.patch('/:id', A.requirePerm('customers.edit'), asyncH(async (req, res) => {
  const r = await A.tenantScope(req, (c) => c.query(
    `UPDATE tags SET name = coalesce($2, name), colour = coalesce($3, colour) WHERE id = $1 RETURNING *`,
    [req.params.id, str(req.body.name, 40), COLOURS.includes(req.body.colour) ? req.body.colour : null]));
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}));

router.delete('/:id', A.requirePerm('customers.merge'), asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query('DELETE FROM tags WHERE id = $1', [req.params.id]));
  ok(res);
}));

module.exports = router;
