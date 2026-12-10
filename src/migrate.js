require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');
const P = require('./permissions');

/**
 * Database migrations.
 *  1. A fresh database gets db/schema.sql (the v1 baseline).
 *  2. Every file in db/migrations runs once, in order, each in its own
 *     transaction, recorded in schema_migrations.
 *  3. The system roles are synchronised from src/permissions.js.
 * An advisory lock keeps two instances from migrating at the same time.
 * Every migration is additive, so the previous release still runs
 * against the migrated schema (rollback stays possible).
 */
const LOCK = 727_310_113;

async function run() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock($1)', [LOCK]);

    const base = await c.query("SELECT to_regclass('public.tenants') IS NOT NULL AS ok");
    if (!base.rows[0].ok) {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
      await c.query(sql);
      console.log('migrate: baseline schema created');
    }

    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map(r => r.name));

    const dir = path.join(__dirname, '..', 'db', 'migrations');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort() : [];
    let applied = 0;
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      const t0 = Date.now();
      try {
        await c.query('BEGIN');
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw new Error(f + ': ' + e.message);
      }
      applied++;
      console.log('migrate: applied %s (%d ms)', f, Date.now() - t0);
    }

    // System roles mirror the code (the code is the source of truth)
    if ((await c.query("SELECT to_regclass('public.roles') IS NOT NULL AS ok")).rows[0].ok) {
      for (const role of P.ROLES) {
        await c.query(
          `INSERT INTO roles (tenant_id, name, is_system, permissions)
           VALUES (NULL, $1, true, $2)
           ON CONFLICT (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), name)
           DO UPDATE SET permissions = EXCLUDED.permissions, is_system = true`,
          [role, JSON.stringify(P.preset(role))]);
      }
    }
    console.log(applied ? 'migrate: done' : 'migrate: schema up to date');
  } finally {
    await c.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    c.release();
  }
}

if (require.main === module) {
  run().then(() => pool.end()).then(() => process.exit(0)).catch((e) => {
    console.error('migrate failed:', e.message);
    pool.end().finally(() => process.exit(1));
  });
}

module.exports = { run };
