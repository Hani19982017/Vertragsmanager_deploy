/**
 * Data protection (specification 5.11 Datenschutz, 9 Compliance).
 * The deletion request workflow is the one place where customer data is
 * really erased — a legal obligation (Art. 17 GDPR), owner-only, with typed
 * confirmation and an audit entry that survives the deletion.
 */
const router = require('express').Router();
const A = require('../auth');
const S = require('../storage');
const { logEvent } = require('../events');
const { ok, fail, asyncH, uuid } = require('../util');

router.use(A.requireAuth, A.requirePerm('settings.tenant'));

// POST /api/privacy/delete-customer { customer_id, confirm_name, reason }
router.post('/delete-customer', asyncH(async (req, res) => {
  const id = uuid(req.body.customer_id);
  if (!id) return fail(res, 400, 'bad_request');
  const out = await A.scope(req, async (c) => {
    const cu = (await c.query('SELECT * FROM customers WHERE id = $1', [id])).rows[0];
    if (!cu) return { err: 'not_found' };
    const name = (cu.first_name + ' ' + cu.last_name).trim();
    if (String(req.body.confirm_name || '').trim().toLowerCase() !== name.toLowerCase()) return { err: 'confirmation_mismatch' };
    const docWhere = 'customer_id = $1 OR contract_id IN (SELECT id FROM contracts WHERE customer_id = $1)';
    const keys = (await c.query('SELECT storage_key FROM documents WHERE ' + docWhere, [id])).rows.map(r => r.storage_key);
    await c.query(
      `INSERT INTO audit_log (tenant_id, user_id, table_name, record_id, field_name, old_value, new_value)
       VALUES (current_setting('app.tenant_id')::uuid, $1, 'customers', $2, 'gdpr_deleted', $3, $4)`,
      [req.user.id, id, 'Löschung auf Antrag', String(req.body.reason || '').slice(0, 300) || null]);
    await c.query('DELETE FROM documents WHERE ' + docWhere, [id]);
    await c.query('DELETE FROM inbox_messages WHERE customer_id = $1', [id]);
    await c.query('DELETE FROM events WHERE customer_id = $1', [id]);
    await c.query('DELETE FROM customers WHERE id = $1', [id]);   // cascades to contracts, activities, tasks, consent, tags
    await logEvent(c, req, 'privacy.customer_deleted', { payload: { record: id } });
    return { keys };
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 400, out.err);
  for (const k of out.keys) await S.del(k).catch(() => {});
  ok(res, { deleted: true, files: out.keys.length });
}));

// GET /api/privacy/log — deletions on request (the audit entries survive)
router.get('/log', asyncH(async (req, res) => {
  const r = await A.tenantScope(req, (c) => c.query(
    `SELECT l.record_id, l.created_at, l.new_value AS reason, u.name AS user_name
       FROM audit_log l LEFT JOIN users u ON u.id = l.user_id AND u.tenant_id = l.tenant_id
      WHERE l.field_name = 'gdpr_deleted' ORDER BY l.created_at DESC LIMIT 100`));
  ok(res, r.rows);
}));

module.exports = router;
