/**
 * Team (specification 5.10): roles, per-user permission overrides,
 * invitations (the invitee sets their own password), handover,
 * deactivation (sessions end immediately), access log.
 */
const router = require('express').Router();
const crypto = require('crypto');
const A = require('../auth');
const P = require('../permissions');
const M = require('../mailer');
const { raw } = require('../db');
const { logEvent } = require('../events');
const { ok, fail, asyncH, str, uuid, idParam, EMAIL } = require('../util');

// POST /api/team/accept — an invited user sets their password (no session yet)
router.post('/accept', asyncH(async (req, res) => {
  const token = str(req.body.token, 100), pw = String(req.body.password || '');
  if (!token || pw.length < 8) return fail(res, 400, 'bad_request');
  const r = await raw('SELECT * FROM auth_accept_invite($1,$2)', [token, await A.hash(pw)]);
  if (!r.rowCount) return fail(res, 400, 'invalid_or_expired');
  const s = (await raw('SELECT * FROM auth_load_session_v2($1)', [r.rows[0].id])).rows[0];
  A.issue(res, s, s.session_hours);
  ok(res, { needs2fa: !!s.require_2fa });
}));

router.use(A.requireAuth);
idParam(router);
const manage = A.requirePerm('team.manage');
const ASSIGNABLE = { owner: ['manager', 'agent', 'backoffice', 'viewer'], manager: ['agent', 'backoffice', 'viewer'] };

// GET /api/team — everyone sees names (for assignment); managers see the details
router.get('/', asyncH(async (req, res) => {
  const full = P.has(req.perms, 'team.manage');
  const rows = await A.tenantScope(req, (c) => c.query(
    `SELECT u.id, u.name, u.role, u.status
            ${full ? `, u.email, u.last_login_at, u.totp_enabled, u.created_at, u.invite_expires, u.deactivated_at,
              (SELECT count(*)::int FROM customers cu WHERE cu.assigned_user_id = u.id AND cu.is_active) AS customers,
              (SELECT coalesce(json_agg(json_build_object('permission', p.permission, 'granted', p.granted)), '[]'::json)
                 FROM user_permissions p WHERE p.user_id = u.id) AS overrides,
              (SELECT count(*)::int FROM access_log a WHERE a.user_id = u.id AND a.action = 'record_view'
                  AND a.created_at > now() - interval '1 hour') AS views_hour` : ''}
       FROM users u
      WHERE u.tenant_id = current_setting('app.tenant_id')::uuid ${full ? '' : "AND u.status = 'active'"}
      ORDER BY u.status = 'disabled', array_position(ARRAY['owner','manager','backoffice','agent','viewer'], u.role::text), u.name`));
  ok(res, rows.rows);
}));

// GET /api/team/matrix — the permission matrix, for the interface
router.get('/matrix', manage, (_req, res) => ok(res, {
  permissions: P.PERMISSIONS, roles: P.ROLES,
  presets: Object.fromEntries(P.ROLES.map(r => [r, P.preset(r)])), ownerOnly: [...P.OWNER_ONLY]
}));

async function seatCount(c) {
  return (await c.query(`SELECT count(*)::int n FROM users WHERE status <> 'disabled'
                           AND tenant_id = current_setting('app.tenant_id')::uuid`)).rows[0].n;
}

function inviteMail(req, email, name, url) {
  return M.send({
    to: email, subject: 'Einladung — ' + req.user.company_name,
    text: 'Hallo ' + name + ',\n\n' + req.user.name + ' hat Sie zu ' + req.user.company_name +
      ' im Vertragsmanager eingeladen.\n\nLegen Sie hier Ihr Passwort fest:\n' + url +
      '\n\nDer Link ist sieben Tage gültig.\n\nVertragsmanager'
  }).catch(() => false);
}

// POST /api/team/invite { name, email, role }
router.post('/invite', manage, asyncH(async (req, res) => {
  const email = str(req.body.email, 160), name = str(req.body.name, 120) || 'Mitarbeiter';
  const role = (ASSIGNABLE[req.user.role] || []).includes(req.body.role) ? req.body.role : 'agent';
  if (!email || !EMAIL.test(email)) return fail(res, 400, 'bad_email');
  const exists = await raw('SELECT auth_email_exists($1) AS x', [email]);
  if (exists.rows[0].x) return fail(res, 409, 'email_taken');
  const out = await A.tenantScope(req, async (c) => {
    if ((await seatCount(c)) >= req.user.max_seats) return 'limit';
    const token = crypto.randomBytes(24).toString('hex');
    const u = (await c.query(
      `INSERT INTO users (tenant_id, name, email, role, status, invite_token, invite_expires)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,'invited',$4, now() + interval '7 days')
       RETURNING id, name, email, role`, [name, email, role, token])).rows[0];
    await logEvent(c, req, 'user.invited', { payload: { user_id: u.id, name, role } });
    return { user: u, invite_url: (process.env.APP_URL || '') + '/invite/' + token };
  });
  if (out === 'limit') return fail(res, 402, 'seat_limit_reached');
  out.mailed = await inviteMail(req, email, name, out.invite_url);
  ok(res, out);
}));

// POST /api/team/:id/resend — a fresh invitation link
router.post('/:id/resend', manage, asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const token = crypto.randomBytes(24).toString('hex');
    const r = await c.query(
      `UPDATE users SET invite_token = $1, invite_expires = now() + interval '7 days'
        WHERE id = $2 AND status = 'invited' AND tenant_id = current_setting('app.tenant_id')::uuid
        RETURNING name, email`, [token, req.params.id]);
    return r.rowCount ? Object.assign(r.rows[0], { invite_url: (process.env.APP_URL || '') + '/invite/' + token }) : null;
  });
  if (!out) return fail(res, 404, 'not_found');
  out.mailed = await inviteMail(req, out.email, out.name, out.invite_url);
  ok(res, out);
}));

async function target(c, req) {
  return (await c.query(`SELECT id, role, status, name FROM users WHERE id = $1
                           AND tenant_id = current_setting('app.tenant_id')::uuid`, [req.params.id])).rows[0];
}
function mayManage(req, t) {
  if (!t) return 'not_found';
  if (t.id === req.user.id) return 'not_self';
  if (t.role === 'owner') return 'owner_protected';
  if (req.user.role !== 'owner' && t.role === 'manager') return 'owner_only';
  return null;
}

// PATCH /api/team/:id/role { role }
router.patch('/:id/role', manage, asyncH(async (req, res) => {
  const role = req.body.role;
  if (!(ASSIGNABLE[req.user.role] || []).includes(role)) return fail(res, 403, 'role_not_assignable');
  const out = await A.tenantScope(req, async (c) => {
    const t = await target(c, req);
    const e = mayManage(req, t);
    if (e) return e;
    await c.query('UPDATE users SET role = $1 WHERE id = $2', [role, t.id]);
    await logEvent(c, req, 'user.role_changed', { payload: { user_id: t.id, name: t.name, from: t.role, to: role } });
    return null;
  });
  if (out) return fail(res, out === 'not_found' ? 404 : 403, out);
  A.invalidatePerms(req.params.id);
  ok(res);
}));

// PUT /api/team/:id/permissions { overrides: { 'perm': true | false | null } } — owner only
router.put('/:id/permissions', A.requireOwner, asyncH(async (req, res) => {
  const ov = (req.body && req.body.overrides) || {};
  const out = await A.tenantScope(req, async (c) => {
    const t = await target(c, req);
    const e = mayManage(req, t);
    if (e && e !== 'owner_only') return e;
    for (const [perm, val] of Object.entries(ov)) {
      if (!P.PERMISSIONS.includes(perm) || P.OWNER_ONLY.has(perm)) continue;
      if (val === null || val === undefined) {
        await c.query('DELETE FROM user_permissions WHERE user_id = $1 AND permission = $2', [t.id, perm]);
      } else {
        await c.query(
          `INSERT INTO user_permissions (tenant_id, user_id, permission, granted, created_by)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)
           ON CONFLICT (user_id, permission) DO UPDATE SET granted = EXCLUDED.granted, created_by = EXCLUDED.created_by`,
          [t.id, perm, !!val, req.user.id]);
      }
    }
    await logEvent(c, req, 'user.permissions_changed', { payload: { user_id: t.id, name: t.name, overrides: ov } });
    return null;
  });
  if (out) return fail(res, out === 'not_found' ? 404 : 403, out);
  A.invalidatePerms(req.params.id);
  ok(res);
}));

// POST /api/team/handover { from_user_id, to_user_id } — every customer in one action, logged
router.post('/handover', manage, asyncH(async (req, res) => {
  const from = uuid(req.body.from_user_id), to = uuid(req.body.to_user_id);
  if (!from || !to || from === to) return fail(res, 400, 'missing_fields');
  const n = await A.tenantScope(req, async (c) => {
    const ok2 = await c.query(`SELECT count(*)::int n FROM users WHERE id = ANY($1)
                                 AND tenant_id = current_setting('app.tenant_id')::uuid`, [[from, to]]);
    if (ok2.rows[0].n !== 2) return -1;
    const a = await c.query('UPDATE customers SET assigned_user_id = $1 WHERE assigned_user_id = $2', [to, from]);
    await c.query('UPDATE contracts SET assigned_user_id = $1 WHERE assigned_user_id = $2', [to, from]);
    await c.query('UPDATE tasks SET user_id = $1 WHERE user_id = $2 AND done_at IS NULL', [to, from]);
    await c.query('UPDATE inbox_messages SET assigned_user_id = $1 WHERE assigned_user_id = $2', [to, from]);
    await logEvent(c, req, 'team.handover', { payload: { from, to, customers: a.rowCount } });
    return a.rowCount;
  });
  if (n < 0) return fail(res, 400, 'bad_user');
  ok(res, { moved: n });
}));

// POST /api/team/:id/deactivate — sessions end immediately, assignments stay until handed over
router.post('/:id/deactivate', manage, asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const t = await target(c, req);
    const e = mayManage(req, t);
    if (e) return e;
    await c.query(`UPDATE users SET status = 'disabled', deactivated_at = now(), session_version = session_version + 1,
                          invite_token = NULL WHERE id = $1`, [t.id]);
    await logEvent(c, req, 'user.deactivated', { payload: { user_id: t.id, name: t.name } });
    return null;
  });
  if (out) return fail(res, out === 'not_found' ? 404 : 403, out);
  A.invalidatePerms(req.params.id);
  ok(res);
}));

router.post('/:id/reactivate', manage, asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const t = await target(c, req);
    const e = mayManage(req, t);
    if (e) return e;
    if ((await seatCount(c)) >= req.user.max_seats) return 'seat_limit_reached';
    await c.query(`UPDATE users SET status = CASE WHEN password_hash IS NULL THEN 'invited' ELSE 'active' END,
                          deactivated_at = NULL WHERE id = $1`, [t.id]);
    await logEvent(c, req, 'user.reactivated', { payload: { user_id: t.id, name: t.name } });
    return null;
  });
  if (out === 'seat_limit_reached') return fail(res, 402, out);
  if (out) return fail(res, out === 'not_found' ? 404 : 403, out);
  ok(res);
}));

// GET /api/team/access-log — exports, bulk views, permission changes, failed logins
router.get('/access-log', A.requirePerm('audit.view'), asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const access = (await c.query(
      `SELECT a.id, a.action, a.row_count, host(a.ip_address) AS ip, a.created_at, u.name AS user_name, a.user_id
         FROM access_log a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.action <> 'record_view' ORDER BY a.created_at DESC LIMIT 200`)).rows;
    const views = (await c.query(
      `SELECT a.user_id, u.name AS user_name, date_trunc('hour', a.created_at) AS hour, count(*)::int AS n
         FROM access_log a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.action = 'record_view' AND a.created_at > now() - interval '7 days'
        GROUP BY 1, 2, 3 HAVING count(*) > 20 ORDER BY hour DESC LIMIT 100`)).rows;
    const changes = (await c.query(
      `SELECT l.id, l.table_name, l.record_id, l.field_name, l.old_value, l.new_value, l.created_at,
              u.name AS user_name, t.name AS target_name
         FROM audit_log l
         LEFT JOIN users u ON u.id = l.user_id AND u.tenant_id = l.tenant_id
         LEFT JOIN users t ON t.id = l.record_id AND t.tenant_id = l.tenant_id
        WHERE l.table_name IN ('users','user_permissions') ORDER BY l.created_at DESC LIMIT 200`)).rows;
    const threshold = (await c.query(`SELECT flag_threshold FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
    return { access, views, changes, threshold: threshold.flag_threshold };
  });
  ok(res, out);
}));

module.exports = router;
