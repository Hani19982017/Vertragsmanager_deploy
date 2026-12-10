/**
 * Team activity (events) and in-app notifications.
 * Both are written inside the caller's tenant transaction.
 */

/** Records one team action for the activity feed and the customer timeline. */
async function logEvent(c, req, kind, o) {
  const x = o || {};
  await c.query(
    `INSERT INTO events (tenant_id, user_id, customer_id, contract_id, kind, payload)
     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
    [req && req.user ? req.user.id : (x.user_id || null), x.customer_id || null,
     x.contract_id || null, kind, JSON.stringify(x.payload || {})]);
}

/**
 * Notifies the users of the current tenant that hold one of the given roles
 * (or one explicit user). A dedupe key keeps repeated jobs from spamming.
 */
async function notify(c, type, payload, opts) {
  const o = opts || {};
  const roles = o.roles || ['owner', 'manager'];
  const users = o.userId
    ? [{ id: o.userId }]
    : (await c.query(
        `SELECT id FROM users
          WHERE tenant_id = current_setting('app.tenant_id')::uuid
            AND status = 'active' AND role::text = ANY($1)`, [roles])).rows;
  let n = 0;
  for (const u of users) {
    const r = await c.query(
      `INSERT INTO notifications (tenant_id, user_id, type, payload, dedupe_key)
       VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)
       ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [u.id, type, JSON.stringify(payload || {}), o.dedupe || null]);
    n += r.rowCount;
  }
  return n;
}

module.exports = { logEvent, notify };
