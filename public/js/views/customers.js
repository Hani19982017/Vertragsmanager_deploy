/* Kunden — virtualised list (10,000 rows), saved filters, search incl. document text, bulk actions (spec 5.2). */
import { html, raw, join, mount, on, $, $$, debounce, esc } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, team, tags } from '../core/state.js';
import { get, post, download } from '../core/api.js';
import { navigate, setQuery } from '../core/router.js';
import { ico, btn, empty, errorBox, skeleton, menu, modal, field, input, select, toast, toastErr, closeAll, avatar, sectorDots } from '../core/ui.js';
import { fmtDate, relTime, urgency, addDays, today } from '../core/format.js';
import { VirtualList } from '../core/virtual.js';
import { fullName, onChange } from './contact.js';

const MAIN = ['all', 'due', 'followups', 'renewed', 'lost', 'no_document', 'incomplete', 'dormant', 'moved'];
const MORE = ['urgent', 'due60', 'no_contact', 'commission', 'inactive'];
let st = null, vl = null, off = null, seq = 0;

export async function render(root, ctx) {
  const q = ctx.query;
  st = { f: MAIN.concat(MORE).includes(q.f) ? q.f : 'all', q: q.q || '', sector: q.sector || '', agent: q.agent || '', tag: q.tag || '',
    rows: [], sel: new Set(), sort: null, dir: 1, total: null };
  const members = canFull('customers.view.all') ? await team().catch(() => []) : [];
  const tg = await tags().catch(() => []);
  mount(root, html`
    <div class="page-head"><div><h1>${t('nav.customers')}</h1><div class="sub" id="cl-sub">&nbsp;</div></div>
      <div class="row gap2">
        ${can('export.customers') ? btn(t('cl.export_all'), { icon: 'download', act: 'cl-export-all', cls: 'sm' }) : ''}
        ${can('customers.create') ? btn(t('qa.import'), { icon: 'database', act: 'qa-import', cls: 'sm' }) : ''}
        ${can('customers.create') ? btn(t('qa.customer'), { icon: 'userPlus', act: 'qa-customer', cls: 'primary sm' }) : ''}
      </div></div>
    <div class="card" style="overflow:hidden">
      <div class="row wrap gap3" style="padding:12px 14px;border-bottom:1px solid var(--border)">
        <div class="input-icon grow" style="min-width:240px;max-width:420px">${ico('search')}<input class="input" id="cl-q" value="${st.q}" placeholder="${t('cl.search')}" data-input="cl-search" autocomplete="off" dir="auto"></div>
        <select class="select" style="width:auto" data-change="cl-sector" aria-label="${t('f.sector')}">
          ${raw([['', t('cl.all_sectors')], ['energy', t('sector.energy')], ['telecom', t('sector.telecom')], ['insurance', t('sector.insurance')]].map(([v, l]) => `<option value="${v}"${v === st.sector ? ' selected' : ''}>${esc(l)}</option>`).join(''))}</select>
        ${members.length ? html`<select class="select" style="width:auto" data-change="cl-agent" aria-label="${t('f.agent')}">
          ${raw([['', t('cl.all_agents')], ['none', t('f.unassigned')], ...members.map((u) => [u.id, u.name])].map(([v, l]) => `<option value="${v}"${v === st.agent ? ' selected' : ''}>${esc(l)}</option>`).join(''))}</select>` : ''}
        ${tg.length ? html`<select class="select" style="width:auto" data-change="cl-tag" aria-label="${t('cl.tag')}">
          ${raw([['', t('cl.all_tags')], ...tg.map((x) => [x.id, x.name])].map(([v, l]) => `<option value="${v}"${v === st.tag ? ' selected' : ''}>${esc(l)}</option>`).join(''))}</select>` : ''}
      </div>
      <div class="row wrap gap2" style="padding:10px 14px;border-bottom:1px solid var(--border)" id="cl-pills"></div>
      <div class="vlist" id="cl-list"></div>
    </div>
    <div id="cl-bulk"></div>`);
  pills();
  const scroller = $('#cl-list');
  scroller.innerHTML = String(head());
  vl = new VirtualList(scroller, { rowHeight: rowH(), headerHeight: 40, renderRow: row });
  window.addEventListener('density', onDensity);
  if (off) off();
  off = onChange(() => fetchRows(true));
  fetchRows();
}
export function destroy() {
  if (vl) vl.destroy(); vl = null;
  window.removeEventListener('density', onDensity);
  if (off) { off(); off = null; }
}
const rowH = () => (document.body.classList.contains('compact') ? 40 : 56);
function onDensity() { if (vl) vl.setRowHeight(rowH()); }

const COLS = 'cl-grid';
function head() {
  const sortBtn = (k, l) => html`<button data-act="cl-sort" data-k="${k}">${l}${st.sort === k ? ico(st.dir > 0 ? 'chevDown' : 'chevDown', 'sm') : ''}</button>`;
  return html`<div class="vhead ${COLS}">
    <label class="check"><input type="checkbox" data-change="cl-all" aria-label="${t('cl.select_all')}"></label>
    ${sortBtn('name', t('cl.c_name'))}${sortBtn('deadline', t('cl.c_deadline'))}${sortBtn('count', t('cl.c_contracts'))}
    <span>${t('cl.c_sectors')}</span>${sortBtn('agent', t('cl.c_agent'))}${sortBtn('contact', t('cl.c_contact'))}<span>${t('cl.c_status')}</span></div>`;
}
function statusOf(r) {
  if (!r.is_active) return html`<span class="badge">${t('cust.inactive')}</span>`;
  const out = [];
  if (r.is_due) out.push(html`<span class="badge warning">${t('cl.st_due')}</span>`);
  if (r.moved_at) out.push(html`<span class="badge info">${t('cl.st_moved')}</span>`);
  if (r.dormant_since) out.push(html`<span class="badge violet">${t('cl.st_dormant')}</span>`);
  if (!out.length && r.has_renewed) out.push(html`<span class="badge success">${t('st.renewed')}</span>`);
  if (!out.length && r.has_lost) out.push(html`<span class="badge danger">${t('st.lost')}</span>`);
  if (!out.length) out.push(html`<span class="badge">${r.contract_count ? t('st.active') : t('cl.st_none')}</span>`);
  return join(out.slice(0, 2));
}
function row(r) {
  const u = urgency(r.days_remaining);
  const sel = st.sel.has(r.id);
  return '<div class="vrow ' + COLS + (sel ? ' sel' : '') + '" data-act="cl-open" data-id="' + r.id + '">' + String(html`
    <label class="check" data-stop data-act="cl-noop"><input type="checkbox" data-change="cl-pick" data-id="${r.id}" ${sel ? raw('checked') : ''} aria-label="${t('cl.select')}"></label>
    <span class="name row gap2" style="min-width:0">${avatar(fullName(r), 'sm', r.id)}<span class="trunc"><b class="trunc">${fullName(r)}</b><small class="trunc">${[r.postal_code, r.city].filter(Boolean).join(' ') || r.phone || r.email || '—'}</small></span></span>
    <span>${r.next_deadline ? html`<span class="days-chip ${u}">${r.days_remaining < 0 ? t('u.overdue', { n: -r.days_remaining }) : t('u.in_days', { n: r.days_remaining })}</span><small class="muted ltr" style="display:block;font-size:12px">${fmtDate(r.next_deadline)}</small>` : html`<span class="muted">—</span>`}</span>
    <span class="tnum">${r.contract_count}</span>
    <span>${r.sectors.length ? sectorDots(r.sectors) : html`<span class="muted">—</span>`}</span>
    <span class="trunc ${r.agent_name ? '' : 'muted'}">${r.agent_name || t('f.unassigned')}</span>
    <span class="f13 ${r.last_contact_at ? 'sec' : 'muted'}">${r.last_contact_at ? relTime(r.last_contact_at) : t('cl.never')}</span>
    <span class="row gap1">${statusOf(r)}</span>`) + '</div>';
}

function pills() {
  const extra = MORE.includes(st.f) ? [st.f] : [];
  mount($('#cl-pills'), html`<div class="pills">${join(MAIN.concat(extra), (f) => html`<button class="pill ${st.f === f ? 'on' : ''}" data-act="cl-f" data-f="${f}">${t('cl.f_' + f)}</button>`)}
    <button class="pill" data-act="cl-more">${t('cl.more')} ${ico('chevDown', 'sm')}</button></div>`);
}

async function fetchRows(silent) {
  const my = ++seq;
  const p = new URLSearchParams();
  if (st.f !== 'all') p.set('f', st.f);
  if (st.q) p.set('q', st.q);
  if (st.sector) p.set('sector', st.sector);
  if (st.agent) p.set('agent', st.agent);
  if (st.tag) p.set('tag', st.tag);
  setQuery({ f: st.f === 'all' ? null : st.f, q: st.q || null, sector: st.sector || null, agent: st.agent || null, tag: st.tag || null });
  const box = $('#cl-list');
  if (!silent && vl) { vl.setItems([]); overlay(skeleton(8)); }
  try {
    const rows = await get('/customers?' + p.toString());
    if (my !== seq || !vl) return;
    st.rows = rows;
    const ids = new Set(rows.map((r) => r.id));
    st.sel.forEach((id) => { if (!ids.has(id)) st.sel.delete(id); });
    applySort();
    const filtered = st.f !== 'all' || st.q || st.sector || st.agent || st.tag;
    if (st.total === null && !filtered) st.total = rows.length;
    $('#cl-sub').textContent = t('cl.count', { n: rows.length }) + (filtered && st.total !== null ? ' · ' + t('cl.of', { n: st.total }) : '');
    if (!rows.length) {
      const first = !filtered;
      overlay(first
        ? empty({ icon: 'users', tone: 'accent', title: t('cl.first'), text: t('cl.first_t'), action: can('contracts.create') ? { label: t('qa.archive'), act: 'qa-archive', icon: 'filePlus' } : null })
        : empty({ icon: 'search', title: t('cl.none'), text: st.q ? t('cl.none_q', { q: st.q }) : t('cl.none_f'), action: { label: t('cl.reset'), act: 'cl-reset', icon: 'x', cls: '' } }));
    } else overlay('');
    vl.setItems(st.rows);
    bulkbar();
    syncAll();
  } catch (e) {
    if (my !== seq || !box) return;
    if (e.status === 401) return;
    vl.setItems([]);
    overlay(errorBox(e, 'cl-retry'));
  }
}
function overlay(content) {
  let o = $('#cl-over');
  if (!content) { if (o) o.remove(); return; }
  if (!o) { o = document.createElement('div'); o.id = 'cl-over'; o.style.cssText = 'position:sticky;left:0;right:0;top:40px'; $('#cl-list').insertBefore(o, $('#cl-list .vlist-inner')); }
  mount(o, content);
}
function applySort() {
  if (!st.sort) return;
  const k = st.sort, d = st.dir;
  const val = (r) => k === 'name' ? (r.last_name + ' ' + r.first_name).toLowerCase() : k === 'deadline' ? (r.next_deadline || '9999')
    : k === 'count' ? r.contract_count : k === 'agent' ? (r.agent_name || '~').toLowerCase() : (r.last_contact_at || '');
  st.rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * d; });
}

on('cl-retry', () => fetchRows());
on('cl-noop', () => {});
on('cl-open', (el, e) => { if (e && (e.target.closest('label.check'))) return; navigate('/kunden/' + el.dataset.id); });
on('cl-f', (el) => { st.f = el.dataset.f; pills(); fetchRows(); });
on('cl-more', (el) => menu(el, MORE.filter((f) => f !== 'commission' || can('commission.view')).map((f) => ({ label: t('cl.f_' + f), act: 'cl-f', attrs: { 'data-f': f }, icon: st.f === f ? 'check' : 'dot' })), { alignStart: true }));
on('cl-reset', () => { st.f = 'all'; st.q = ''; st.sector = ''; st.agent = ''; st.tag = ''; $('#cl-q').value = ''; $$('.page-head ~ .card select').forEach((s) => { s.value = ''; }); pills(); fetchRows(); });
const doSearch = debounce(() => fetchRows(true), 260);
on('cl-search', (el) => { st.q = el.value.trim(); doSearch(); });
on('cl-sector', (el) => { st.sector = el.value; fetchRows(); });
on('cl-agent', (el) => { st.agent = el.value; fetchRows(); });
on('cl-tag', (el) => { st.tag = el.value; fetchRows(); });
on('cl-sort', (el) => {
  const k = el.dataset.k;
  if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = 1; }
  applySort();
  const h = $('#cl-list .vhead'); if (h) h.outerHTML = String(head());
  vl.refresh(); syncAll();
});
on('cl-pick', (el) => { if (el.checked) st.sel.add(el.dataset.id); else st.sel.delete(el.dataset.id); el.closest('.vrow').classList.toggle('sel', el.checked); bulkbar(); syncAll(); });
on('cl-all', (el) => { st.sel = el.checked ? new Set(st.rows.map((r) => r.id)) : new Set(); vl.refresh(); bulkbar(); });
function syncAll() {
  const a = $('#cl-list .vhead input');
  if (!a) return;
  a.checked = st.rows.length > 0 && st.sel.size === st.rows.length;
  a.indeterminate = st.sel.size > 0 && st.sel.size < st.rows.length;
}

function bulkbar() {
  const n = st.sel.size;
  mount($('#cl-bulk'), n ? html`<div class="bulkbar" role="toolbar">
    <b class="f13" style="padding-inline-end:6px">${t('cl.selected', { n })}</b>
    ${canFull('customers.edit') ? btn(t('cl.b_assign'), { icon: 'handover', act: 'cl-b-assign', cls: 'sm' }) : ''}
    ${can('customers.edit') ? btn(t('cl.b_followup'), { icon: 'calendar', act: 'cl-b-followup', cls: 'sm' }) : ''}
    ${can('customers.edit') ? btn(t('cl.b_tag'), { icon: 'tag', act: 'cl-b-tag', cls: 'sm' }) : ''}
    ${can('campaigns.create') ? btn(t('cl.b_campaign'), { icon: 'megaphone', act: 'cl-b-campaign', cls: 'sm' }) : ''}
    ${can('export.customers') ? btn(t('cl.b_export'), { icon: 'download', act: 'cl-b-export', cls: 'sm' }) : ''}
    <button class="btn sm icon" data-act="cl-b-clear" aria-label="${t('a.close')}">${ico('x')}</button></div>` : '');
}
on('cl-b-clear', () => { st.sel.clear(); vl.refresh(); bulkbar(); syncAll(); });
const ids = () => Array.from(st.sel);
on('cl-b-assign', async () => {
  const members = (await team()).filter((u) => u.status === 'active');
  modal({
    title: t('cl.b_assign'), sub: t('cl.selected', { n: st.sel.size }),
    body: html`<form id="ba-form" data-submit="cl-b-assign-do">${field(t('f.agent'), select('user_id', members.map((u) => [u.id, u.name + ' · ' + t('role.' + u.role)]), ''))}
      <p class="f13 sec mt3">${t('cl.assign_note')}</p></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="ba-form">${t('cl.b_assign')}</button>`
  });
});
on('cl-b-assign-do', async (form) => {
  try { const r = await post('/customers/bulk', { ids: ids(), action: 'assign', user_id: form.querySelector('[name=user_id]').value }); closeAll(); toast(t('cl.assigned', { n: r.updated }), 'ok'); fetchRows(true); }
  catch (e) { toastErr(e); }
});
on('cl-b-followup', () => {
  modal({
    title: t('cl.b_followup'), sub: t('cl.selected', { n: st.sel.size }),
    body: html`<form id="bf-form" data-submit="cl-b-followup-do" class="form-grid">
      ${field(t('f.date'), input('due_date', addDays(today(), 7), { type: 'date', required: true }))}
      ${field(t('f.title'), input('title', t('cl.followup_default')))}</form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="bf-form">${t('a.save')}</button>`
  });
});
on('cl-b-followup-do', async (form) => {
  const d = Object.fromEntries(new FormData(form));
  try { const r = await post('/customers/bulk', Object.assign({ ids: ids(), action: 'followup' }, d)); closeAll(); toast(t('cl.followups_set', { n: r.created }), 'ok'); }
  catch (e) { toastErr(e); }
});
on('cl-b-tag', async (el) => {
  const tg = await tags(true);
  menu(el, [{ head: t('cl.tag_add') }, ...tg.map((x) => ({ label: x.name, icon: 'tag', act: 'cl-b-tag-do', attrs: { 'data-tag': x.id, 'data-mode': 'tag' } })),
    'hr', { label: t('cl.tag_new'), icon: 'plus', act: 'cl-b-tag-new' },
    ...(tg.length ? ['hr', { head: t('cl.tag_remove') }, ...tg.map((x) => ({ label: x.name, icon: 'x', act: 'cl-b-tag-do', attrs: { 'data-tag': x.id, 'data-mode': 'untag' } }))] : [])]);
});
on('cl-b-tag-do', async (el) => {
  try { await post('/customers/bulk', { ids: ids(), action: el.dataset.mode, tag_id: el.dataset.tag }); toast(t('a.saved'), 'ok'); fetchRows(true); }
  catch (e) { toastErr(e); }
});
on('cl-b-tag-new', async () => {
  const { promptDialog } = await import('../core/ui.js');
  const name = await promptDialog({ title: t('cl.tag_new'), label: t('f.name'), required: true });
  if (!name) return;
  try { const tag = await post('/tags', { name }); await tags(true); await post('/customers/bulk', { ids: ids(), action: 'tag', tag_id: tag.id }); toast(t('a.saved'), 'ok'); fetchRows(true); }
  catch (e) { toastErr(e); }
});
on('cl-b-campaign', () => {
  try { sessionStorage.setItem('vm_campaign_ids', JSON.stringify(ids())); } catch (_) { /* ignore */ }
  navigate('/kampagnen?new=selection');
});
on('cl-b-export', async () => {
  try {
    const r = await fetch('/api/customers/bulk', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids(), action: 'export' }) });
    if (!r.ok) throw Object.assign(new Error('x'), { code: (await r.json().catch(() => ({}))).error || 'http_' + r.status });
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'auswahl.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(t('cl.exported'), 'ok');
  } catch (e) { toastErr(e); }
});
on('cl-export-all', async () => {
  try { await download('/export.csv', 'kunden.csv'); toast(t('cl.exported'), 'ok'); } catch (e) { toastErr(e); }
});
