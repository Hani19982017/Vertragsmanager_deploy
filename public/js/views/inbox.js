/* Posteingang — shared team inbox with threads, assignment, internal notes and a suggestion queue (spec 5.5). Never files anything automatically. */
import { html, raw, join, mount, on, $, $$, formData, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, team } from '../core/state.js';
import { get, post, patch, del } from '../core/api.js';
import { navigate, setQuery } from '../core/router.js';
import { ico, btn, empty, errorBox, skeleton, menu, modal, field, input, select, textarea, toast, toastErr, avatar, badge, closeAll, promptDialog, confirmDialog, errMsg } from '../core/ui.js';
import { fmtDateTime, smartTime, fmtBytes } from '../core/format.js';
import { fullName, onChange } from './contact.js';
import { openDoc } from './docview.js';

const BOXES = [['inbox', 'inbox'], ['unread', 'dot'], ['starred', 'star'], ['mine', 'user'], ['unassigned', 'users'], ['sent', 'send'], ['archived', 'archive']];
const KIND = { confirmation: ['checkCircle', 'success'], rejection: ['x', 'danger'], price_increase: ['trendUp', 'warning'], cancellation: ['archive', 'info'], contract: ['file', 'accent'], document: ['paperclip', 'accent'] };
let st = null, off = null, timer = null;

export async function render(root, ctx) {
  const q = ctx.query;
  st = { box: q.box || 'inbox', q: '', thread: q.thread || null, account: null, threads: [], msgs: null, sugg: [] };
  if (q.mail) toast(t('ib.oauth_' + q.mail) !== 'ib.oauth_' + q.mail ? t('ib.oauth_' + q.mail) : t('err.mail_error'), q.mail === 'connected' ? 'ok' : 'err');
  mount(root, html`<div class="page-head"><div><h1>${t('nav.inbox')}</h1><div class="sub" id="ib-sub">&nbsp;</div></div><div class="row gap2" id="ib-head-acts"></div></div><div id="ib-root">${skeleton(6)}</div>`);
  let acc;
  try { acc = await get('/inbox/account'); }
  catch (e) { mount($('#ib-root'), html`<div class="card">${errorBox(e, 'reload-view')}</div>`); return; }
  st.account = acc.account; st.oauth = acc.oauth;
  if (!st.account) return connectScreen();
  paintShell();
  if (off) off();
  off = onChange((w) => { if (w === 'contract' || w === 'suggestion') { loadSugg(); } });
  loadSugg(); loadThreads();
  sync(true);
  clearInterval(timer);
  timer = setInterval(() => { if (document.visibilityState === 'visible') sync(true); }, 180000);
}
export function destroy() { clearInterval(timer); timer = null; if (off) { off(); off = null; } }

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------
const canManage = () => can('integrations.manage') || can('settings.tenant');
async function connectScreen() {
  mount($('#ib-sub'), t('ib.not_connected'));
  if (!canManage()) {
    mount($('#ib-root'), html`<div class="card">${empty({ icon: 'inbox', tone: 'accent', title: t('ib.nc_title'), text: t('ib.nc_agent') })}</div>`);
    return;
  }
  const presets = await get('/inbox/presets').catch(() => ({}));
  st.presets = presets;
  mount($('#ib-root'), html`<div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);align-items:start">
    <section class="card pad"><div class="empty" style="padding:8px 0 16px;align-items:flex-start;text-align:start"><div class="art accent">${ico('inbox')}</div>
      <b>${t('ib.nc_title')}</b><p>${t('ib.nc_text')}</p></div>
      <div class="col gap2">
        <a class="btn lg ${st.oauth.google ? '' : 'disabled'}" href="${st.oauth.google ? '/api/inbox/oauth/google/start' : '#'}">${ico('mail')}${t('ib.google')}</a>
        <a class="btn lg ${st.oauth.microsoft ? '' : 'disabled'}" href="${st.oauth.microsoft ? '/api/inbox/oauth/microsoft/start' : '#'}">${ico('mail')}${t('ib.microsoft')}</a>
        ${!st.oauth.google && !st.oauth.microsoft ? html`<p class="f12 muted">${t('ib.oauth_off')}</p>` : html`<p class="f12 muted">${t('ib.oauth_hint')}</p>`}
      </div></section>
    <section class="card pad"><h3 class="f16 mb3">${t('ib.imap')}</h3><p class="f13 sec mb4">${t('ib.imap_t')}</p>
      <form id="ib-conn" data-submit="ib-connect" autocomplete="off"><div class="form-grid">
        ${field(t('ib.preset'), select('preset', [['', t('ib.custom')], ...Object.keys(presets).map((k) => [k, k])], '', { change: 'ib-preset' }), { cls: 'span2' })}
        ${field(t('f.email'), input('email', '', { type: 'email', required: true, dir: 'ltr', autocomplete: 'off' }), { cls: 'span2' })}
        ${field(t('ib.app_password'), input('password', '', { type: 'password', required: true, dir: 'ltr', autocomplete: 'new-password' }), { cls: 'span2', hint: t('ib.app_password_t') })}
        ${field('IMAP-Server', input('imap_host', '', { dir: 'ltr', required: true, placeholder: 'imap.example.de' }))}
        ${field('IMAP-Port', input('imap_port', '993', { type: 'number', dir: 'ltr' }))}
        ${field('SMTP-Server', input('smtp_host', '', { dir: 'ltr', placeholder: 'smtp.example.de' }))}
        ${field('SMTP-Port', input('smtp_port', '465', { type: 'number', dir: 'ltr' }))}
      </div>
      <div id="ib-conn-msg" class="mt3"></div>
      <div class="row gap2 mt4"><button type="button" class="btn" data-act="ib-test">${ico('zap')}${t('ib.test')}</button>
        <button type="submit" class="btn primary">${ico('check')}${t('ib.connect')}</button></div>
      <p class="f12 muted mt3">${ico('lock', 'sm')} ${t('ib.encrypted')}</p></form></section></div>`);
}
on('ib-preset', (el) => {
  const p = st.presets[el.value]; if (!p) return;
  const f = $('#ib-conn');
  f.querySelector('[name=imap_host]').value = p[0]; f.querySelector('[name=imap_port]').value = p[1];
  f.querySelector('[name=smtp_host]').value = p[2]; f.querySelector('[name=smtp_port]').value = p[3];
});
function connMsg(kind, text) { mount($('#ib-conn-msg'), html`<div class="extract-status ${kind}">${ico(kind === 'ok' ? 'checkCircle' : kind === 'run' ? 'clock' : 'alertCircle')}<span>${text}</span></div>`); }
on('ib-test', async () => {
  const d = formData($('#ib-conn'));
  connMsg('run', t('ib.testing'));
  try {
    const r = await post('/inbox/test', d);
    if (r.ok) connMsg('ok', t('ib.test_ok')); else connMsg('err', t('ib.err_' + (r.stage || 'imap')) + ' ' + errMsg({ code: r.error }));
  } catch (e) { connMsg('err', errMsg(e)); }
});
on('ib-connect', async (form) => {
  const d = formData(form);
  connMsg('run', t('ib.testing'));
  try { await post('/inbox/connect', d); toast(t('ib.connected'), 'ok'); render($('#view'), { query: {} }); }
  catch (e) { connMsg('err', (e.data && e.data.stage ? t('ib.err_' + e.data.stage) + ' ' : '') + errMsg(e)); }
});

// ---------------------------------------------------------------------------
// Shell: suggestion queue on top, then folders · threads · thread view
// ---------------------------------------------------------------------------
function paintShell() {
  const a = st.account;
  mount($('#ib-sub'), html`<bdi class="ltr">${a.email}</bdi>${a.last_error ? html` · <span style="color:var(--danger-tx)">${t('ib.sync_error')}</span>` : a.last_sync_at ? ' · ' + t('ib.synced', { when: smartTime(a.last_sync_at) }) : ''}`);
  mount($('#ib-head-acts'), html`${btn(t('ib.sync'), { icon: 'refresh', act: 'ib-sync', cls: 'sm', attrs: { id: 'ib-sync-btn' } })}
    ${btn(t('ib.compose'), { icon: 'edit', act: 'ib-new', cls: 'sm primary' })}
    ${canManage() ? html`<button class="btn sm icon" data-act="ib-settings" aria-label="${t('nav.settings')}">${ico('settings')}</button>` : ''}`);
  mount($('#ib-root'), html`<div id="ib-sugg"></div>
    <div class="inbox">
      <nav class="ib-folders" id="ib-folders"></nav>
      <div class="ib-list"><div class="ibl-head"><div class="input-icon">${ico('search')}<input class="input" placeholder="${t('ib.search')}" data-input="ib-q" dir="auto"></div></div>
        <div class="ibl-scroll" id="ib-threads">${skeleton(6)}</div></div>
      <div class="ib-view" id="ib-view">${empty({ icon: 'mail', title: t('ib.pick'), text: t('ib.pick_t') })}</div>
    </div>`);
  folders();
}
function folders() {
  const unread = st.threads.filter((x) => x.unread).length;
  mount($('#ib-folders'), html`${join(BOXES, ([k, i]) => html`<button class="${st.box === k ? 'on' : ''}" data-act="ib-box" data-k="${k}">${ico(i)}${t('ib.box_' + k)}${k === 'inbox' && unread && st.box === 'inbox' ? html`<span class="n">${unread}</span>` : ''}</button>`)}
    <button class="${st.box === 'suggestions' ? 'on' : ''}" data-act="ib-box" data-k="suggestions" style="margin-top:8px">${ico('sparkles')}${t('ib.box_suggestions')}${st.sugg.length ? html`<span class="n" style="color:var(--accent-tx)">${st.sugg.length}</span>` : ''}</button>`);
}
on('ib-box', (el) => { st.box = el.dataset.k; st.thread = null; setQuery({ box: st.box === 'inbox' ? null : st.box, thread: null }); folders(); if (st.box === 'suggestions') suggList(); else loadThreads(); });
const qSoon = debounce(() => loadThreads(), 280);
on('ib-q', (el) => { st.q = el.value.trim(); qSoon(); });
on('ib-settings', (el) => menu(el, [{ head: st.account.email }, { label: t('ib.disconnect'), icon: 'x', act: 'ib-disconnect', danger: true }]));
on('ib-disconnect', async () => {
  if (!(await confirmDialog({ title: t('ib.disconnect'), text: t('ib.disconnect_t'), ok: t('ib.disconnect'), danger: true }))) return;
  try { await del('/inbox/connect'); toast(t('a.saved'), 'ok'); render($('#view'), { query: {} }); } catch (e) { toastErr(e); }
});

async function sync(quiet) {
  const b = $('#ib-sync-btn');
  if (b) { b.disabled = true; b.querySelector('svg').style.animation = 'spin 1s linear infinite'; }
  try {
    const r = await post('/inbox/sync');
    if (!quiet || r.imported) toast(r.imported ? t('ib.new_mail', { n: r.imported }) : t('ib.no_new'), r.imported ? 'ok' : 'info');
    if (r.imported) { loadThreads(true); loadSugg(); }
    st.account.last_sync_at = new Date().toISOString(); st.account.last_error = null;
  } catch (e) { if (!quiet) toastErr(e); if (st && st.account) st.account.last_error = e.code; }
  if (st && st.account && $('#ib-sub')) paintShellSub();
  if (b) { b.disabled = false; b.querySelector('svg').style.animation = ''; }
}
function paintShellSub() {
  const a = st.account;
  mount($('#ib-sub'), html`<bdi class="ltr">${a.email}</bdi>${a.last_error ? html` · <span style="color:var(--danger-tx)">${t('ib.sync_error')}: ${errMsg({ code: a.last_error })}</span>` : a.last_sync_at ? ' · ' + t('ib.synced', { when: smartTime(a.last_sync_at) }) : ''}`);
}
on('ib-sync', () => sync(false));

async function loadThreads(silent) {
  const box = $('#ib-threads'); if (!box) return;
  if (!silent) mount(box, skeleton(6));
  try {
    st.threads = await get('/inbox/threads?box=' + st.box + (st.q ? '&q=' + encodeURIComponent(st.q) : ''));
    folders();
    if (!st.threads.length) {
      mount(box, empty({ icon: st.q ? 'search' : 'inbox', tone: st.q ? '' : 'good', title: st.q ? t('ib.none_q') : t('ib.empty_' + st.box) !== 'ib.empty_' + st.box ? t('ib.empty_' + st.box) : t('ib.empty'), compact: true }));
      return;
    }
    mount(box, join(st.threads, threadRow));
    if (st.thread) openThread(st.thread, true);
  } catch (e) { mount(box, errorBox(e, 'ib-reload')); }
}
on('ib-reload', () => loadThreads());
function threadRow(x) {
  const k = KIND[x.classification];
  return html`<button class="thread ${x.unread ? 'unread' : ''} ${st.thread === x.thread ? 'on' : ''}" data-act="ib-open" data-k="${x.thread}">
    <div class="th-top"><span class="th-from">${x.folder === 'sent' ? t('ib.to') + ' ' + (x.to_email || '') : (x.from_name || x.from_email)}</span>
      ${x.count > 1 ? html`<span class="badge">${x.count}</span>` : ''}${x.is_starred ? html`<span style="color:#f5a524">${ico('star', 'sm')}</span>` : ''}<span class="th-time">${smartTime(x.received_at)}</span></div>
    <div class="th-sub">${x.has_attachment ? ico('paperclip', 'sm') : ''} ${x.subject || t('ib.no_subject')}</div>
    <div class="th-snip">${x.snippet || ''}</div>
    ${k || x.first_name || x.assigned_name ? html`<div class="th-tags">${k ? badge(t('ib.k_' + x.classification), k[1], k[0]) : ''}${x.first_name ? badge(fullName(x), 'outline', 'user') : ''}${x.assigned_name ? badge(x.assigned_name, 'violet', 'handover') : ''}</div>` : ''}
  </button>`;
}
on('ib-open', (el) => { $$('#ib-threads .thread').forEach((b) => b.classList.toggle('on', b === el)); el.classList.remove('unread'); openThread(el.dataset.k); });

async function openThread(key, silent) {
  st.thread = key;
  setQuery({ thread: key });
  const v = $('#ib-view'); if (!v) return;
  if (!silent) mount(v, html`<div style="padding:18px">${skeleton(5)}</div>`);
  try { st.msgs = await get('/inbox/thread/' + encodeURIComponent(key)); }
  catch (e) { mount(v, errorBox(e)); return; }
  const m0 = st.msgs[0], last = st.msgs[st.msgs.length - 1];
  const starred = st.msgs.some((m) => m.is_starred);
  const k = KIND[m0.classification];
  const note = st.msgs.map((m) => m.internal_note).filter(Boolean).pop();
  mount(v, html`<div class="ibv-head"><h3>${m0.subject || t('ib.no_subject')}</h3>
      <div class="row gap1 wrap">
        <button class="btn sm" data-act="ib-reply" data-mode="reply">${ico('reply')}${t('ib.reply')}</button>
        <button class="btn sm" data-act="ib-reply" data-mode="reply_all">${ico('replyAll')}<span class="hide-sm">${t('ib.reply_all')}</span></button>
        <button class="btn sm" data-act="ib-reply" data-mode="forward">${ico('forward')}<span class="hide-sm">${t('ib.forward')}</span></button>
        <button class="btn sm icon" data-act="ib-star" data-tip="${t('ib.star')}" aria-label="${t('ib.star')}" style="${starred ? 'color:#f5a524' : ''}">${ico('star')}</button>
        <button class="btn sm icon" data-act="ib-archive" data-tip="${t('ib.archive')}" aria-label="${t('ib.archive')}">${ico('archive')}</button>
        <button class="btn sm icon" data-act="ib-more" aria-label="${t('cr.more')}">${ico('more')}</button>
      </div>
      <div class="row gap1 wrap" style="flex-basis:100%">${k ? badge(t('ib.k_' + m0.classification), k[1], k[0]) : ''}${m0.provider_name ? badge(m0.provider_name, 'outline') : ''}
        ${m0.customer_id ? html`<a class="badge accent" href="/kunden/${m0.customer_id}" data-nav>${ico('user')}${fullName(m0)}</a>` : html`<button class="badge warning" data-act="ib-match">${ico('user')}${t('ib.no_customer')}</button>`}
        ${m0.assigned_name ? badge(t('ib.assigned_to', { name: m0.assigned_name }), 'violet', 'handover') : ''}
        ${m0.classification === 'price_increase' && m0.provider_name ? html`<a class="badge danger" href="/chancen?b=price&provider=${encodeURIComponent(m0.provider_name)}" data-nav>${ico('trendUp')}${t('ib.to_opps')}</a>` : ''}</div></div>
    <div class="ibv-scroll">
      ${note ? html`<div class="note-box">${ico('lock', 'sm')} <b>${t('ib.internal')}</b> ${note}</div>` : ''}
      ${join(st.msgs, (m) => html`<article class="msg ${m.folder === 'sent' ? 'out' : ''}">
        <div class="msg-h">${avatar(m.from_name || m.from_email, 'sm')}<div class="who"><b>${m.folder === 'sent' ? (m.sent_by_name || m.from_name || '') : (m.from_name || m.from_email)}</b>
          <span class="muted f12"><bdi class="ltr">${m.from_email}</bdi> → <bdi class="ltr">${m.to_email || ''}</bdi>${m.cc ? html` · cc <bdi class="ltr">${m.cc}</bdi>` : ''}</span></div>
          <span class="f12 muted">${fmtDateTime(m.received_at)}</span></div>
        <div class="msg-b" dir="auto">${m.body_text || m.snippet || ''}</div>
        ${(m.attachments || []).length ? html`<div class="msg-att">${join(m.attachments, (a) => html`<span class="att">${ico('paperclip', 'sm')}<span class="trunc" style="max-width:220px">${a.name}</span><span class="muted f12">${fmtBytes(a.size)}</span>
          ${a.document_id ? html`<button class="btn xs ghost" data-act="ib-att-open" data-id="${a.document_id}">${t('ib.open')}</button>
            ${can('contracts.create') ? html`<button class="btn xs soft" data-act="ib-att-archive" data-id="${a.document_id}" data-m="${m.id}">${ico('filePlus')}${t('ib.as_contract')}</button>` : ''}` : ''}</span>`)}</div>` : ''}
      </article>`)}
      <div id="ib-compose"></div>
    </div>`);
  st.last = last;
  loadThreadsSoft();
}
const loadThreadsSoft = debounce(async () => {
  try { st.threads = await get('/inbox/threads?box=' + st.box + (st.q ? '&q=' + encodeURIComponent(st.q) : '')); folders(); } catch (_) { /* ignore */ }
}, 600);

const firstId = () => st.msgs[0].id;
on('ib-star', async () => { const on2 = !st.msgs.some((m) => m.is_starred); try { await patch('/inbox/' + firstId(), { is_starred: on2, whole_thread: true }); openThread(st.thread, true); loadThreads(true); } catch (e) { toastErr(e); } });
on('ib-archive', async () => { try { await patch('/inbox/' + firstId(), { state: 'archived', whole_thread: true }); toast(t('ib.archived'), 'ok', { action: { label: t('a.undo'), fn: async () => { await patch('/inbox/' + firstId(), { state: 'new', whole_thread: true }); loadThreads(true); } } }); st.thread = null; mount($('#ib-view'), empty({ icon: 'archive', title: t('ib.archived'), compact: true })); loadThreads(true); } catch (e) { toastErr(e); } });
on('ib-more', (el) => {
  const items = [{ label: t('ib.mark_unread'), icon: 'dot', act: 'ib-unread' }];
  if (canFull('inbox.access')) items.push({ label: t('ib.assign'), icon: 'handover', act: 'ib-assign' });
  items.push({ label: t('ib.note'), icon: 'lock', act: 'ib-note' }, { label: st.msgs[0].customer_id ? t('ib.change_customer') : t('ib.link_customer'), icon: 'user', act: 'ib-match' },
    'hr', { label: t('ib.ignore'), icon: 'x', act: 'ib-ignore', danger: true });
  menu(el, items);
});
on('ib-unread', async () => { try { await patch('/inbox/' + st.last.id, { is_read: false }); toast(t('a.saved'), 'ok'); loadThreads(true); } catch (e) { toastErr(e); } });
on('ib-ignore', async () => { try { await post('/inbox/' + firstId() + '/ignore'); toast(t('ib.ignored'), 'ok'); st.thread = null; loadThreads(); mount($('#ib-view'), empty({ icon: 'mail', title: t('ib.pick'), compact: true })); } catch (e) { toastErr(e); } });
on('ib-assign', async () => {
  const members = (await team()).filter((u) => u.status === 'active');
  modal({
    title: t('ib.assign'), sub: st.msgs[0].subject,
    body: html`<form id="ib-as" data-submit="ib-assign-do" class="form-grid">
      ${field(t('f.assignee'), select('assigned_user_id', [['', t('f.unassigned')], ...members.map((u) => [u.id, u.name])], st.msgs[0].assigned_user_id || ''), { cls: 'span2' })}
      ${field(t('ib.note'), textarea('internal_note', st.msgs[0].internal_note || '', { rows: 3, placeholder: t('ib.note_ph'), dir: 'auto' }), { cls: 'span2', hint: t('ib.note_hint') })}</form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="ib-as">${t('a.save')}</button>`
  });
});
on('ib-assign-do', async (form) => {
  const d = formData(form);
  try { await patch('/inbox/' + firstId(), Object.assign(d, { whole_thread: true, assigned_user_id: d.assigned_user_id || null })); closeAll(); toast(t('a.saved'), 'ok'); openThread(st.thread, true); loadThreads(true); }
  catch (e) { toastErr(e); }
});
on('ib-note', async () => {
  const v = await promptDialog({ title: t('ib.note'), text: t('ib.note_hint'), multiline: true, value: st.msgs[0].internal_note || '', placeholder: t('ib.note_ph') });
  if (v === null) return;
  try { await patch('/inbox/' + firstId(), { internal_note: v, whole_thread: true }); openThread(st.thread, true); } catch (e) { toastErr(e); }
});
on('ib-match', async () => {
  const m = modal({
    title: t('ib.link_customer'), sub: st.msgs[0].from_email,
    body: html`<div class="cust-pick"><div class="input-icon">${ico('search')}<input class="input" id="ib-cq" value="${st.msgs[0].from_name || ''}" data-input="ib-cs" placeholder="${t('ar.search_cust')}" dir="auto"></div><div id="ib-cr"></div></div>
      <p class="f13 sec mt3">${t('ib.link_hint')}</p>`
  });
  const q = m.el.querySelector('#ib-cq'); if (q.value) custSearch(q.value);
});
const custSearch = debounce(async (q) => {
  const box = $('#ib-cr'); if (!box || q.length < 2) return;
  const r = await get('/search?q=' + encodeURIComponent(q)).catch(() => ({ customers: [] }));
  mount(box, r.customers.length ? html`<div class="cust-results" style="position:static;margin-top:6px">${join(r.customers, (u) => html`<button data-act="ib-file" data-id="${u.id}">${avatar(fullName(u), 'sm', u.id)}<span class="grow"><b>${fullName(u)}</b><small class="muted"> ${[u.city, u.email].filter(Boolean).join(' · ')}</small></span></button>`)}</div>` : html`<p class="f13 muted mt2">${t('ar.no_match')}</p>`);
}, 200);
on('ib-cs', (el) => custSearch(el.value.trim()));
on('ib-file', async (el) => {
  try { const r = await post('/inbox/' + firstId() + '/file', { customer_id: el.dataset.id }); closeAll(); toast(t('ib.filed', { n: r.filed }), 'ok'); openThread(st.thread, true); loadThreads(true); }
  catch (e) { toastErr(e); }
});
on('ib-att-open', (el) => openDoc(el.dataset.id));
on('ib-att-archive', async (el) => {
  const m0 = st.msgs[0];
  let cust = null;
  if (m0.customer_id) cust = await get('/customers/' + m0.customer_id).then((r) => r.customer).catch(() => null);
  (await import('./archive.js')).openArchive({ documentId: el.dataset.id, suggestedCustomer: cust, inboxMessageId: el.dataset.m, source: 'email', onSaved: () => { loadThreads(true); loadSugg(); } });
});

// ---------------------------------------------------------------------------
// Compose: reply / reply all / forward / new — with the sender's signature
// ---------------------------------------------------------------------------
on('ib-reply', async (el) => {
  const mode = el.dataset.mode, m = st.last, m0 = st.msgs[0];
  const incoming = st.msgs.filter((x) => x.folder !== 'sent').pop() || m;
  const to = mode === 'forward' ? '' : (incoming.folder === 'sent' ? incoming.to_email : incoming.from_email);
  const cc = mode === 'reply_all' ? [incoming.to_email, incoming.cc].filter(Boolean).join(', ').split(/,\s*/).filter((x) => x && x.toLowerCase() !== st.account.email.toLowerCase() && x !== to).join(', ') : '';
  const subj = (mode === 'forward' ? 'Fwd: ' : 'Re: ') + String(m0.subject || '').replace(/^\s*((re|aw|wg|fw|fwd)\s*:\s*)+/i, '');
  const quote = '\n\n' + t('ib.quote', { date: fmtDateTime(m.received_at), from: m.from_name || m.from_email }) + '\n' + String(m.body_text || m.snippet || '').split('\n').map((l) => '> ' + l).join('\n');
  await compose($('#ib-compose'), { mode, to, cc, subject: subj, text: mode === 'forward' ? '\n\n---------- ' + t('ib.fwd') + ' ----------\n' + (m.body_text || '') : quote, reply_to: m.id });
  $('#ib-compose').scrollIntoView({ behavior: 'smooth', block: 'end' });
});
on('ib-new', async () => {
  const mm = modal({ title: t('ib.compose'), size: 'wide', body: html`<div id="ib-compose-new"></div>` });
  await compose(mm.el.querySelector('#ib-compose-new'), { mode: 'new', to: '', cc: '', subject: '', text: '' });
});
async function compose(box, d) {
  const senders = await get('/settings').then((s) => s.senders || []).catch(() => []);
  mount(box, html`<form class="card pad" id="ib-cf" data-submit="ib-send" style="margin-top:4px">
    <input type="hidden" name="mode" value="${d.mode}"><input type="hidden" name="reply_to" value="${d.reply_to || ''}">
    <div class="form-grid">
      ${senders.length > 1 ? field(t('ib.from'), select('sender_id', senders.map((s) => [s.id, (s.label ? s.label + ' · ' : '') + s.email]), (senders.find((s) => s.is_default) || senders[0]).id), { cls: 'span2' }) : ''}
      ${field(t('ib.to'), input('to', d.to, { dir: 'ltr', required: true, placeholder: 'name@beispiel.de' }))}
      ${field('Cc', input('cc', d.cc, { dir: 'ltr' }))}
      ${field(t('ib.subject'), input('subject', d.subject, { dir: 'auto' }), { cls: 'span2' })}
      ${field(t('ib.message'), textarea('text', d.text, { rows: 10, dir: 'auto' }), { cls: 'span2', hint: t('ib.signature_hint') })}
    </div>
    <div class="row gap2 mt3"><button type="submit" class="btn primary" id="ib-send-btn">${ico('send')}${t('ib.send')}</button>
      ${d.mode !== 'new' ? html`<button type="button" class="btn ghost" data-act="ib-discard">${t('ib.discard')}</button>` : ''}</div></form>`);
  const ta = box.querySelector('textarea'); if (ta) { ta.focus(); ta.setSelectionRange(0, 0); }
}
on('ib-discard', () => mount($('#ib-compose'), ''));
on('ib-send', async (form) => {
  const d = formData(form);
  const b = $('#ib-send-btn'); b.disabled = true;
  try {
    await post('/inbox/send', d);
    toast(t('ib.sent'), 'ok');
    if (d.mode === 'new') closeAll(); else { mount($('#ib-compose'), ''); openThread(st.thread, true); }
    loadThreads(true);
  } catch (e) { b.disabled = false; toastErr(e); }
});

// ---------------------------------------------------------------------------
// Suggestion queue — confirm or ignore, never automatic
// ---------------------------------------------------------------------------
async function loadSugg() {
  try { st.sugg = await get('/suggestions'); } catch (_) { st.sugg = []; }
  if (!$('#ib-sugg')) return;
  folders();
  const top = st.sugg.slice(0, 3);
  mount($('#ib-sugg'), top.length && st.box !== 'suggestions' ? html`<section class="panel sugg-queue"><div class="panel-head"><h3>${ico('sparkles')}${t('ib.sugg_title', { n: st.sugg.length })}</h3>
    <span class="hint">${t('ib.sugg_hint')}</span>${st.sugg.length > 3 ? html`<button class="btn ghost xs end" data-act="ib-box" data-k="suggestions">${t('ib.all')}</button>` : ''}</div>
    ${join(top, suggRow)}</section>` : '');
  if (st.box === 'suggestions') suggList();
}
function suggRow(s) {
  const [icon, tone] = KIND[s.kind] || ['sparkles', 'accent'];
  const p = s.payload || {};
  const bg = { success: 'var(--success-bg);color:var(--success)', danger: 'var(--danger-bg);color:var(--danger)', warning: 'var(--warning-bg);color:#d98200', info: 'var(--info-bg);color:var(--info)', accent: 'var(--accent-bg);color:var(--accent)' }[tone];
  const who = s.first_name ? fullName(s) : null;
  return html`<div class="sugg"><span class="s-ico" style="background:${raw(bg)}">${ico(icon)}</span>
    <div class="grow" style="min-width:0"><b class="trunc" style="display:block">${t('ib.sk_' + s.kind, { provider: p.provider_name || s.contract_provider || '', name: who || t('ib.unknown_customer') })}</b>
      <small class="sec trunc" style="display:block">${s.title || s.mail_subject || s.file_name || ''}${s.source === 'api' ? ' · ' + t('ib.via_api') : ''}</small></div>
    ${s.thread ? html`<button class="btn xs ghost" data-act="ib-sugg-view" data-k="${s.thread}">${t('ib.open')}</button>` : s.document_id ? html`<button class="btn xs ghost" data-act="ib-att-open" data-id="${s.document_id}">${t('ib.open')}</button>` : ''}
    ${s.kind === 'price_increase' && (p.provider_name || s.contract_provider) ? html`<a class="btn xs" href="/chancen?b=price&provider=${encodeURIComponent(p.provider_name || s.contract_provider)}" data-nav>${ico('trendUp')}${t('ib.to_opps')}</a>` : ''}
    ${can('contracts.change.status') ? html`<button class="btn xs primary" data-act="ib-sugg-ok" data-id="${s.id}">${ico('check')}${t(s.kind === 'contract' || s.kind === 'document' ? 'ib.sugg_archive' : 'ib.sugg_confirm')}</button>
      <button class="btn xs" data-act="ib-sugg-no" data-id="${s.id}">${t('ib.sugg_ignore')}</button>` : ''}</div>`;
}
function suggList() {
  const v = $('#ib-view'), l = $('#ib-threads');
  mount($('#ib-sugg'), '');
  if (l) mount(l, st.sugg.length ? html`<div class="f13 sec" style="padding:14px">${t('ib.sugg_side', { n: st.sugg.length })}</div>` : empty({ icon: 'checkCircle', tone: 'good', title: t('ib.sugg_empty'), compact: true }));
  if (v) mount(v, html`<div class="ibv-head"><h3>${ico('sparkles')} ${t('ib.box_suggestions')}</h3><span class="f13 muted">${t('ib.sugg_hint')}</span></div>
    <div class="ibv-scroll" style="background:var(--s0);padding:0">${st.sugg.length ? join(st.sugg, suggRow) : empty({ icon: 'checkCircle', tone: 'good', title: t('ib.sugg_empty'), text: t('ib.sugg_empty_t') })}</div>`);
}
on('ib-sugg-view', (el) => { st.box = 'inbox'; folders(); openThread(el.dataset.k); });
on('ib-sugg-ok', async (el) => {
  const s = st.sugg.find((x) => x.id === el.dataset.id); if (!s) return;
  if (s.kind === 'contract' || s.kind === 'document' || (!s.contract_id && s.document_id)) {
    let cust = null;
    if (s.customer_id) cust = await get('/customers/' + s.customer_id).then((r) => r.customer).catch(() => null);
    (await import('./archive.js')).openArchive({ documentId: s.document_id, suggestedCustomer: cust, suggestionId: s.id, inboxMessageId: s.inbox_message_id, source: s.source === 'api' ? 'api' : 'email', onSaved: () => loadSugg() });
    return;
  }
  let reason;
  if (s.kind === 'rejection' && s.contract_id) {
    reason = await promptDialog({ title: t('cr.reject_t'), label: t('f.reason'), placeholder: t('kf.reason_ph') });
    if (reason === null) return;
  }
  try {
    const r = await post('/suggestions/' + s.id + '/decide', { decision: 'confirm', rejection_reason: reason });
    toast(r.applied ? t('ib.applied_' + r.applied) : t('ib.sugg_done'), 'ok');
    loadSugg(); loadThreads(true);
  } catch (e) { toastErr(e); }
});
on('ib-sugg-no', async (el) => {
  try { await post('/suggestions/' + el.dataset.id + '/decide', { decision: 'ignore' }); toast(t('ib.sugg_ignored'), 'ok'); loadSugg(); } catch (e) { toastErr(e); }
});
