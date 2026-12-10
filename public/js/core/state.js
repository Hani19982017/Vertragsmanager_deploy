/* Session state and permission helpers (the interface only mirrors the server's decisions). */
import { get } from './api.js';

export const S = {
  me: null,
  team: null,        // cached team list for assignment pickers
  tags: null,
  providers: null,
  stats: {},
  view: null
};

export const can = (p) => !!(S.me && S.me.permissions && S.me.permissions[p]);
export const canFull = (p) => !!(S.me && S.me.permissions && S.me.permissions[p] === true);
export const isOwner = () => !!(S.me && S.me.role === 'owner');

export async function loadMe() { S.me = await get('/auth/me'); return S.me; }
export async function team(force) {
  if (!S.team || force) S.team = await get('/team').catch(() => []);
  return S.team;
}
export async function tags(force) {
  if (!S.tags || force) S.tags = await get('/tags').catch(() => []);
  return S.tags;
}
export async function providers(force) {
  if (!S.providers || force) S.providers = await get('/settings/providers').catch(() => []);
  return S.providers;
}
export function invalidate(...keys) { keys.forEach((k) => { S[k] = null; }); }
