/**
 * Roles and the permission matrix (specification section 3).
 *
 * Every role is a preset bundle. The owner may override single permissions
 * per user (user_permissions). Values:
 *   true      — granted
 *   'own'     — granted for records assigned to the user
 *   'assigned'— granted for inbox threads assigned to the user
 *   false     — denied
 *
 * Enforcement is server-side on every endpoint (requirePerm). The interface
 * only mirrors this list to hide what cannot be used.
 */
const PERMISSIONS = [
  'customers.view.all', 'customers.view.own', 'customers.create', 'customers.edit',
  'customers.merge', 'contracts.create', 'contracts.edit.dates', 'contracts.change.status',
  'documents.upload', 'documents.download', 'commission.view', 'campaigns.create',
  'campaigns.send', 'inbox.access', 'export.customers', 'reports.view', 'team.manage',
  'settings.tenant', 'billing.manage', 'integrations.manage', 'audit.view'
];

const ROLES = ['owner', 'manager', 'agent', 'backoffice', 'viewer'];

const T = true, F = false;
//                              owner  manager agent      backoffice viewer
const MATRIX = {
  'customers.view.all':        [T,     T,      F,         T,         T],
  'customers.view.own':        [T,     T,      T,         T,         T],
  'customers.create':          [T,     T,      T,         T,         F],
  'customers.edit':            [T,     T,      'own',     T,         F],
  'customers.merge':           [T,     T,      F,         F,         F],
  'contracts.create':          [T,     T,      T,         T,         F],
  'contracts.edit.dates':      [T,     T,      'own',     T,         F],
  'contracts.change.status':   [T,     T,      'own',     T,         F],
  'documents.upload':          [T,     T,      T,         T,         F],
  'documents.download':        [T,     T,      'own',     T,         F],
  'commission.view':           [T,     T,      'own',     F,         T],
  'campaigns.create':          [T,     T,      F,         F,         F],
  'campaigns.send':            [T,     T,      F,         F,         F],
  'inbox.access':              [T,     T,      'assigned',T,         F],
  'export.customers':          [T,     F,      F,         F,         F],
  'reports.view':              [T,     T,      'own',     F,         T],
  'team.manage':               [T,     T,      F,         F,         F],
  'settings.tenant':           [T,     F,      F,         F,         F],
  'billing.manage':            [T,     F,      F,         F,         F],
  'integrations.manage':       [T,     F,      F,         F,         F],
  'audit.view':                [T,     T,      F,         F,         F]
};

/** Permissions that can never be delegated, whatever the override says. */
const OWNER_ONLY = new Set(['export.customers', 'billing.manage', 'settings.tenant']);

function preset(role) {
  const i = ROLES.indexOf(role);
  const out = {};
  for (const p of PERMISSIONS) out[p] = i < 0 ? false : MATRIX[p][i];
  return out;
}

/**
 * Effective permissions of a user: the role preset with the per-user
 * overrides applied. The owner always holds everything.
 */
function effective(role, overrides) {
  const base = preset(role);
  if (role === 'owner') return base;
  for (const o of overrides || []) {
    if (!(o.permission in base)) continue;
    if (OWNER_ONLY.has(o.permission)) continue;
    base[o.permission] = o.granted ? true : false;
  }
  return base;
}

/** Truthy when the permission is granted in any form ('own' counts). */
function has(perms, p) { return !!(perms && perms[p]); }
/** True only for a full, unrestricted grant. */
function full(perms, p) { return !!(perms && perms[p] === true); }

module.exports = { PERMISSIONS, ROLES, MATRIX, OWNER_ONLY, preset, effective, has, full };
