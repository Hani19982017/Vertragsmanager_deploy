/* Command palette (Ctrl/Cmd + K): jump to any customer, contract, document, e-mail or screen, and run actions. */
import { html, raw, join, esc, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/state.js';
import { get } from '../core/api.js';
import { navigate } from '../core/router.js';
import { icon } from '../core/icons.js';
import { act } from '../core/dom.js';
import { fmtDate, smartTime } from '../core/format.js';

let ov = null, items = [], sel = 0, seq = 0;

function base() {
  const A = [];
  const a = (ic, key, run, perm) => { if (!perm || can(perm)) A.push({ group: 'pal.actions', icon: ic, label: t(key), run }); };
  a('filePlus', 'qa.archive', () => act('qa-archive'), 'contracts.create');
  a('userPlus', 'qa.customer', () => act('qa-customer'), 'customers.create');
  a('upload', 'qa.upload', () => act('qa-upload'), 'documents.upload');
  a('calCheck', 'qa.task', () => act('qa-task'));
  a('database', 'qa.import', () => navigate('/einstellungen/import'), 'customers.create');
  a('globe', 'pal.lang', () => act('lang'));
  a('compact', 'pal.density', () => act('density'));
  const N = [];
  const n = (ic, key, path, perm) => { if (!perm || can(perm)) N.push({ group: 'pal.go', icon: ic, label: t('nav.' + key), run: () => navigate(path), k: path }); };
  n('grid', 'dashboard', '/'); n('users', 'customers', '/kunden', 'customers.view.own'); n('inbox', 'inbox', '/posteingang', 'inbox.access');
  n('file', 'documents', '/dokumente', 'customers.view.own'); n('target', 'opportunities', '/chancen', 'customers.view.own');
  n('megaphone', 'campaigns', '/kampagnen', 'campaigns.create'); n('chart', 'reports', '/berichte', 'reports.view');
  n('team', 'team', '/team', 'team.manage'); n('plug', 'integrations', '/integrationen', 'integrations.manage');
  n('card', 'billing', '/abonnement', 'billing.manage'); n('settings', 'settings', '/einstellungen');
  return A.concat(N);
}

export function openPalette() {
  if (ov) { ov.querySelector('input').focus(); return; }
  ov = document.createElement('div');
  ov.className = 'overlay top';
  ov.innerHTML = String(html`<div class="palette" role="dialog" aria-modal="true" aria-label="${t('pal.title')}">
    <div class="p-in">${raw(icon('search'))}<input placeholder="${t('pal.ph')}" aria-label="${t('pal.ph')}" autocomplete="off" spellcheck="false" dir="auto"><kbd>Esc</kbd></div>
    <div class="p-list" role="listbox"></div>
    <div class="p-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> ${t('pal.move')}</span><span><kbd>↵</kbd> ${t('pal.open')}</span><span><kbd>Esc</kbd> ${t('a.close')}</span></div></div>`);
  document.body.appendChild(ov);
  const inp = ov.querySelector('input');
  const list = ov.querySelector('.p-list');
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) run(+b.dataset.i); });
  list.addEventListener('mousemove', (e) => { const b = e.target.closest('[data-i]'); if (b && +b.dataset.i !== sel) { sel = +b.dataset.i; paint(list, true); } });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); paint(list); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); paint(list); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  const search = debounce(async (q) => {
    const my = ++seq;
    const local = base().filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase()));
    if (q.length < 2 || !can('customers.view.own')) { items = local; sel = 0; paint(list); return; }
    items = local.concat([{ group: 'pal.searching', loading: true }]); paint(list);
    let r;
    try { r = await get('/search?q=' + encodeURIComponent(q)); } catch (_) { r = { customers: [], contracts: [], documents: [], messages: [] }; }
    if (my !== seq) return;
    const res = [];
    r.customers.forEach((c) => res.push({ group: 'pal.customers', icon: 'user', label: c.first_name + ' ' + c.last_name,
      sub: [c.city, c.phone, c.email].filter(Boolean).join(' · ') + (c.is_active ? '' : ' · ' + t('cust.inactive')), run: () => navigate('/kunden/' + c.id) }));
    r.contracts.forEach((k) => res.push({ group: 'pal.contracts', icon: 'file', label: (k.provider_name || t('svc.' + k.service_type)) + (k.contract_number ? ' · ' + k.contract_number : ''),
      sub: k.first_name + ' ' + k.last_name + ' · ' + t('svc.' + k.service_type) + ' · ' + t('f.deadline') + ' ' + fmtDate(k.cancel_deadline), run: () => navigate('/kunden/' + k.customer_id) }));
    r.documents.forEach((d) => res.push({ group: 'pal.documents', icon: 'fileSearch', label: d.file_name,
      subHtml: d.hit ? esc(d.hit).replace(/«/g, '<mark>').replace(/»/g, '</mark>') : esc([d.first_name, d.last_name].filter(Boolean).join(' ')),
      run: () => navigate(d.customer_id ? '/kunden/' + d.customer_id + '?doc=' + d.id : '/dokumente?doc=' + d.id) }));
    r.messages.forEach((m) => res.push({ group: 'pal.messages', icon: 'mail', label: m.subject || '—', sub: (m.from_name || m.from_email || '') + ' · ' + smartTime(m.received_at),
      run: () => navigate('/posteingang?thread=' + encodeURIComponent(m.thread)) }));
    items = res.concat(local);
    if (!items.length) items = [{ group: 'pal.none', empty: true }];
    sel = 0; paint(list);
  }, 160);
  inp.addEventListener('input', () => search(inp.value.trim()));
  items = base(); sel = 0; paint(list);
  setTimeout(() => inp.focus(), 20);
}

function paint(list, keepScroll) {
  let g = null, s = '';
  items.forEach((it, i) => {
    if (it.group !== g) { g = it.group; s += '<div class="p-group">' + esc(t(g)) + '</div>'; }
    if (it.loading) { s += '<div class="p-item"><span class="pi-ico"><span class="spin" style="width:14px;height:14px;border:2px solid currentColor;border-inline-end-color:transparent;border-radius:50%;animation:spin .7s linear infinite"></span></span><small>' + esc(t('pal.searching_t')) + '</small></div>'; return; }
    if (it.empty) { s += '<div class="p-item"><small>' + esc(t('pal.none_t')) + '</small></div>'; return; }
    s += '<button class="p-item' + (i === sel ? ' on' : '') + '" data-i="' + i + '" role="option"><span class="pi-ico">' + icon(it.icon) + '</span><span class="grow trunc"><b>' +
      esc(it.label) + '</b>' + (it.subHtml ? '<small class="trunc">' + it.subHtml + '</small>' : it.sub ? '<small class="trunc">' + esc(it.sub) + '</small>' : '') +
      '</span>' + (i === sel ? '<span class="pi-k">' + icon('arrowRight', 'sm dir') + '</span>' : '') + '</button>';
  });
  list.innerHTML = s;
  if (!keepScroll) { const on = list.querySelector('.p-item.on'); if (on) on.scrollIntoView({ block: 'nearest' }); }
}
function run(i) {
  const it = items[i];
  if (!it || !it.run) return;
  close();
  it.run();
}
function close() { if (ov) { ov.remove(); ov = null; } }
