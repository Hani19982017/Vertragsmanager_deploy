/**
 * Assistant — finished German letters and messages from the stored data.
 * The office's own templates (Einstellungen → Vorlagen) come first; the
 * built-in templates are the fallback. Every generated letter lands in the
 * customer's timeline.
 */
const router = require('express').Router();
const A = require('../auth');
const L = require('../letters');
const { logEvent } = require('../events');
const { ok, fail, asyncH, uuid } = require('../util');

router.use(A.requireAuth, A.requirePerm('customers.view.own'));

router.get('/kinds', asyncH(async (req, res) => {
  const t = await A.tenantScope(req, (c) => c.query(
    `SELECT id, kind, name, channel, language FROM templates WHERE is_active ORDER BY name`));
  ok(res, { builtin: L.KINDS, templates: t.rows });
}));

router.post('/generate', asyncH(async (req, res) => {
  const b = req.body || {};
  const templateId = uuid(b.template_id);
  const kind = L.KINDS.includes(b.kind) ? b.kind : (templateId ? null : L.match(b.query));
  if (!kind && !templateId) return fail(res, 400, 'no_template');
  if (!uuid(b.customer_id)) return fail(res, 400, 'customer_required');
  const out = await A.scope(req, async (c) => {
    const cu = (await c.query('SELECT * FROM customers WHERE id = $1', [b.customer_id])).rows[0];
    if (!cu) return null;
    const con = uuid(b.contract_id)
      ? (await c.query('SELECT * FROM contracts WHERE id = $1 AND customer_id = $2', [b.contract_id, cu.id])).rows[0]
      : (await c.query(`SELECT * FROM contracts WHERE customer_id = $1 AND archived_at IS NULL
                          ORDER BY (status IN ('active','renewal_due','contacted')) DESC, cancel_deadline LIMIT 1`, [cu.id])).rows[0];
    const missing = (await c.query('SELECT service FROM v_cross_sell WHERE customer_id = $1', [cu.id])).rows.map(r => r.service);
    let result;
    const custom = templateId
      ? (await c.query('SELECT * FROM templates WHERE id = $1', [templateId])).rows[0]
      : (await c.query(`SELECT * FROM templates WHERE kind = $1 AND is_active ORDER BY language = $2 DESC, updated_at DESC LIMIT 1`,
          [kind, req.user.locale === 'ar' ? 'ar' : 'de'])).rows[0];
    if (custom) {
      const t = (await c.query(`SELECT * FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
      const ctx = L.context(cu, con || null, t, req.user, { missing });
      result = { channel: custom.channel, subject: L.render(custom.subject || custom.name, ctx), body: L.render(custom.body, ctx),
                 template: custom.name };
    } else {
      result = L.build(kind, cu, con || null, { missing });
    }
    await logEvent(c, req, 'letter.generated', { customer_id: cu.id, contract_id: con ? con.id : null,
      payload: { kind: kind || 'custom', template: custom ? custom.name : null, subject: result.subject } });
    return Object.assign({ kind: kind || custom.kind }, result);
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

module.exports = router;
