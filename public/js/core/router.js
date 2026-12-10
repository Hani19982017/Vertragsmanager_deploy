/* History-API router with lazily loaded views. */
const ROUTES = [
  ['/', 'dashboard'],
  ['/kunden', 'customers'],
  ['/kunden/:id', 'customer'],
  ['/posteingang', 'inbox'],
  ['/dokumente', 'documents'],
  ['/chancen', 'opportunities'],
  ['/kampagnen', 'campaigns'],
  ['/kampagnen/:id', 'campaign'],
  ['/berichte', 'reports'],
  ['/team', 'team'],
  ['/integrationen', 'integrations'],
  ['/abonnement', 'billing'],
  ['/einstellungen', 'settings'],
  ['/einstellungen/:section', 'settings'],
  ['/rechtliches/:page', 'legal']
];

const compiled = ROUTES.map(([p, view]) => {
  const keys = [];
  const rx = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  return { rx, keys, view };
});

export function match(pathname) {
  for (const r of compiled) {
    const m = pathname.match(r.rx);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { view: r.view, params };
    }
  }
  return null;
}

let handler = null;
export function onRoute(fn) { handler = fn; }
export function current() {
  return { path: location.pathname, query: Object.fromEntries(new URLSearchParams(location.search)) };
}
export function navigate(to, opts) {
  const o = opts || {};
  if (o.replace) history.replaceState({}, '', to); else history.pushState({}, '', to);
  if (handler) handler(o);
}
export function setQuery(q, replace) {
  const u = new URL(location.href);
  Object.entries(q).forEach(([k, v]) => { if (v === null || v === undefined || v === '') u.searchParams.delete(k); else u.searchParams.set(k, v); });
  if (replace !== false) history.replaceState({}, '', u.pathname + u.search); else history.pushState({}, '', u.pathname + u.search);
}
window.addEventListener('popstate', () => handler && handler({ pop: true }));

// internal links: <a href="/kunden" data-nav>
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[data-nav]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
