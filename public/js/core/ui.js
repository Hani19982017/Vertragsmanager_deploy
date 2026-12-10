/* Component library — build once, use everywhere (spec section 8). */
import { html, raw, join, esc, $, on, mount } from './dom.js';
import { icon, SECTOR_ICON } from './icons.js';
import { t, has } from './i18n.js';
import { initials, avClass, urgency } from './format.js';

export const SERVICES = ['electricity', 'gas', 'internet', 'mobile', 'kfz', 'health', 'liability', 'home', 'legal', 'other'];
export const SECTOR_OF = { electricity: 'energy', gas: 'energy', internet: 'telecom', mobile: 'telecom', kfz: 'insurance',
  health: 'insurance', liability: 'insurance', home: 'insurance', legal: 'insurance', other: 'other' };

// ---------- atoms ----------
export const ico = (n, c) => raw(icon(n, c));
export function btn(label, o) {
  const x = o || {};
  const attrs = Object.entries(x.attrs || {}).map(([k, v]) => ' ' + k + '="' + esc(v) + '"').join('');
  return html`<button type="${x.type || 'button'}" class="btn ${x.cls || ''}"${x.act ? raw(' data-act="' + esc(x.act) + '"') : ''}${raw(attrs)}${x.disabled ? raw(' disabled') : ''}${x.title ? raw(' title="' + esc(x.title) + '"') : ''}>${x.icon ? ico(x.icon) : ''}${label ? html`<span>${label}</span>` : ''}</button>`;
}
export const badge = (text, tone, ic) => html`<span class="badge ${tone || ''}">${ic ? ico(ic) : ''}${text}</span>`;
export function avatar(name, size, seed) {
  return html`<span class="av ${size || ''} ${avClass(seed || name)}">${initials(name)}</span>`;
}
export const svc = (s) => t('svc.' + (s || 'other'));
export const sectorOf = (s) => SECTOR_OF[s] || 'other';
export function sectorIcon(sector, size) {
  const s = sector || 'other';
  return html`<span class="sector-ico ${s}" ${size ? raw('style="width:' + size + 'px;height:' + size + 'px"') : ''}>${ico(SECTOR_ICON[s] || 'box')}</span>`;
}
export const sectorBadge = (s) => html`<span class="badge ${s || 'other'}">${ico(SECTOR_ICON[s || 'other'])}${t('sector.' + (s || 'other'))}</span>`;
export const sectorDots = (list) => html`<span class="sectors">${join(list || [], (s) => html`<i class="${s}" data-tip="${t('sector.' + s)}">${ico(SECTOR_ICON[s])}</i>`)}</span>`;
const ST_TONE = { active: '', renewal_due: 'warning', contacted: 'info', renewed: 'success', lost: 'danger', cancelled_early: '', expired: '' };
export const statusBadge = (s) => badge(t('st.' + s), ST_TONE[s] || '', null);
const SUB_TONE = { submitted: 'warning', review: 'info', confirmed: 'success', rejected: 'danger' };
export const subBadge = (s) => badge(t('sub.' + s), SUB_TONE[s] || '', s === 'confirmed' ? 'check' : s === 'rejected' ? 'x' : 'clock');
export function urgBox(days) {
  if (days === null || days === undefined) return html`<span class="urg grey"><b>—</b></span>`;
  const u = urgency(days);
  return html`<span class="urg ${u}"><b class="tnum">${u === 'past' ? '−' + Math.abs(days) : days}</b><small>${t(u === 'past' ? 'u.over' : 'u.days')}</small></span>`;
}
export const daysChip = (d) => html`<span class="days-chip ${urgency(d)}">${d === null || d === undefined ? '—' : d < 0 ? t('u.overdue', { n: Math.abs(d) }) : t('u.in_days', { n: d })}</span>`;

/** Readable text for an API error code. */
export function errMsg(e) {
  const code = e && (e.code || e.message) ? (e.code || e.message) : String(e || 'error');
  return has('err.' + code) ? t('err.' + code) : t('err.generic') + (code && code !== 'error' ? ' (' + code + ')' : '');
}

// ---------- states ----------
export function empty(o) {
  const x = o || {};
  return html`<div class="empty ${x.compact ? 'compact' : ''}"><div class="art ${x.tone || ''}">${ico(x.icon || 'inbox')}</div>
    ${x.title ? html`<b>${x.title}</b>` : ''}${x.text ? html`<p>${x.text}</p>` : ''}
    ${x.action ? btn(x.action.label, { cls: (x.action.cls || 'primary') + ' sm', icon: x.action.icon, act: x.action.act, attrs: x.action.attrs }) : ''}</div>`;
}
export function skeleton(rows, kind) {
  const n = rows || 5;
  if (kind === 'cards') return html`<div class="kpis">${join(Array.from({ length: n }), () => html`<div class="kpi"><div class="skel skel-line" style="width:60%"></div><div class="skel" style="height:30px;width:40%;margin-top:14px"></div><div class="skel skel-line" style="width:50%;margin-top:auto"></div></div>`)}</div>`;
  return html`<div>${join(Array.from({ length: n }), (_, i) => html`<div class="skel-row"><div class="skel" style="width:40px;height:40px;border-radius:10px"></div><div style="flex:1"><div class="skel skel-line" style="width:${40 + (i * 13) % 35}%"></div><div class="skel skel-line" style="width:${25 + (i * 7) % 30}%"></div></div></div>`)}</div>`;
}
export function errorBox(e, retryAct) {
  return html`<div class="errorbox"><div class="art">${ico('alertCircle')}</div><b>${t('state.error_title')}</b>
    <p>${errMsg(e)}</p>${retryAct ? btn(t('state.retry'), { cls: 'sm', icon: 'refresh', act: retryAct }) : ''}</div>`;
}
/** Renders async content into a container: skeleton → content | error with retry. */
export async function load(el, fn, opts) {
  if (!el) return;
  const o = opts || {};
  if (!o.silent) mount(el, o.skeleton || skeleton(o.rows || 4, o.kind));
  try { mount(el, await fn()); if (o.after) o.after(el); }
  catch (e) {
    if (e && e.status === 401) return;
    const key = 'retry_' + Math.random().toString(36).slice(2, 8);
    on(key, () => load(el, fn, opts));
    mount(el, errorBox(e, key));
  }
}

// ---------- fields ----------
export function field(label, control, o) {
  const x = o || {};
  return html`<div class="field ${x.cls || ''}">${label ? html`<label${x.for ? raw(' for="' + esc(x.for) + '"') : ''}>${label}${x.extra || ''}</label>` : ''}${control}${x.hint ? html`<span class="hint">${x.hint}</span>` : ''}</div>`;
}
export function input(name, value, o) {
  const x = o || {};
  const a = [];
  if (x.type) a.push('type="' + esc(x.type) + '"');
  if (x.dir) a.push('dir="' + esc(x.dir) + '"');
  if (x.placeholder) a.push('placeholder="' + esc(x.placeholder) + '"');
  if (x.required) a.push('required');
  if (x.id) a.push('id="' + esc(x.id) + '"');
  if (x.list) a.push('list="' + esc(x.list) + '"');
  if (x.min !== undefined) a.push('min="' + esc(x.min) + '"');
  if (x.max !== undefined) a.push('max="' + esc(x.max) + '"');
  if (x.autocomplete) a.push('autocomplete="' + esc(x.autocomplete) + '"');
  if (x.inputmode) a.push('inputmode="' + esc(x.inputmode) + '"');
  if (x.input) a.push('data-input="' + esc(x.input) + '"');
  if (x.change) a.push('data-change="' + esc(x.change) + '"');
  if (x.readonly) a.push('readonly');
  return raw('<input class="input ' + esc(x.cls || '') + '" name="' + esc(name) + '" value="' + esc(value == null ? '' : value) + '" ' + a.join(' ') + '>');
}
export function select(name, options, value, o) {
  const x = o || {};
  return raw('<select class="select ' + esc(x.cls || '') + '" name="' + esc(name) + '"' + (x.change ? ' data-change="' + esc(x.change) + '"' : '') +
    (x.id ? ' id="' + esc(x.id) + '"' : '') + '>' +
    options.map((op) => { const [v, l] = Array.isArray(op) ? op : [op, op];
      return '<option value="' + esc(v) + '"' + (String(v) === String(value == null ? '' : value) ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select>');
}
export function textarea(name, value, o) {
  const x = o || {};
  return raw('<textarea class="textarea" name="' + esc(name) + '" rows="' + (x.rows || 4) + '"' + (x.placeholder ? ' placeholder="' + esc(x.placeholder) + '"' : '') +
    (x.dir ? ' dir="' + esc(x.dir) + '"' : '') + (x.input ? ' data-input="' + esc(x.input) + '"' : '') + '>' + esc(value == null ? '' : value) + '</textarea>');
}
export function toggleRow(name, checked, title, sub, o) {
  const x = o || {};
  return html`<label class="toggle-row"><span><b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</span>
    <span class="toggle"><input type="checkbox" name="${name}" ${checked ? raw('checked') : ''} ${x.change ? raw('data-change="' + esc(x.change) + '"') : ''} ${x.disabled ? raw('disabled') : ''}></span></label>`;
}
export const svcOptions = (list) => (list || SERVICES).map((s) => [s, svc(s)]);

// ---------- overlays ----------
const stack = [];
function topClose(e) {
  if (e.key !== 'Escape' || !stack.length) return;
  const top = stack[stack.length - 1];
  if (top.dismissable !== false) top.close();
}
document.addEventListener('keydown', topClose);

/** Opens a modal. Returns { el, close, body, set }. */
export function modal(o) {
  const x = o || {};
  const ov = document.createElement('div');
  ov.className = 'overlay' + (x.top ? ' top' : '');
  ov.innerHTML = String(html`<div class="modal ${x.size || ''}" role="dialog" aria-modal="true">
    ${x.title ? html`<div class="modal-head"><div class="grow"><h3>${x.title}</h3>${x.sub ? html`<p>${x.sub}</p>` : ''}</div>
      <button class="btn ghost icon sm x" data-modal-close aria-label="${t('a.close')}">${ico('x')}</button></div>` : ''}
    <div class="modal-body">${x.body || ''}</div>${x.foot ? html`<div class="modal-foot">${x.foot}</div>` : ''}</div>`);
  document.body.appendChild(ov);
  const entry = { el: ov, dismissable: x.dismissable, close: () => close(entry) };
  function close(en) {
    const i = stack.indexOf(en);
    if (i >= 0) stack.splice(i, 1);
    ov.remove();
    if (x.onClose) x.onClose();
  }
  ov.addEventListener('mousedown', (e) => { if (e.target === ov && x.dismissable !== false) entry.close(); });
  ov.addEventListener('click', (e) => { if (e.target.closest('[data-modal-close]')) { e.preventDefault(); entry.close(); } });
  stack.push(entry);
  const f = ov.querySelector('[autofocus],input:not([type=hidden]):not([readonly]),select,textarea');
  if (f && x.focus !== false) setTimeout(() => f.focus(), 30);
  entry.body = ov.querySelector('.modal-body');
  entry.set = (content) => mount(entry.body, content);
  return entry;
}
export function closeAll() { while (stack.length) stack[stack.length - 1].close(); }

export function drawer(o) {
  const x = o || {};
  const ov = document.createElement('div');
  ov.className = 'drawer-ov';
  const d = document.createElement('aside');
  d.className = 'drawer' + (x.wide ? ' wide' : '');
  d.setAttribute('role', 'dialog');
  d.innerHTML = String(html`<div class="drawer-head"><div class="grow"><h3>${x.title || ''}</h3>${x.sub ? html`<div class="muted f13">${x.sub}</div>` : ''}</div>
    ${x.headActions || ''}<button class="btn ghost icon sm" data-modal-close aria-label="${t('a.close')}">${ico('x')}</button></div>
    <div class="drawer-body">${x.body || ''}</div>${x.foot ? html`<div class="drawer-foot">${x.foot}</div>` : ''}`);
  document.body.appendChild(ov); document.body.appendChild(d);
  const entry = { el: d, close: () => { const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1); ov.remove(); d.remove(); if (x.onClose) x.onClose(); } };
  ov.addEventListener('click', () => entry.close());
  d.addEventListener('click', (e) => { if (e.target.closest('[data-modal-close]')) { e.preventDefault(); entry.close(); } });
  stack.push(entry);
  entry.body = d.querySelector('.drawer-body');
  entry.set = (content) => mount(entry.body, content);
  return entry;
}

/** Confirmation dialog → Promise<boolean>. Typed confirmation for irreversible actions. */
export function confirmDialog(o) {
  const x = o || {};
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: x.title, size: x.size || '', top: true,
      body: html`${x.text ? html`<p class="sec">${x.text}</p>` : ''}${x.html || ''}
        ${x.typed ? html`<div class="field mt4"><label>${t('confirm.type', { word: x.typed })}</label><input class="input" data-typed autocomplete="off" dir="auto"></div>` : ''}`,
      foot: html`<button class="btn" data-modal-close>${x.cancel || t('a.cancel')}</button>
        <button class="btn ${x.danger ? 'danger' : 'primary'}" data-confirm ${x.typed ? raw('disabled') : ''}>${x.ok || t('a.confirm')}</button>`,
      onClose: () => { if (!done) resolve(false); }
    });
    const okBtn = m.el.querySelector('[data-confirm]');
    const typed = m.el.querySelector('[data-typed]');
    if (typed) typed.addEventListener('input', () => { okBtn.disabled = typed.value.trim().toLowerCase() !== String(x.typed).toLowerCase(); });
    okBtn.addEventListener('click', () => { done = true; m.close(); resolve(true); });
  });
}
/** Single-value prompt → Promise<string|null>. */
export function promptDialog(o) {
  const x = o || {};
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: x.title, top: true,
      body: html`${x.text ? html`<p class="sec mb3">${x.text}</p>` : ''}${field(x.label || '', x.multiline
        ? textarea('v', x.value || '', { rows: 4, placeholder: x.placeholder })
        : input('v', x.value || '', { placeholder: x.placeholder, type: x.type || 'text', dir: x.dir }))}`,
      foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" data-ok>${x.ok || t('a.save')}</button>`,
      onClose: () => { if (!done) resolve(null); }
    });
    const el = m.el.querySelector('[name=v]');
    const submit = () => {
      const v = el.value.trim();
      if (x.required && !v) { el.classList.add('bad'); el.focus(); return; }
      done = true; m.close(); resolve(v);
    };
    m.el.querySelector('[data-ok]').addEventListener('click', submit);
    if (!x.multiline) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  });
}

// ---------- toast ----------
let toastBox = null;
export function toast(msg, type, o) {
  if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'toasts'; toastBox.setAttribute('role', 'status'); document.body.appendChild(toastBox); }
  const x = o || {};
  const el = document.createElement('div');
  const tp = type || 'ok';
  el.className = 'toast ' + tp;
  el.innerHTML = icon(tp === 'err' ? 'alertCircle' : tp === 'info' ? 'info' : 'checkCircle') + '<span>' + esc(msg) + '</span>' +
    (x.action ? '<button class="t-act">' + esc(x.action.label) + '</button>' : '');
  if (x.action) el.querySelector('.t-act').addEventListener('click', () => { x.action.fn(); el.remove(); });
  toastBox.appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, x.ms || (x.action ? 6000 : 3200));
}
export const toastErr = (e) => toast(errMsg(e), 'err');

// ---------- dropdown menu ----------
let openMenu = null;
export function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
window.addEventListener('resize', closeMenu);
/** items: [{label, icon, act, attrs, danger}] | 'hr' | {head} ; or custom content */
export function menu(anchor, items, o) {
  closeMenu();
  const x = o || {};
  const m = document.createElement('div');
  m.className = 'menu ' + (x.cls || '');
  m.innerHTML = x.content ? String(x.content) : items.map((it) => {
    if (it === 'hr') return '<hr>';
    if (it.head) return '<div class="m-head">' + esc(it.head) + '</div>';
    const attrs = Object.entries(it.attrs || {}).map(([k, v]) => ' ' + k + '="' + esc(v) + '"').join('');
    return '<button class="' + (it.danger ? 'danger' : '') + '" data-act="' + esc(it.act) + '"' + attrs + '>' + (it.icon ? icon(it.icon) : '') + '<span>' + esc(it.label) + '</span></button>';
  }).join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const rtl = document.documentElement.dir === 'rtl';
  const w = m.offsetWidth, h = m.offsetHeight;
  let left = rtl ? r.left : r.right - w;
  if (x.alignStart) left = rtl ? r.right - w : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
  m.style.left = left + 'px'; m.style.top = top + 'px';
  m.addEventListener('click', (e) => { if (e.target.closest('[data-act]') && !x.keepOpen) setTimeout(closeMenu, 0); });
  openMenu = m;
  return m;
}

// ---------- chart tooltip ----------
let tip = null;
export function showTip(e, content) {
  if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip'; document.body.appendChild(tip); }
  tip.innerHTML = String(content);
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);
  const y = Math.min(e.clientY + 14, window.innerHeight - tip.offsetHeight - 10);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
  tip.classList.add('show');
}
export function hideTip() { if (tip) tip.classList.remove('show'); }

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast(t('a.copied'), 'ok'); }
  catch (_) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(t('a.copied'), 'ok'); } catch (__) { /* ignore */ }
    ta.remove();
  }
}
export { $ };
