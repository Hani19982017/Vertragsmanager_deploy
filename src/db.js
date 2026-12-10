const { Pool, types } = require('pg');

// DATE columns stay plain 'YYYY-MM-DD' strings — no timezone shifts, ever.
types.setTypeParser(1082, (v) => v);
// bigint counts (sums of bytes) as numbers
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

const url = process.env.DATABASE_URL || '';
const pool = new Pool({
  connectionString: url,
  ssl: /localhost|127\.0\.0\.1/.test(url) || process.env.PGSSL === 'off'
    ? false : { rejectUnauthorized: false },
  max: parseInt(process.env.PG_POOL_MAX || '10', 10),
  idleTimeoutMillis: 30000
});

pool.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', err: e.message })));

/**
 * Runs fn inside a transaction with the tenant, the acting user and —
 * for restricted agents — the data scope set as PostgreSQL settings.
 * Row level security policies read these. Every query touching tenant
 * data MUST go through here.
 *
 *   withTenant(tenantId, userId, fn)
 *   withTenant(tenantId, userId, fn, { scopeUser })
 */
async function withTenant(tenantId, userId, fn, opts) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(
      `SELECT set_config('app.tenant_id', $1, true),
              set_config('app.user_id', $2, true),
              set_config('app.scope_user', $3, true)`,
      [tenantId || '', userId || '', (opts && opts.scopeUser) || '']);
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// For statements that legitimately sit outside tenant scope (signup, login lookup)
async function raw(sql, params) {
  return pool.query(sql, params);
}

module.exports = { pool, withTenant, raw };
