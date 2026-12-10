/* App shell: sidebar navigation, top bar, notification centre, user menu, quick actions. */
import { html, raw, join, mount, on, $, esc } from '../core/dom.js';
import { t, getLang, setLang } from '../core/i18n.js';
import { S, can } from '../core/state.js';
import { get, post, patch } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, menu, closeMenu, toast, toastErr, avatar, confirmDialog } from '../core/ui.js';
import { relTime } from '../core/format.js';
import { icon } from '../core/icons.js';

const NAV = [
  ['work', [
    ['dashboard', '/', 'grid', null],
    ['customers', '/kunden', 'users', 'customers.view.own'],
    ['inbox', '/posteingang', 'inbox', 'inbox.access'],
    ['documents', '/dokumente', 'file', 'customers.view.own'],
    ['opportunities', '/chancen', 'target', 'customers.view.own'],
    ['campaigns', '/kampagnen', 'megaphone', 'campaigns.create']
  ]],
  ['management', [
    ['reports', '/berichte', 'chart', 'reports.view'],
    ['team', '/team', 'team', 'team.manage'],
    ['integrations', '/integrationen', 'plug', 'integrations.manage'],
    ['billing', '/abonnement', 'card', 'billing.manage'],
    ['settings', '/einstellungen', 'settings', null]
  ]]
];
const ALIAS = { customer: 'customers', campaign: 'campaigns' };

export const content = () => $('#view');

export function mountShell() {
  const me = S.me;
  const trial = me.tenantStatus === 'trial';
  const left = me.trialDaysLeft;
  mount($('#root'), html`
  <div class="app">
    <aside class="side" id="side" aria-label="${t('nav.main')}">
      <a class="brand" href="/" data-nav><img src="/logo-128.png" alt=""><span><b>Vertragsmanager</b><small>${me.company}</small></span></a>
      <nav class="nav" id="nav">${navHtml()}</nav>
      <div class="side-foot">
        ${trial ? html`<div class="trial-card"><b>${left > 0 ? t('trial.left', { n: left }) : t('trial.ended')}</b>
          ${left > 0 ? t('trial.all') : (me.billingEnforced ? t('trial.readonly') : t('trial.continue'))}
          <div class="bar"><i style="width:${Math.max(4, Math.min(100, ((15 - (left || 0)) / 15) * 100))}%"></i></div>
          ${can('billing.manage') ? html`<a class="btn xs soft mt2" href="/abonnement" data-nav>${t('trial.upgrade')}</a>` : ''}</div>` : ''}
        <button class="me" data-act="user-menu">${avatar(me.name, 'nav')}<span class="who"><b class="trunc">${me.name}</b><small>${t('role.' + me.role)}</small></span>${ico('chevDown', 'sm')}</button>
      </div>
    </aside>
    <div class="side-scrim" id="scrim" data-act="close-nav"></div>
    <div class="main">
      <header class="topbar" id="topbar">
        <button class="icon-btn menu-btn" data-act="open-nav" aria-label="${t('nav.menu')}">${ico('menu')}</button>
        <button class="search-trigger" data-act="palette" aria-label="${t('top.search')}">${ico('search', 'sm')}<span>${t('top.search')}</span><kbd>${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</kbd></button>
        <div class="top-actions">
          <button class="btn primary sm" data-act="quick-add">${ico('plus')}<span class="hide-sm">${t('top.new')}</span></button>
          <button class="icon-btn" data-act="lang" data-tip="${getLang() === 'de' ? 'العربية' : 'Deutsch'}" aria-label="${t('top.lang')}">${ico('globe')}</button>
          <button class="icon-btn" data-act="notifications" id="bell" aria-label="${t('top.notifications')}">${ico('bell')}${me.unreadNotifications ? html`<span class="dot">${me.unreadNotifications > 99 ? '99+' : me.unreadNotifications}</span>` : ''}</button>
        </div>
      </header>
      <main class="content" id="content">
        ${me.readOnly ? html`<div class="ro-banner">${ico('lock')}<span>${t('ro.banner')}</span>${can('billing.manage') ? html`<a class="btn xs end" href="/abonnement" data-nav>${t('trial.upgrade')}</a>` : ''}</div>` : ''}
        <div id="view"></div>
      </main>
    </div>
  </div>`);
  const tb = $('#topbar');
  window.addEventListener('scroll', () => tb && tb.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  cookieBanner();
}

function navHtml() {
  const s = S.stats || {};
  const badges = { dashboard: (s.urgent || 0) + (s.followups || 0), inbox: (s.unread || 0) + (s.suggestions || 0), opportunities: s.unconfirmed || 0 };
  return join(NAV, ([grp, items]) => {
    const vis = items.filter(([, , , p]) => !p || can(p));
    if (!vis.length) return '';
    return html`<div class="nav-group">${t('nav.' + grp)}</div>${join(vis, ([key, href, ic]) =>
      html`<a href="${href}" data-nav data-key="${key}">${ico(ic)}<span>${t('nav.' + key)}</span>${badges[key] ? html`<span class="badge ${key === 'dashboard' ? 'hot' : ''}">${badges[key]}</span>` : ''}</a>`)}`;
  });
}

let activeKey = null;
export function setActive(view) {
  activeKey = ALIAS[view] || view;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.key === activeKey));
  closeNav();
}
export async function refreshBadges() {
  try { S.stats = await get('/stats'); } catch (_) { return; }
  const nav = $('#nav');
  if (nav) { mount(nav, navHtml()); setActive(activeKey); }
}
setInterval(() => { if (S.me && document.visibilityState === 'visible') { refreshBadges(); bellCount(); } }, 120000);

async function bellCount() {
  try {
    const r = await get('/notifications');
    S.me.unreadNotifications = r.unread;
    const b = $('#bell');
    if (b) {
      const d = b.querySelector('.dot');
      if (r.unread && !d) b.insertAdjacentHTML('beforeend', '<span class="dot">' + (r.unread > 99 ? '99+' : r.unread) + '</span>');
      else if (d) { if (r.unread) d.textContent = r.unread > 99 ? '99+' : r.unread; else d.remove(); }
    }
    return r;
  } catch (_) { return null; }
}

export function readOnlyNotice() { toast(t('ro.blocked'), 'err', { ms: 6000 }); }

function openNav() { $('#side').classList.add('open'); $('#scrim').classList.add('show'); }
function closeNav() { const s = $('#side'); if (s) s.classList.remove('open'); const sc = $('#scrim'); if (sc) sc.classList.remove('show'); }
on('open-nav', openNav);
on('close-nav', closeNav);

on('lang', async () => {
  const next = getLang() === 'de' ? 'ar' : 'de';
  setLang(next);
  patch('/auth/profile', { locale: next }).catch(() => {});
  if (S.me) S.me.locale = next;
  if (S.restart) S.restart();
});

// ---------- quick actions ----------
on('quick-add', (el) => {
  const items = [];
  if (can('contracts.create')) items.push({ label: t('qa.archive'), icon: 'filePlus', act: 'qa-archive' });
  if (can('customers.create')) items.push({ label: t('qa.customer'), icon: 'userPlus', act: 'qa-customer' });
  if (can('documents.upload')) items.push({ label: t('qa.upload'), icon: 'upload', act: 'qa-upload' });
  items.push({ label: t('qa.task'), icon: 'calCheck', act: 'qa-task' });
  if (can('customers.create') && can('contracts.create')) items.push('hr', { label: t('qa.import'), icon: 'database', act: 'qa-import' });
  menu(el, items);
});
on('qa-archive', async () => (await import('./archive.js')).openArchive({}));
on('qa-customer', async () => (await import('./forms.js')).customerForm({}));
on('qa-upload', async () => (await import('./documents.js')).openBulkUpload());
on('qa-task', async () => (await import('./forms.js')).taskForm({}));
on('qa-import', () => navigate('/einstellungen/import'));

// ---------- command palette ----------
on('palette', async () => (await import('./palette.js')).openPalette());
document.addEventListener('keydown', async (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && S.me && $('#root .app')) {
    e.preventDefault();
    (await import('./palette.js')).openPalette();
  }
});

// ---------- user menu ----------
on('user-menu', (el) => {
  const dense = document.body.classList.contains('compact');
  menu(el, [
    { head: S.me.email },
    { label: t('um.profile'), icon: 'user', act: 'nav-to', attrs: { 'data-to': '/einstellungen/konto' } },
    { label: dense ? t('um.comfortable') : t('um.compact'), icon: dense ? 'comfy' : 'compact', act: 'density' },
    { label: getLang() === 'de' ? 'العربية' : 'Deutsch', icon: 'globe', act: 'lang' },
    'hr',
    { label: t('legal.imprint'), icon: 'building', act: 'nav-to', attrs: { 'data-to': '/rechtliches/impressum' } },
    { label: t('legal.privacy'), icon: 'shield', act: 'nav-to', attrs: { 'data-to': '/rechtliches/datenschutz' } },
    { label: t('legal.terms'), icon: 'file', act: 'nav-to', attrs: { 'data-to': '/rechtliches/agb' } },
    ...(S.me.features && S.me.features.feedback ? [{ label: t('um.feedback'), icon: 'send', act: 'feedback' }] : []),
    'hr',
    { label: t('um.logout_all'), icon: 'shieldAlert', act: 'logout-all' },
    { label: t('um.logout'), icon: 'logout', act: 'logout' }
  ], { alignStart: true });
});
on('nav-to', (el) => navigate(el.dataset.to));
on('density', () => {
  const c = document.body.classList.toggle('compact');
  try { localStorage.setItem('vm_density', c ? 'compact' : 'comfortable'); } catch (_) { /* ignore */ }
  patch('/auth/profile', { density: c ? 'compact' : 'comfortable' }).catch(() => {});
  window.dispatchEvent(new Event('density'));
});
on('logout', async () => { await post('/auth/logout').catch(() => {}); location.href = '/'; });
on('logout-all', async () => {
  if (!(await confirmDialog({ title: t('um.logout_all'), text: t('um.logout_all_text'), ok: t('um.logout_all'), danger: true }))) return;
  await post('/auth/logout-all').catch(() => {});
  location.href = '/';
});
on('feedback', async () => (await import('./forms.js')).feedbackForm());

// ---------- notification centre ----------
const N = {
  'contract.rejected': ['alertCircle', 'danger', (p) => t('n.rejected', { name: p.name || '', provider: p.provider || '' }), (p) => p.customer_id ? '/kunden/' + p.customer_id : '/chancen?b=unconfirmed'],
  'deadline.approaching': ['clock', 'warning', (p) => t('n.deadline', { n: p.count }), () => '/kunden?f=due60'],
  'withdrawal.closing': ['hourglass', 'violet', (p) => t('n.withdrawal', { name: p.name || '', n: p.days_left }), (p) => p.customer_id ? '/kunden/' + p.customer_id : '/chancen?b=withdrawal'],
  'sync.failed': ['plug', 'danger', (p) => t('n.sync', { kind: p.kind || '' }), () => '/integrationen'],
  'campaign.paused': ['pause', 'warning', (p) => t('n.campaign', { name: p.name || '' }), (p) => '/kampagnen/' + p.campaign_id],
  'agent.flag': ['flag', 'danger', (p) => t('n.flag', { name: p.name || '', n: p.count }), () => '/team?tab=log'],
  'job.missed': ['alert', 'danger', () => t('n.job'), () => '/'],
  'suggestion.new': ['sparkles', 'accent', (p) => t('n.suggestions', { n: p.count }), (p) => p.source === 'email' ? '/posteingang' : '/posteingang?box=suggestions'],
  'inbox.assigned': ['inbox', 'accent', (p) => t('n.assigned_mail', { by: p.by || '', subject: p.subject || '' }), () => '/posteingang?box=mine'],
  'task.assigned': ['calCheck', 'accent', (p) => t('n.assigned_task', { by: p.by || '', title: p.title || '' }), () => '/']
};
const TONE_BG = { danger: 'var(--danger-bg);color:var(--danger)', warning: 'var(--warning-bg);color:#d98200', violet: 'var(--violet-bg);color:var(--violet)', accent: 'var(--accent-bg);color:var(--accent)' };
let notifItems = [];
on('notifications', async (el) => {
  const m = menu(el, [], { cls: 'notif-panel', content: html`<div class="np-head"><b>${t('top.notifications')}</b></div><div class="np-list"><div class="empty compact"><span class="btn ghost sm"><span class="spin"></span></span></div></div>`, keepOpen: true });
  const r = await bellCount();
  if (!r) return;
  notifItems = r.items;
  mount(m, html`<div class="np-head"><b>${t('top.notifications')}</b>${r.unread ? html`<button class="btn ghost xs end" data-act="notif-all">${ico('check')}${t('n.mark_all')}</button>` : ''}</div>
    <div class="np-list">${r.items.length ? join(r.items, (n, i) => {
      const d = N[n.type] || ['bell', 'accent', () => n.type, () => '/'];
      return html`<button class="notif ${n.read_at ? '' : 'unread'}" data-act="notif-open" data-i="${i}"><span class="n-ico" style="background:${raw(TONE_BG[d[1]] || TONE_BG.accent)}">${ico(d[0])}</span>
        <span class="n-t"><b>${d[2](n.payload || {})}</b><small>${relTime(n.created_at)}</small></span></button>`;
    }) : html`<div class="empty compact"><div class="art good">${ico('checkCircle')}</div><b>${t('n.empty')}</b><p>${t('n.empty_text')}</p></div>`}</div>`);
});
on('notif-open', async (el) => {
  const n = notifItems[+el.dataset.i];
  if (!n) return;
  closeMenu();
  if (!n.read_at) post('/notifications/' + n.id + '/read').then(bellCount).catch(() => {});
  const d = N[n.type];
  navigate(d ? d[3](n.payload || {}) : '/');
});
on('notif-all', async () => { await post('/notifications/read-all').catch(toastErr); closeMenu(); bellCount(); });

// ---------- cookie banner: equal-weight choices, nothing pre-ticked ----------
function cookieBanner() {
  let v = null; try { v = localStorage.getItem('vm_ck'); } catch (_) { return; }
  if (v || $('#cookie')) return;
  const d = document.createElement('div');
  d.className = 'cookie'; d.id = 'cookie';
  d.innerHTML = String(html`<h4>${t('ck.title')}</h4><p>${t('ck.text')}</p>
    <div class="row mt3"><button class="btn sm" data-act="ck" data-v="nec">${t('ck.necessary')}</button><button class="btn sm" data-act="ck" data-v="all">${t('ck.all')}</button></div>
    <a class="f12 mt2" style="display:inline-block" href="/rechtliches/datenschutz" data-nav>${t('ck.more')}</a>`);
  document.body.appendChild(d);
}
on('ck', (el) => { try { localStorage.setItem('vm_ck', el.dataset.v); } catch (_) { /* ignore */ } const c = $('#cookie'); if (c) c.remove(); });
