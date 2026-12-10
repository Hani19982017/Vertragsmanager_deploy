/* Vertragsmanager — client entry */
import { applyDir, setLang, t } from './core/i18n.js';
import { S, loadMe, can } from './core/state.js';
import { onApi } from './core/api.js';
import { match, onRoute, navigate, current } from './core/router.js';
import { closeAll, closeMenu, empty, errorBox, toast } from './core/ui.js';
import { mount, on } from './core/dom.js';
import * as shell from './views/shell.js';
import * as auth from './views/auth.js';

applyDir();
try { if (localStorage.getItem('vm_density') === 'compact') document.body.classList.add('compact'); } catch (_) { /* ignore */ }

const VIEWS = {
  dashboard: [() => import('./views/dashboard.js'), null],
  customers: [() => import('./views/customers.js'), 'customers.view.own'],
  customer: [() => import('./views/customer.js'), 'customers.view.own'],
  inbox: [() => import('./views/inbox.js'), 'inbox.access'],
  documents: [() => import('./views/documents.js'), 'customers.view.own'],
  opportunities: [() => import('./views/opportunities.js'), 'customers.view.own'],
  campaigns: [() => import('./views/campaigns.js'), 'campaigns.create'],
  campaign: [() => import('./views/campaigns.js'), 'campaigns.create', 'renderReport'],
  reports: [() => import('./views/reports.js'), 'reports.view'],
  team: [() => import('./views/team.js'), 'team.manage'],
  integrations: [() => import('./views/integrations.js'), 'integrations.manage'],
  billing: [() => import('./views/billing.js'), 'billing.manage'],
  settings: [() => import('./views/settings.js'), null],
  legal: [() => import('./views/legal.js'), null]
};

let active = null;
let seq = 0;
async function route() {
  closeAll(); closeMenu();
  const { path, query } = current();
  const m = match(path);
  const root = shell.content();
  if (!root) return;
  if (active && active.destroy) { try { active.destroy(); } catch (_) { /* ignore */ } }
  active = null;
  if (!m || !VIEWS[m.view]) {
    shell.setActive(null);
    mount(root, empty({ icon: 'search', title: t('nf.title'), text: t('nf.text'), action: { label: t('nf.home'), act: 'go-home', icon: 'grid' } }));
    return;
  }
  const [loader, perm, fn] = VIEWS[m.view];
  shell.setActive(m.view);
  if (perm && !can(perm)) {
    mount(root, empty({ icon: 'lock', title: t('perm.title'), text: t('perm.text'), action: { label: t('nf.home'), act: 'go-home', icon: 'grid' } }));
    return;
  }
  const my = ++seq;
  try {
    const mod = await loader();
    if (my !== seq) return;
    active = mod;
    window.scrollTo(0, 0);
    await mod[fn || 'render'](root, { params: m.params, query });
  } catch (e) {
    if (my !== seq) return;
    if (e && e.status === 401) return;
    console.error(e);
    mount(root, errorBox(e, 'reload-view'));
  }
}
on('reload-view', () => route());
on('go-home', () => navigate('/'));
onRoute(route);
S.restart = () => startApp();

async function startApp() {
  shell.mountShell();
  await route();
  shell.refreshBadges();
}

async function boot() {
  const p = location.pathname;
  const rs = p.match(/^\/reset\/([a-f0-9]{20,})$/i);
  if (rs) return auth.reset(rs[1]);
  const iv = p.match(/^\/invite\/([a-f0-9]{20,})$/i);
  if (iv) return auth.invite(iv[1]);
  try { await loadMe(); }
  catch (_) { return auth.login(); }
  let stored = null; try { stored = localStorage.getItem('vm_lang'); } catch (_) { /* ignore */ }
  if (!stored && S.me.locale) setLang(S.me.locale);
  if (S.me.density === 'compact') document.body.classList.add('compact');
  if (S.me.needs2fa) return auth.force2fa();
  await startApp();
  const q = current().query;
  if (q.billing === 'ok') toast(t('bill.thanks'), 'ok');
}

onApi('unauthorized', () => { S.me = null; closeAll(); auth.login(); });
onApi('twofa', () => auth.force2fa());
onApi('readonly', () => shell.readOnlyNotice());

auth.setOnLogin(async () => {
  await loadMe();
  if (S.me.locale) { try { if (!localStorage.getItem('vm_lang')) setLang(S.me.locale); } catch (_) { /* ignore */ } }
  if (S.me.needs2fa) return auth.force2fa();
  if (/^\/(reset|invite)\//.test(location.pathname)) history.replaceState({}, '', '/');
  await startApp();
});

boot();
