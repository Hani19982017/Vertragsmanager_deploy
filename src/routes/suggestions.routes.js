/**
 * The suggestion queue. Extraction, e-mail import and API sync all produce
 * suggestions; a human confirms (principle 3). Confirming a provider
 * confirmation or rejection updates the matched contract's provider status —
 * still a human decision, one click.
 */
const router = require('express').Router();
const A = require('../auth');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, idParam } = require('../util');

router.use(A.requireAuth, A.requirePerm('customers.view.own'));
idParam(router);

router.get('/', asyncH(async (req, res) => {
  const status = ['open', 'confirmed', 'ignored'].includes(req.query.status) ? req.query.status : 'open';
  const rows = await A.scope(req, (c) => c.query(
    `SELECT s.*, cu.first_name, cu.last_name, k.service_type, k.provider_name AS contract_provider,
            k.contract_number, d.file_name, d.mime_type, m.subject AS mail_subject, m.from_email,
            coalesce(m.thread_key, m.id::text) AS thread
       FROM suggestions s
       LEFT JOIN customers cu ON cu.id = s.customer_id
       LEFT JOIN contracts k ON k.id = s.contract_id
       LEFT JOIN documents d ON d.id = s.document_id
       LEFT JOIN inbox_messages m ON m.id = s.inbox_message_id
      WHERE s.status = $1 ORDER BY s.created_at DESC LIMIT 200`, [status]));
  ok(res, rows.rows);
}));

// POST /api/suggestions/:id/decide { decision: confirm|ignore, rejection_reason? }
router.post('/:id/decide', A.requirePerm('contracts.change.status', 'documents.upload'), asyncH(async (req, res) => {
  const decision = req.body.decision === 'confirm' ? 'confirm' : req.body.decision === 'ignore' ? 'ignore' : null;
  if (!decision) return fail(res, 400, 'bad_decision');
  const out = await A.scope(req, async (c) => {
    const s = (await c.query('SELECT * FROM suggestions WHERE id = $1', [req.params.id])).rows[0];
    if (!s) return { err: 'not_found' };
    if (s.status !== 'open') return { err: 'already_decided' };
    let applied = null;
    if (decision === 'confirm' && s.contract_id && (s.kind === 'confirmation' || s.kind === 'rejection')) {
      const status = s.kind === 'confirmation' ? 'confirmed' : 'rejected';
      await c.query(`UPDATE contracts SET submission_status = $1,
                            rejection_reason = CASE WHEN $1 = 'rejected' THEN coalesce($2, rejection_reason) ELSE NULL END
                      WHERE id = $3`, [status, str(req.body.rejection_reason, 300), s.contract_id]);
      if (s.document_id) await c.query('UPDATE documents SET contract_id = coalesce(contract_id, $1) WHERE id = $2', [s.contract_id, s.document_id]);
      applied = status;
      if (status === 'rejected') await notify(c, 'contract.rejected', { contract_id: s.contract_id, customer_id: s.customer_id },
        { dedupe: 'rejected:' + s.contract_id });
    }
    await c.query(`UPDATE suggestions SET status = $1, decided_by = $2, decided_at = now() WHERE id = $3`,
      [decision === 'confirm' ? 'confirmed' : 'ignored', req.user.id, s.id]);
    if (s.inbox_message_id && decision === 'confirm') {
      await c.query(`UPDATE inbox_messages SET state = 'archived' WHERE id = $1`, [s.inbox_message_id]);
    }
    await logEvent(c, req, decision === 'confirm' ? 'suggestion.confirmed' : 'suggestion.ignored',
      { customer_id: s.customer_id, contract_id: s.contract_id, payload: { kind: s.kind, title: s.title, applied } });
    return { applied };
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 409, out.err);
  ok(res, out);
}));

module.exports = router;
