/* API client: JSON or FormData in, JSON out; typed errors. */
export class ApiError extends Error {
  constructor(status, code, data) { super(code || 'error'); this.status = status; this.code = code || 'error'; this.data = data || {}; }
}

const listeners = { unauthorized: [], twofa: [], readonly: [] };
export function onApi(evt, fn) { listeners[evt].push(fn); }

export async function api(path, opts) {
  const o = opts || {};
  const init = { method: o.method || (o.body ? 'POST' : 'GET'), credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (o.body instanceof FormData) init.body = o.body;
  else if (o.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(o.body); }
  let r;
  try { r = await fetch('/api' + path, init); }
  catch (_) { throw new ApiError(0, 'network_error'); }
  if (o.blob && r.ok) return r.blob();
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => ({})) : await r.text();
  if (!r.ok) {
    const code = data && data.error ? data.error : 'http_' + r.status;
    if (r.status === 401 && !o.quiet) listeners.unauthorized.forEach((f) => f(code));
    if (r.status === 403 && code === 'two_factor_required') listeners.twofa.forEach((f) => f());
    if (r.status === 402 && code === 'subscription_required') listeners.readonly.forEach((f) => f());
    throw new ApiError(r.status, code, data);
  }
  return data;
}

export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: 'POST', body: body || {} });
export const patch = (p, body) => api(p, { method: 'PATCH', body: body || {} });
export const put = (p, body) => api(p, { method: 'PUT', body: body || {} });
export const del = (p) => api(p, { method: 'DELETE' });

/** Triggers a browser download of an authenticated API resource. */
export async function download(path, fallbackName) {
  const r = await fetch('/api' + path, { credentials: 'same-origin' });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new ApiError(r.status, j.error || 'http_' + r.status, j);
  }
  const blob = await r.blob();
  const cd = r.headers.get('content-disposition') || '';
  const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const name = m ? decodeURIComponent(m[1]) : (fallbackName || 'download');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
