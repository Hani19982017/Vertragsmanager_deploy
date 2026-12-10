const router = require('express').Router();
const crypto = require('crypto');
const { pool, raw } = require('../db');
const A = require('../auth');
const M = require('../mailer');
const S = require('../storage');
const IMAP = require('../integrations/mail/imap');
const { authenticator } = require('otplib');
authenticator.options = { window: 1 };   // ±30 s clock drift
const { ok, fail, asyncH, EMAIL, str } = require('../util');

const ip = (req) => String(req.ip || '').replace(/^::ffff:/, '');

// POST /api/auth/signup — creates a tenant (15-day trial) and its owner
router.post('/signup', asyncH(async (req, res) => {
  const company = str(req.body.company, 160);
  const name = str(req.body.name, 120);
  const email = str(req.body.email, 160);
  const pw = String(req.body.password || '');
  if (!company || !name || !email) return fail(res, 400, 'missing_fields');
  if (!EMAIL.test(email)) return fail(res, 400, 'bad_email');
  if (pw.length < 8) return fail(res, 400, 'weak_password');

  const dup = await raw('SELECT auth_email_exists($1) AS x', [email]);
  if (dup.rows[0].x) return fail(res, 409, 'email_taken');

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const t = (await c.query(
      `INSERT INTO tenants (company_name, contact_email, status, trial_ends_at)
       VALUES ($1,$2,'trial', now() + interval '15 days') RETURNING *`, [company, email])).rows[0];
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [t.id]);
    const u = (await c.query(
      `INSERT INTO users (tenant_id, name, email, role, status, password_hash, locale)
       VALUES ($1,$2,$3,'owner','active',$4,$5) RETURNING *`,
      [t.id, name, email, await A.hash(pw), req.body.locale === 'ar' ? 'ar' : 'de'])).rows[0];
    await c.query(
      `INSERT INTO events (tenant_id, user_id, kind, payload) VALUES ($1,$2,'tenant.created','{}')`, [t.id, u.id]);
    await c.query('COMMIT');
    A.issue(res, u, t.session_hours);
    ok(res, { ok: true });
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}));

// POST /api/auth/login
router.post('/login', asyncH(async (req, res) => {
  const email = str(req.body.email, 160);
  const pw = String(req.body.password || '');
  if (!email || !pw) return fail(res, 400, 'missing_fields');

  const u = (await raw('SELECT * FROM auth_find_user($1)', [email])).rows[0];
  const logFail = () => u && raw('SELECT auth_log_login($1,$2,$3,$4)', [u.tenant_id, u.id, 'login_failed', ip(req)]).catch(() => {});
  if (!u || !u.password_hash) return fail(res, 401, 'bad_credentials');
  if (u.status !== 'active') return fail(res, 403, 'account_disabled');
  if (!(await A.verify(pw, u.password_hash))) { await logFail(); return fail(res, 401, 'bad_credentials'); }

  if (u.totp_enabled) {
    const code = String(req.body.code || '').replace(/\s+/g, '');
    if (!code) return fail(res, 401, 'totp_required');
    if (!authenticator.check(code, u.totp_secret || '')) { await logFail(); return fail(res, 401, 'bad_code'); }
  }

  const s = (await raw('SELECT * FROM auth_load_session_v2($1)', [u.id])).rows[0];
  await raw('SELECT auth_touch_login($1)', [u.id]);
  await raw('SELECT auth_log_login($1,$2,$3,$4)', [u.tenant_id, u.id, 'login', ip(req)]).catch(() => {});
  A.issue(res, s, s.session_hours);
  ok(res, { ok: true, needs2fa: !!s.require_2fa && !s.totp_enabled });
}));

router.post('/logout', (req, res) => { A.clear(res); ok(res); });

// POST /api/auth/logout-all — ends every session of this user ("sign out everywhere")
router.post('/logout-all', A.requireAuth, asyncH(async (req, res) => {
  await A.tenantScope(req, (c) => c.query(
    `UPDATE users SET session_version = session_version + 1
      WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [req.user.id]));
  A.invalidatePerms(req.user.id);
  A.clear(res);
  ok(res);
}));

// GET /api/auth/me — who am I, what may I do, what is the state of my office
router.get('/me', asyncH(async (req, res) => {
  if (!req.user) return fail(res, 401, req.authError || 'unauthorized');
  const u = req.user;
  const x = await A.tenantScope(req, async (c) => {
    const one = async (sql, p) => (await c.query(sql, p)).rows[0];
    const customers = (await one('SELECT count(*)::int n FROM customers WHERE is_active')).n;
    const seats = (await one(
      `SELECT count(*)::int n FROM users WHERE status <> 'disabled'
          AND tenant_id = current_setting('app.tenant_id')::uuid`)).n;
    const unread = (await one(
      'SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [u.id])).n;
    const t = await one(
      `SELECT services, digest_enabled, onboarding_done, require_2fa, amounts_enabled, letterhead,
              website, phone, contact_email, street, postal_code, city
         FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`);
    const me = await one('SELECT phone, signature, totp_enabled FROM users WHERE id = $1', [u.id]);
    return { customers, seats, unread, t, me };
  });
  const left = u.trial_ends_at
    ? Math.max(0, Math.ceil((new Date(u.trial_ends_at) - new Date()) / 86400000)) : null;
  ok(res, {
    id: u.id, name: u.name, email: u.email, role: u.role, locale: u.locale, density: u.density,
    phone: x.me.phone, signature: x.me.signature, totpEnabled: x.me.totp_enabled,
    company: u.company_name, tenantId: u.tenant_id, plan: u.plan, tenantStatus: u.tenant_status,
    billing: req.billing, readOnly: !!req.readOnly, billingEnforced: A.ENFORCE(),
    maxCustomers: u.max_customers, maxSeats: u.max_seats,
    restrictAgents: u.restrict_agents, scoped: !!req.scopeUser, defaultLeadDays: u.default_lead_days,
    trialDaysLeft: left, trialEndsAt: u.trial_ends_at, currentPeriodEnd: u.current_period_end,
    usage: { customers: x.customers, seats: x.seats },
    permissions: req.perms, needs2fa: !!req.needs2fa, require2fa: !!u.require_2fa,
    unreadNotifications: x.unread,
    services: x.t.services, onboardingDone: x.t.onboarding_done, amountsEnabled: x.t.amounts_enabled,
    features: {
      mail: M.enabled(), stripe: !!process.env.STRIPE_SECRET_KEY,
      oauthGoogle: IMAP.oauthAvailable('google'), oauthMicrosoft: IMAP.oauthAvailable('microsoft'),
      storage: S.backend, encrypted: S.encrypted, feedback: !!process.env.FEEDBACK_EMAIL
    }
  });
}));

// PATCH /api/auth/profile — own name, language, density, phone, signature
router.patch('/profile', A.requireAuth, asyncH(async (req, res) => {
  const b = req.body || {};
  const sets = [], p = [];
  const push = (col, v) => { p.push(v); sets.push(col + ' = $' + p.length); };
  if (b.name !== undefined && str(b.name, 120)) push('name', str(b.name, 120));
  if (b.locale !== undefined) push('locale', b.locale === 'ar' ? 'ar' : 'de');
  if (b.density !== undefined) push('density', b.density === 'compact' ? 'compact' : 'comfortable');
  if (b.phone !== undefined) push('phone', str(b.phone, 40));
  if (b.signature !== undefined) push('signature', str(b.signature, 2000));
  if (!sets.length) return fail(res, 400, 'nothing_to_update');
  p.push(req.user.id);
  await A.tenantScope(req, (c) => c.query(
    `UPDATE users SET ${sets.join(', ')} WHERE id = $${p.length} AND tenant_id = current_setting('app.tenant_id')::uuid`, p));
  ok(res);
}));

// POST /api/auth/password { current, password }
router.post('/password', A.requireAuth, asyncH(async (req, res) => {
  const cur = String(req.body.current || ''), pw = String(req.body.password || '');
  if (pw.length < 8) return fail(res, 400, 'weak_password');
  const u = (await raw('SELECT * FROM auth_find_user($1)', [req.user.email])).rows[0];
  if (!u || !(await A.verify(cur, u.password_hash))) return fail(res, 400, 'bad_credentials');
  const h = await A.hash(pw);
  await A.tenantScope(req, (c) => c.query(
    `UPDATE users SET password_hash = $1, session_version = session_version + 1
      WHERE id = $2 AND tenant_id = current_setting('app.tenant_id')::uuid`, [h, req.user.id]));
  const s = (await raw('SELECT * FROM auth_load_session_v2($1)', [req.user.id])).rows[0];
  A.issue(res, s, s.session_hours);      // this device stays signed in, all others are signed out
  ok(res);
}));

// ---------------- password reset ----------------

// POST /api/auth/forgot { email } — always answers ok, never leaks existence
router.post('/forgot', asyncH(async (req, res) => {
  const email = str(req.body.email, 160);
  if (!email) return fail(res, 400, 'missing_fields');
  const token = crypto.randomBytes(24).toString('hex');
  const u = (await raw('SELECT * FROM auth_start_reset($1,$2)', [email, token])).rows[0];
  if (u) {
    const url = (process.env.APP_URL || '') + '/reset/' + token;
    await M.send({
      to: u.email,
      subject: 'Passwort zurücksetzen',
      text: 'Hallo ' + u.name + ',\n\nsetzen Sie Ihr Passwort über diesen Link zurück:\n\n' + url +
            '\n\nDer Link ist eine Stunde gültig. Falls Sie das nicht angefordert haben, ignorieren Sie diese Nachricht.' +
            '\n\nVertragsmanager'
    }).catch(() => {});
    if (!M.enabled()) console.log('[reset link] %s -> %s', email, url);
  }
  ok(res, { ok: true });
}));

// POST /api/auth/reset { token, password }
router.post('/reset', asyncH(async (req, res) => {
  const token = str(req.body.token, 100), pw = String(req.body.password || '');
  if (!token || pw.length < 8) return fail(res, 400, 'bad_request');
  const r = await raw('SELECT * FROM auth_finish_reset($1,$2)', [token, await A.hash(pw)]);
  if (!r.rowCount) return fail(res, 400, 'invalid_or_expired');
  const s = (await raw('SELECT * FROM auth_load_session_v2($1)', [r.rows[0].id])).rows[0];
  // a reset link never bypasses two-factor authentication: sign in normally with the code
  if (s.totp_enabled) return ok(res, { login_required: true });
  A.issue(res, s, s.session_hours);
  ok(res, { needs2fa: !!s.require_2fa && !s.totp_enabled });
}));

// ---------------- two factor ----------------

router.post('/totp/setup', A.requireAuth, asyncH(async (req, res) => {
  // an active second factor is only replaced after it has been switched off with a valid code
  const cur = (await raw('SELECT * FROM auth_totp($1)', [req.user.id])).rows[0] || {};
  if (cur.totp_enabled) return fail(res, 409, 'already_enabled');
  const secret = authenticator.generateSecret();
  await A.tenantScope(req, (c) =>
    c.query(`UPDATE users SET totp_secret = $1, totp_enabled = false
              WHERE id = $2 AND tenant_id = current_setting('app.tenant_id')::uuid`, [secret, req.user.id]));
  const otpauth = authenticator.keyuri(req.user.email, 'Vertragsmanager', secret);
  const qr = await require('qrcode').toDataURL(otpauth, { margin: 1, width: 220, errorCorrectionLevel: 'M' }).catch(() => null);
  ok(res, { secret, otpauth, qr });
}));

router.post('/totp/enable', A.requireAuth, asyncH(async (req, res) => {
  const r = await raw('SELECT * FROM auth_totp($1)', [req.user.id]);
  const sec = r.rows[0] && r.rows[0].totp_secret;
  if (!sec) return fail(res, 400, 'not_set_up');
  if (!authenticator.check(String(req.body.code || '').replace(/\s+/g, ''), sec)) return fail(res, 400, 'bad_code');
  await A.tenantScope(req, (c) =>
    c.query(`UPDATE users SET totp_enabled = true
              WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [req.user.id]));
  ok(res);
}));

router.post('/totp/disable', A.requireAuth, asyncH(async (req, res) => {
  if (req.user.require_2fa) return fail(res, 403, 'two_factor_enforced');
  const r = await raw('SELECT * FROM auth_totp($1)', [req.user.id]);
  const row = r.rows[0] || {};
  if (row.totp_enabled && !authenticator.check(String(req.body.code || '').replace(/\s+/g, ''), row.totp_secret || ''))
    return fail(res, 400, 'bad_code');
  await A.tenantScope(req, (c) =>
    c.query(`UPDATE users SET totp_enabled = false, totp_secret = NULL
              WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [req.user.id]));
  ok(res);
}));

module.exports = router;
