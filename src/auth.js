const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { raw, withTenant } = require('./db');
const P = require('./permissions');

const COOKIE = 'vm_session';

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error('JWT_SECRET missing or too short');
  return s;
}

/** Issues the session cookie. Lifetime follows the tenant's security setting. */
function issue(res, user, hours) {
  const h = Math.min(Math.max(parseInt(hours, 10) || 168, 1), 24 * 30);
  const token = jwt.sign(
    { uid: user.id, tid: user.tenant_id, sv: user.session_version || 0 },
    secret(), { expiresIn: h * 3600 });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: h * 3600 * 1000,
    path: '/'
  });
}

function clear(res) { res.clearCookie(COOKIE, { path: '/' }); }

// ---- small in-process cache for permission overrides (15 s) ----
const permCache = new Map();
function invalidatePerms(userId) { if (userId) permCache.delete(userId); else permCache.clear(); }
async function loadOverrides(u) {
  const hit = permCache.get(u.id);
  if (hit && hit.exp > Date.now() && hit.sv === u.session_version) return hit.rows;
  const rows = await withTenant(u.tenant_id, u.id, (c) =>
    c.query('SELECT permission, granted FROM user_permissions WHERE user_id = $1', [u.id]))
    .then(r => r.rows).catch(() => []);
  permCache.set(u.id, { rows, sv: u.session_version, exp: Date.now() + 15000 });
  return rows;
}

const ENFORCE = () => process.env.BILLING_ENFORCE === '1' ||
  (process.env.BILLING_ENFORCE !== '0' && !!process.env.STRIPE_SECRET_KEY);

function billingState(u) {
  if (u.tenant_status === 'trial') {
    return u.trial_ends_at && new Date(u.trial_ends_at) < new Date() ? 'trial_expired' : 'trial';
  }
  return u.tenant_status || 'active';
}

function ipAllowed(list, ip) {
  if (!list || !list.length) return true;
  const clean = String(ip || '').replace(/^::ffff:/, '');
  return list.some(x => {
    const v = String(x).trim();
    if (!v) return false;
    if (v.endsWith('*')) return clean.startsWith(v.slice(0, -1));
    return v === clean;
  });
}

/** Attaches req.user (and req.perms, req.scopeUser) when a valid session is present. */
async function attach(req, _res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return next();
  try {
    const p = jwt.verify(token, secret());
    const r = await raw('SELECT * FROM auth_load_session_v2($1)', [p.uid]);
    const u = r.rows[0];
    if (!u || u.status !== 'active') return next();
    if ((p.sv || 0) !== (u.session_version || 0)) return next();       // signed out everywhere
    if (!ipAllowed(u.ip_allowlist, req.ip)) { req.authError = 'ip_not_allowed'; return next(); }
    req.user = u;
    req.perms = P.effective(u.role, await loadOverrides(u));
    // Restricted agents: the database limits them to their own customers
    req.scopeUser = (u.restrict_agents && !P.full(req.perms, 'customers.view.all')) ? u.id : null;
    req.billing = billingState(u);
    req.readOnly = ENFORCE() && ['trial_expired', 'past_due', 'suspended', 'cancelled'].includes(req.billing);
    req.needs2fa = !!u.require_2fa && !u.totp_enabled;
  } catch (_) { /* invalid or expired token */ }
  next();
}

const TWOFA_FREE = [/^\/api\/auth\//];
const READONLY_FREE = [/^\/api\/auth\//, /^\/api\/billing\//, /^\/api\/notifications/];

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: req.authError || 'unauthorized' });
  const url = req.originalUrl.split('?')[0];
  if (req.needs2fa && !TWOFA_FREE.some(rx => rx.test(url)))
    return res.status(403).json({ error: 'two_factor_required' });
  if (req.readOnly && req.method !== 'GET' && !READONLY_FREE.some(rx => rx.test(url)))
    return res.status(402).json({ error: 'subscription_required' });
  next();
}

/** Server-side permission check. 'own'/'assigned' grants pass; the data scope does the rest. */
function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'unauthorized' });
    if (!perms.some(p => P.has(req.perms, p)))
      return res.status(403).json({ error: 'forbidden', permission: perms[0] });
    next();
  };
}

function requireOwner(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  if (req.user.role !== 'owner') return res.status(403).json({ error: 'owner_only' });
  next();
}

/** Run queries in the caller's tenant scope (and agent scope when restricted). */
function scope(req, fn) {
  return withTenant(req.user.tenant_id, req.user.id, fn, { scopeUser: req.scopeUser });
}

/** Unrestricted tenant scope — for server-side bookkeeping that must see the whole tenant. */
function tenantScope(req, fn) {
  return withTenant(req.user.tenant_id, req.user.id, fn);
}

/** True when the user may act on a record only if it is assigned to them. */
function ownOnly(req, perm) { return req.perms && req.perms[perm] === 'own'; }

const hash = (pw) => bcrypt.hash(pw, 12);
const verify = (pw, h) => bcrypt.compare(pw, h);

module.exports = {
  issue, clear, attach, requireAuth, requirePerm, requireOwner, scope, tenantScope,
  ownOnly, hash, verify, invalidatePerms, billingState, ENFORCE, COOKIE
};
