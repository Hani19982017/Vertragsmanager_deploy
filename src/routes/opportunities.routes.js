/**
 * Opportunities (specification 5.7) — six working lists, not reports.
 */
const router = require('express').Router();
const A = require('../auth');
const P = require('../permissions');
const { ok, asyncH, str } = require('../util');

router.use(A.requireAuth, A.requirePerm('customers.view.own'));

const OPEN = `x.status IN ('active','renewal_due','contacted') AND x.archived_at IS NULL`;
const mineCu = (req) => P.full(req.perms, 'customers.view.all') ? ''
  : ` AND cu.assigned_user_id = current_setting('app.user_id')::uuid `;
const contact = `cu.id AS customer_id, cu.first_name, cu.last_name, cu.phone, cu.whatsapp, cu.email, cu.marketing_consent`;

const Q = {
  // 1. price increase — every active customer of a provider gains a special right of termination
  price: (req, provider) => [`SELECT x.id, x.service_type, x.sector, x.provider_name, x.end_date, x.cancel_deadline,
            (x.cancel_deadline - CURRENT_DATE) AS days_remaining, ${contact}
       FROM contracts x JOIN customers cu ON cu.id = x.customer_id
      WHERE ${OPEN} AND cu.is_active AND lower(coalesce(x.provider_name,'')) = lower($1) ${mineCu(req)}
      ORDER BY cu.last_name, cu.first_name`, [provider]],
  // 2. submitted, not confirmed — red beyond 21 days
  unconfirmed: (req) => [`SELECT x.id, x.service_type, x.provider_name, x.submission_status, x.rejection_reason,
            x.submitted_at, (CURRENT_DATE - x.submitted_at) AS days_waiting, ${contact}
       FROM contracts x JOIN customers cu ON cu.id = x.customer_id
      WHERE ${OPEN} AND x.submission_status IN ('submitted','review','rejected') ${mineCu(req)}
      ORDER BY (x.submission_status = 'rejected') DESC, x.submitted_at NULLS LAST LIMIT 300`, []],
  // 3. withdrawal window running — counts down
  withdrawal: (req) => [`SELECT x.id, x.service_type, x.provider_name, x.signed_date,
            14 - (CURRENT_DATE - x.signed_date) AS days_left, ${contact}
       FROM contracts x JOIN customers cu ON cu.id = x.customer_id
      WHERE x.archived_at IS NULL AND x.signed_date IS NOT NULL
        AND (CURRENT_DATE - x.signed_date) BETWEEN 0 AND 13 ${mineCu(req)}
      ORDER BY x.signed_date LIMIT 300`, []],
  // 4. moves — energy contracts end at once; three new contracts become possible
  moves: (req) => [`SELECT ${contact}, cu.moved_at, cu.street, cu.postal_code, cu.city,
            ARRAY(SELECT s FROM unnest(ARRAY['electricity','gas','internet']) s
                   WHERE NOT EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}
                                       AND x.service_type::text = s AND x.created_at::date >= cu.moved_at)) AS open_needs
       FROM customers cu
      WHERE cu.is_active AND cu.moved_at IS NOT NULL AND cu.moved_at > CURRENT_DATE - 365 ${mineCu(req)}
      ORDER BY cu.moved_at DESC LIMIT 300`, []],
  // 5. cross-selling — holds one sector, misses another; ranked by contracts held with the office
  cross: (req) => [`SELECT ${contact},
            count(x.id)::int AS contracts,
            array_agg(DISTINCT x.sector::text) FILTER (WHERE x.sector IS NOT NULL) AS held,
            ARRAY(SELECT s FROM unnest(ARRAY['energy','telecom','insurance']) s
                   WHERE NOT EXISTS (SELECT 1 FROM contracts y WHERE y.customer_id = cu.id
                     AND y.status IN ('active','renewal_due','contacted') AND y.archived_at IS NULL AND y.sector::text = s)) AS missing
       FROM customers cu JOIN contracts x ON x.customer_id = cu.id AND ${OPEN}
      WHERE cu.is_active ${mineCu(req)}
      GROUP BY cu.id
     HAVING count(DISTINCT x.sector) BETWEEN 1 AND 2
      ORDER BY count(x.id) DESC, cu.last_name LIMIT 300`, []],
  // 6. dormant — no contact in 12 months, contract still running
  dormant: (req) => [`SELECT ${contact}, cu.last_contact_at, cu.dormant_since,
            (SELECT count(*)::int FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}) AS contracts,
            (SELECT min(x.cancel_deadline) FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}) AS next_deadline
       FROM customers cu
      WHERE cu.is_active
        AND (cu.dormant_since IS NOT NULL OR coalesce(cu.last_contact_at, cu.created_at) < now() - interval '12 months')
        AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}) ${mineCu(req)}
      ORDER BY coalesce(cu.last_contact_at, cu.created_at) LIMIT 300`, []]
};

// GET /api/opportunities/summary — counts for the six blocks
router.get('/summary', asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const r = {};
    for (const k of ['unconfirmed', 'withdrawal', 'moves', 'cross', 'dormant']) {
      const [sql, p] = Q[k](req);
      r[k] = (await c.query(`SELECT count(*)::int n FROM (${sql}) z`, p)).rows[0].n;
    }
    r.providers = (await c.query(
      `SELECT x.provider_name AS name, count(DISTINCT x.customer_id)::int AS n
         FROM contracts x JOIN customers cu ON cu.id = x.customer_id
        WHERE ${OPEN} AND cu.is_active AND x.provider_name IS NOT NULL
          AND btrim(x.provider_name) NOT IN ('', '—', '-') ${mineCu(req)}
        GROUP BY x.provider_name ORDER BY n DESC, x.provider_name`)).rows;
    return r;
  });
  ok(res, out);
}));

router.get('/:block', asyncH(async (req, res, next) => {
  const b = req.params.block;
  if (!Q[b]) return next();
  const provider = str(req.query.provider, 120) || '';
  const [sql, p] = b === 'price' ? Q.price(req, provider) : Q[b](req);
  const rows = await A.scope(req, (c) => c.query(sql, p));
  ok(res, rows.rows);
}));

module.exports = router;
