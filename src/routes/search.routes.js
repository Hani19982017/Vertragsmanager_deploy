/**
 * Global search — one field searching customers, contracts, documents
 * (including extracted text) and inbox messages. Used by the search bar and
 * the command palette. Follows the user's data scope.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { ok, asyncH, str } = require('../util');

router.use(A.requireAuth, A.requirePerm('customers.view.own'));

router.get('/', asyncH(async (req, res) => {
  const q = str(req.query.q, 80);
  if (!q || q.length < 2) return ok(res, { customers: [], contracts: [], documents: [], messages: [] });
  const like = '%' + q.toLowerCase() + '%';
  const digits = q.replace(/[^0-9]/g, '');
  const out = await A.scope(req, async (c) => {
    const customers = (await c.query(
      `SELECT cu.id, cu.first_name, cu.last_name, cu.city, cu.phone, cu.email, cu.is_active
         FROM customers cu
        WHERE (lower(cu.first_name || ' ' || cu.last_name) LIKE $1 OR lower(cu.last_name || ' ' || cu.first_name) LIKE $1
               OR lower(coalesce(cu.email,'')) LIKE $1 OR lower(coalesce(cu.city,'') || ' ' || coalesce(cu.street,'')) LIKE $1
               OR ($2 <> '' AND length($2) >= 4 AND regexp_replace(coalesce(cu.phone,'') || coalesce(cu.whatsapp,''), '[^0-9]', '', 'g') LIKE '%' || $2 || '%'))
        ORDER BY cu.is_active DESC, lower(cu.last_name) LIMIT 8`, [like, digits])).rows;
    const contracts = (await c.query(
      `SELECT k.id, k.customer_id, k.service_type, k.provider_name, k.contract_number, k.policy_number, k.cancel_deadline,
              cu.first_name, cu.last_name
         FROM contracts k JOIN customers cu ON cu.id = k.customer_id
        WHERE k.archived_at IS NULL AND (lower(coalesce(k.contract_number,'')) LIKE $1 OR lower(coalesce(k.policy_number,'')) LIKE $1
              OR lower(coalesce(k.meter_number,'')) LIKE $1 OR lower(coalesce(k.provider_name,'')) LIKE $1)
        ORDER BY k.cancel_deadline LIMIT 8`, [like])).rows;
    const documents = (await c.query(
      `SELECT d.id, d.file_name, d.customer_id, d.created_at, cu.first_name, cu.last_name,
              ts_headline('german', left(coalesce(d.extracted_text,''), 20000), plainto_tsquery('german', $2),
                          'MaxWords=14, MinWords=5, StartSel=«, StopSel=»') AS hit
         FROM documents d LEFT JOIN customers cu ON cu.id = d.customer_id
        WHERE d.archived_at IS NULL AND (lower(d.file_name) LIKE $1
              OR to_tsvector('german', coalesce(d.extracted_text,'')) @@ plainto_tsquery('german', $2))
        ORDER BY d.created_at DESC LIMIT 6`, [like, q])).rows;
    const messages = P.has(req.perms, 'inbox.access') ? (await c.query(
      `SELECT m.id, coalesce(m.thread_key, m.id::text) AS thread, m.subject, m.from_name, m.from_email, m.received_at
         FROM inbox_messages m
        WHERE m.state <> 'ignored' AND (lower(coalesce(m.subject,'')) LIKE $1 OR lower(coalesce(m.from_email,'')) LIKE $1
              OR lower(coalesce(m.from_name,'')) LIKE $1 OR lower(coalesce(m.snippet,'')) LIKE $1)
        ORDER BY m.received_at DESC LIMIT 6`, [like])).rows : [];
    return { customers, contracts, documents, messages };
  });
  ok(res, out);
}));

module.exports = router;
