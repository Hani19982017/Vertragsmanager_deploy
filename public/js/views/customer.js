/* Kundenakte — identity · contracts · timeline (spec 5.3). */
import { html, raw, join, mount, on, $, $$ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, team, tags, isOwner } from '../core/state.js';
import { get, post, patch, del, download } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, btn, empty, errorBox, skeleton, menu, modal, toast, toastErr, avatar, svc, sectorOf, sectorIcon, statusBadge, subBadge, urgBox, badge,
  promptDialog, confirmDialog, closeAll, select, copy } from '../core/ui.js';
import { fmtDate, fmtDateTime, relTime, fmtBytes, waNumber, day, today } from '../core/format.js';
import { contactActs, fullName, onChange, openOutcome, openFollowup, reg, waText } from './contact.js';
import { customerForm, contractForm, moveForm, mergeForm, taskForm } from './forms.js';
import { eventInfo } from './feed.js';
import { openDoc, uploadDoc, docStatus, ACCEPT } from './docview.js';

let D = null, off = null, filter = 'all', showClosed = false, showHidden = false;

export async function render(root, ctx) {
  filter = 'all'; showClosed = false; showHidden = false;
  mount(root, html`<div class="rec-head"><div class="skel" style="width:64px;height:64px;border-radius:50%"></div><div class="grow"><div class="skel skel-line" style="width:240px;height:22px"></div><div class="skel skel-line" style="width:160px"></div></div></div>
    <div class="record"><div class="panel">${skeleton(6)}</div><div class="panel">${skeleton(5)}</div><div class="panel rec-tl">${skeleton(6)}</div></div>`);
  if (off) off();
  off = onChange(() => reload());
  await reload(ctx.params.id, root);
  if (ctx.query.doc) openDoc(ctx.query.doc, { contracts: D && D.contracts, onChange: () => reload() });
}
export function destroy() { if (off) { off(); off = null; } }

async function reload(id, rootEl) {
  const root = rootEl || $('#view');
  const cid = id || (D && D.customer.id);
  try { D = await get('/customers/' + cid); }
  catch (e) {
    if (e.status === 404) mount(root, html`<div class="card">${empty({ icon: 'userX', title: t('cr.not_found'), text: t('cr.not_found_t'), action: { label: t('nav.customers'), act: 'nav-to', attrs: { 'data-to': '/kunden' }, icon: 'users' } })}</div>`);
    else mount(root, html`<div class="card">${errorBox(e, 'cr-retry')}</div>`);
    return;
  }
  paint(root);
}
on('cr-retry', () => reload());

function paint(root) {
  const c = D.customer;
  const open = D.contracts.filter((k) => !k.archived_at && ['active', 'renewal_due', 'contacted'].includes(k.status));
  const closed = D.contracts.filter((k) => !k.archived_at && !['active', 'renewal_due', 'contacted'].includes(k.status));
  const hidden = D.contracts.filter((k) => k.archived_at);
  const sectors = [...new Set(open.map((k) => sectorOf(k.service_type)).filter((s) => s !== 'other'))];
  mount(root, html`
    <div class="crumbs"><a href="/kunden" data-nav>${t('nav.customers')}</a>${ico('chevRight', 'sm')}<span>${fullName(c)}</span></div>
    <div class="rec-head">
      ${avatar(fullName(c), 'xl', c.id)}
      <div><h1>${c.salutation && c.salutation !== 'Firma' ? html`<span class="muted" style="font-weight:400">${c.salutation} </span>` : ''}${fullName(c)}</h1>
        <div class="meta">
          ${!c.is_active ? badge(t('cust.inactive'), 'danger', 'userX') : ''}
          ${c.merged_into ? badge(t('cr.merged_into', { name: (c.merged_first || '') + ' ' + (c.merged_last || '') }), 'warning', 'merge') : ''}
          ${join(sectors, (s) => html`<span class="badge ${s}">${t('sector.' + s)}</span>`)}
          ${c.dormant_since ? badge(t('cr.dormant', { date: fmtDate(c.dormant_since) }), 'violet', 'moon') : ''}
          ${c.moved_at ? badge(t('cr.moved', { date: fmtDate(c.moved_at) }), 'info', 'truck') : ''}
          <span class="badge outline">${ico('user')}${c.agent_name || t('f.unassigned')}</span>
          <span class="badge outline">${ico('clock')}${c.last_contact_at ? t('cr.last_contact', { when: relTime(c.last_contact_at) }) : t('cr.no_contact')}</span>
        </div></div>
      <div class="rec-actions">
        ${btn(t('cr.assistant'), { icon: 'wand', act: 'cr-assistant', cls: 'sm' })}
        ${can('customers.edit') ? btn(t('cr.move'), { icon: 'truck', act: 'cr-move', cls: 'sm' }) : ''}
        ${can('customers.edit') ? btn(t('cr.edit'), { icon: 'edit', act: 'cr-edit', cls: 'sm' }) : ''}
        ${can('contracts.create') && c.is_active ? btn(t('qa.archive'), { icon: 'filePlus', act: 'cr-archive', cls: 'primary sm' }) : ''}
        <button class="btn sm icon" data-act="cr-more" aria-label="${t('cr.more')}">${ico('more')}</button>
      </div>
    </div>
    <div class="record">
      <div class="col gap4">${identity(c)}</div>
      <div class="col" style="min-width:0">
        ${D.cross.length && c.is_active ? html`<div class="kc-warn w" style="border-radius:12px;border:1px solid #fae3b5;margin-bottom:12px">${ico('sparkles')}
          <span class="grow">${t('cr.cross', { list: D.cross.map((s) => t('svc.' + s)).join(', ') })}</span>
          ${can('contracts.create') ? html`<button class="btn xs" data-act="cr-archive">${t('cr.add_contract')}</button>` : ''}</div>` : ''}
        <div class="row mb3"><h2 class="f16 grow">${t('cr.contracts')} <span class="muted" style="font-weight:400">${open.length}</span></h2></div>
        ${open.length ? join(open, card) : html`<div class="card">${empty({ icon: 'file', title: t('cr.no_contracts'), text: t('cr.no_contracts_t'), compact: true,
          action: can('contracts.create') && c.is_active ? { label: t('qa.archive'), act: 'cr-archive', icon: 'filePlus' } : null })}</div>`}
        ${closed.length ? html`<button class="btn ghost sm mt2" data-act="cr-closed">${ico(showClosed ? 'chevDown' : 'chevRight')}${t('cr.closed', { n: closed.length })}</button>
          ${showClosed ? join(closed, card) : ''}` : ''}
        ${hidden.length ? html`<button class="btn ghost sm mt2" data-act="cr-hidden">${ico(showHidden ? 'chevDown' : 'chevRight')}${t('cr.hidden', { n: hidden.length })}</button>
          ${showHidden ? join(hidden, card) : ''}` : ''}
        ${documents()}
      </div>
      <section class="panel rec-tl">
        <div class="panel-head"><h3>${ico('history')}${t('cr.timeline')}</h3><span class="end badge">${D.timeline.length}</span></div>
        <div class="panel-body" style="padding-top:8px">
          <div class="seg mb3" style="flex-wrap:wrap">${join([['all', t('cr.tl_all')], ['contact', t('cr.tl_contacts')], ['email', t('cr.tl_mail')], ['event', t('cr.tl_events')], ['change', t('cr.tl_changes')]],
            ([k, l]) => html`<button class="${filter === k ? 'on' : ''}" data-act="cr-tl" data-k="${k}">${l}</button>`)}</div>
          <ul class="timeline" id="cr-tl">${timeline()}</ul></div>
      </section>
    </div>`);
}

// ---------------------------------------------------------------------------
// Left column — identity
// ---------------------------------------------------------------------------
function idrow(icon, value, o) {
  const x = o || {};
  const editable = can('customers.edit') && D.customer.is_active;
  return html`<div class="idrow">${ico(icon)}<span class="v ${value ? '' : 'empty-v'} ${x.ltr ? 'ltr' : ''}" ${x.ltr ? raw('dir="ltr"') : ''}>${value ? (x.href ? html`<a href="${x.href}" ${x.blank ? raw('target="_blank" rel="noopener"') : ''}>${value}</a>` : value) : x.empty}</span>
    <span class="ia">${value && x.copy ? html`<button class="btn ghost xs icon" data-act="cr-copy" data-v="${value}" aria-label="${t('a.copy')}">${ico('copy')}</button>` : ''}
    ${editable && x.field ? html`<button class="btn ghost xs icon" data-act="cr-field" data-f="${x.field}" aria-label="${t('a.edit')}">${ico('edit')}</button>` : ''}
    ${editable && x.field && value && x.clear !== false ? html`<button class="btn ghost xs icon" data-act="cr-clear" data-f="${x.field}" aria-label="${t('a.delete')}">${ico('trash')}</button>` : ''}</span></div>`;
}
function identity(c) {
  const addr = [c.street, [c.postal_code, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const wa = c.whatsapp || c.phone;
  return html`
    <section class="panel"><div class="panel-head"><h3>${ico('user')}${t('cr.contact')}</h3>
      <span class="end row gap1">${c.phone ? html`<a class="qa" href="tel:${String(c.phone).replace(/[^0-9+]/g, '')}" data-tip="${t('c.call')}">${ico('phone')}</a>` : ''}
        ${wa ? html`<a class="qa wa" href="https://wa.me/${waNumber(wa)}?text=${encodeURIComponent(waText(Object.assign({}, c, { service_type: null })))}" target="_blank" rel="noopener" data-tip="WhatsApp">${ico('wa')}</a>` : ''}
        ${c.email ? html`<a class="qa" href="mailto:${c.email}" data-tip="${t('c.mail')}">${ico('mail')}</a>` : ''}</span></div>
      <div class="panel-body" style="padding-top:4px;padding-bottom:4px">
        ${idrow('phone', c.phone, { field: 'phone', ltr: true, copy: true, href: c.phone ? 'tel:' + String(c.phone).replace(/[^0-9+]/g, '') : null, empty: t('cr.add_phone') })}
        ${idrow('wa', c.whatsapp, { field: 'whatsapp', ltr: true, copy: true, empty: t('cr.wa_same') })}
        ${idrow('mail', c.email, { field: 'email', ltr: true, copy: true, href: c.email ? 'mailto:' + c.email : null, empty: t('cr.add_email') })}
        ${idrow('home', addr, { field: 'address', copy: true, empty: t('cr.add_address'), clear: false })}
        ${idrow('gift', c.birth_date ? fmtDate(c.birth_date) : '', { field: 'birth_date', ltr: true, empty: t('f.birth_date') })}
        ${idrow('send', c.preferred_channel ? t('ch.' + c.preferred_channel) : '', { field: 'preferred_channel', empty: t('f.channel') })}
        ${c.iban_last4 ? idrow('card', 'IBAN ···· ' + c.iban_last4, { field: 'iban_last4', ltr: true }) : ''}
      </div></section>
    ${D.household.length ? html`<section class="panel"><div class="panel-head"><h3>${ico('home')}${t('cr.household')}</h3></div>
      <div class="list">${join(D.household, (h) => html`<a class="li click" href="/kunden/${h.id}" data-nav style="text-decoration:none;color:inherit">${avatar(fullName(h), 'sm', h.id)}<span class="main-t"><b>${fullName(h)}</b></span>${ico('chevRight', 'sm')}</a>`)}</div></section>` : ''}
    <section class="panel"><div class="panel-head"><h3>${ico('shieldCheck')}${t('cr.consent')}</h3>
      ${can('customers.edit') ? html`<label class="toggle end"><input type="checkbox" data-change="cr-consent" ${c.marketing_consent ? raw('checked') : ''} aria-label="${t('cr.consent')}"></label>` : ''}</div>
      <div class="panel-body">
        <div class="row gap2">${c.marketing_consent ? badge(t('cr.consent_yes'), 'success', 'check') : badge(t('cr.consent_no'), '', 'x')}
          ${c.consent_at ? html`<span class="f12 muted">${fmtDateTime(c.consent_at)}${c.consent_source ? ' · ' + c.consent_source : ''}</span>` : ''}</div>
        ${D.consent.length ? html`<details class="mt3"><summary class="f13 sec" style="cursor:pointer">${t('cr.consent_log', { n: D.consent.length })}</summary>
          <ul class="f12 sec mt2" style="list-style:none;display:flex;flex-direction:column;gap:6px">${join(D.consent, (l) => html`<li>${l.consent ? '✓' : '✕'} ${fmtDateTime(l.created_at)} · ${l.source || '—'}${l.user_name ? ' · ' + l.user_name : ''}</li>`)}</ul></details>` : ''}
      </div></section>
    <section class="panel"><div class="panel-head"><h3>${ico('tag')}${t('cr.tags')}</h3>${can('customers.edit') ? html`<button class="btn ghost xs end" data-act="cr-tag-add">${ico('plus')}${t('a.add')}</button>` : ''}</div>
      <div class="panel-body row wrap gap1">${D.tags.length ? join(D.tags, (g) => html`<span class="tag ${g.colour || 'blue'}">${g.name}${can('customers.edit') ? html`<button data-act="cr-tag-rm" data-id="${g.id}" aria-label="${t('a.delete')}" style="display:inline-grid;margin-inline-start:2px">${ico('x', 'sm')}</button>` : ''}</span>`) : html`<span class="f13 muted">${t('cr.no_tags')}</span>`}</div></section>
    <section class="panel"><div class="panel-head"><h3>${ico('handover')}${t('f.agent')}</h3></div>
      <div class="panel-body">${canFull('customers.edit') ? html`<div id="cr-agent">${select('assigned', [[c.assigned_user_id || '', c.agent_name || t('f.unassigned')]], c.assigned_user_id || '')}</div>` : html`<div class="row gap2">${avatar(c.agent_name || '?', 'sm')}<b>${c.agent_name || t('f.unassigned')}</b></div>`}</div></section>
    <section class="panel"><div class="panel-head"><h3>${ico('calCheck')}${t('cr.tasks')}</h3><button class="btn ghost xs end" data-act="cr-task">${ico('plus')}${t('a.add')}</button></div>
      ${D.tasks.filter((x) => !x.done_at).length ? html`<div class="list">${join(D.tasks.filter((x) => !x.done_at), (x) => html`<div class="li"><span class="main-t"><b>${x.title}</b>
        <small>${x.due_date ? html`<span class="${day(x.due_date) < today() ? 'days-chip red' : ''}">${fmtDate(x.due_date)}</span>` : '—'}${x.user_name ? ' · ' + x.user_name : ''}</small>${x.note ? html`<span class="note">${x.note}</span>` : ''}</span>
        <span class="acts"><button class="qa ok" data-act="cr-task-done" data-id="${x.id}" data-tip="${t('fu.mark_done')}">${ico('check')}</button></span></div>`)}</div>`
        : html`<div class="panel-body f13 muted">${t('cr.no_tasks')}</div>`}</section>
    <section class="panel"><div class="panel-head"><h3>${ico('note')}${t('f.notes')}</h3>${can('customers.edit') ? html`<button class="btn ghost xs end" data-act="cr-field" data-f="notes">${ico('edit')}${t('a.edit')}</button>` : ''}</div>
      <div class="panel-body f14 ${c.notes ? '' : 'muted'}" style="white-space:pre-wrap" dir="auto">${c.notes || t('cr.no_notes')}</div></section>`;
}

// ---------------------------------------------------------------------------
// Centre — contract cards
// ---------------------------------------------------------------------------
function chainOf(k) {
  const byId = new Map(D.contracts.map((x) => [x.id, x]));
  const back = []; let p = k;
  while (p && p.previous_contract_id && byId.has(p.previous_contract_id) && back.length < 10) { p = byId.get(p.previous_contract_id); back.unshift(p); }
  const fwd = []; let n = k;
  for (let i = 0; i < 10; i++) { const nx = D.contracts.find((x) => x.previous_contract_id === n.id); if (!nx) break; fwd.push(nx); n = nx; }
  return back.concat([k], fwd);
}
function card(k) {
  const s = sectorOf(k.service_type);
  const isOpen = ['active', 'renewal_due', 'contacted'].includes(k.status) && !k.archived_at;
  const chain = chainOf(k);
  const doc = D.documents.find((d) => !d.archived_at && (d.id === k.source_document_id || d.contract_id === k.id));
  const missing = !k.provider_name || !String(k.provider_name).trim() || k.notice_period_days === null;
  reg(Object.assign({}, D.customer, k, { id: k.id, contract_id: k.id }));
  return html`<article class="kc ${isOpen ? '' : 'closed'}">
    <div class="kc-head">${sectorIcon(s, 38)}
      <div class="t"><b>${svc(k.service_type)}${k.provider_name ? html` · ${k.provider_name}` : html` · <span class="muted">${t('cr.no_provider')}</span>`}</b>
        <small>${k.contract_number ? html`${t('f.contract_number')} <bdi class="ltr">${k.contract_number}</bdi>` : t('cr.no_number')}${k.tariff_name ? ' · ' + k.tariff_name : ''}${k.policy_number ? html` · ${t('f.policy')} <bdi class="ltr">${k.policy_number}</bdi>` : ''}${k.meter_number ? html` · ${t('f.meter')} <bdi class="ltr">${k.meter_number}</bdi>` : ''}</small>
        <div class="row gap1 wrap mt1">${statusBadge(k.archived_at ? 'expired' : k.status)}${k.archived_at ? badge(t('cr.hidden_b'), '', 'archive') : ''}${subBadge(k.submission_status)}${k.reminder_muted ? badge(t('cr.muted'), '', 'bell') : ''}${k.source && k.source !== 'manual' ? badge(t('src.' + k.source), 'outline') : ''}</div></div>
      ${isOpen ? urgBox(k.days_remaining) : ''}
    </div>
    <dl class="kc-dl">
      <div><dt>${t('f.start')}</dt><dd class="ltr">${fmtDate(k.start_date)}</dd></div>
      <div><dt>${t('f.end')}</dt><dd class="ltr">${fmtDate(k.end_date)}</dd></div>
      <div><dt>${t('f.notice')}</dt><dd>${k.notice_period_days === null ? '—' : t('cr.days', { n: k.notice_period_days })}</dd></div>
      <div class="deadline"><dt>${t('f.deadline')}</dt><dd class="ltr">${fmtDate(k.cancel_deadline)}</dd></div>
      <div><dt>${t('f.signed')}</dt><dd class="ltr">${fmtDate(k.signed_date)}</dd></div>
      <div><dt>${t('f.followup')}</dt><dd>${k.follow_up_date ? html`<span class="ltr">${fmtDate(k.follow_up_date)}</span>` : '—'}</dd></div>
      <div><dt>${t('f.agent')}</dt><dd class="trunc">${k.agent_name || '—'}</dd></div>
      <div><dt>${t('cr.document')}</dt><dd>${doc ? html`<a href="#" data-act="cr-doc" data-id="${doc.id}" class="trunc" style="display:block">${ico('paperclip', 'sm')} ${doc.file_name}</a>` : html`<span class="muted">${t('cr.no_doc')}</span>`}</dd></div>
    </dl>
    ${k.follow_up_note && isOpen ? html`<div class="kc-warn" style="background:var(--accent-bg);color:var(--accent-tx);border-top-color:#d6e0ff">${ico('note')}<span>${k.follow_up_note}</span></div>` : ''}
    ${k.submission_status === 'rejected' ? html`<div class="kc-warn">${ico('alertCircle')}<span>${t('cr.rejected', { reason: k.rejection_reason || t('att.no_reason') })}</span></div>` : ''}
    ${k.withdrawal_left !== null && k.withdrawal_left >= 0 && k.withdrawal_left <= 14 && isOpen ? html`<div class="kc-warn w">${ico('hourglass')}<span>${t('cr.withdrawal', { n: k.withdrawal_left })}</span></div>` : ''}
    ${missing && isOpen ? html`<div class="kc-warn w">${ico('fileSearch')}<span>${t('cr.incomplete')}</span></div>` : ''}
    ${chain.length > 1 ? html`<div style="padding:10px 14px;border-top:1px solid var(--border)"><div class="chain">${ico('history', 'sm')}${join(chain, (x, i) => html`${i ? ico('chevRight', 'sm') : ''}<span class="${x.id === k.id ? 'cur' : ''}">${x.provider_name || '—'} ${x.start_date ? String(x.start_date).slice(0, 4) : ''}${x.end_date ? '–' + String(x.end_date).slice(0, 4) : ''}</span>`)}</div></div>` : ''}
    <div class="kc-foot">
      ${isOpen && can('contracts.change.status') ? btn(t('c.outcome'), { icon: 'checkCircle', act: 'cr-outcome', cls: 'sm primary', attrs: { 'data-id': k.id } }) : ''}
      ${isOpen ? contactActs(Object.assign({}, D.customer, k, { id: k.id, contract_id: k.id }), { outcome: false }) : ''}
      ${isOpen && can('contracts.change.status') ? btn(t('fu.title'), { icon: 'calendar', act: 'cr-followup', cls: 'sm', attrs: { 'data-id': k.id } }) : ''}
      ${k.submission_status !== 'confirmed' && isOpen && can('contracts.change.status') ? btn(t('cr.confirm'), { icon: 'check', act: 'cr-confirm', cls: 'sm', attrs: { 'data-id': k.id } }) : ''}
      ${can('commission.view') && k.commission_received !== undefined ? html`<label class="check f13" style="margin-inline-start:4px"><input type="checkbox" data-change="cr-commission" data-id="${k.id}" ${k.commission_received ? raw('checked') : ''}><span>${t('cr.commission')}</span></label>` : ''}
      <button class="btn ghost sm icon end" data-act="cr-k-more" data-id="${k.id}" aria-label="${t('cr.more')}">${ico('more')}</button>
    </div>
  </article>`;
}

function documents() {
  const docs = D.documents.filter((d) => !d.archived_at);
  const cname = (id) => { const k = D.contracts.find((x) => x.id === id); return k ? svc(k.service_type) + (k.provider_name ? ' · ' + k.provider_name : '') : ''; };
  return html`<section class="panel mt4"><div class="panel-head"><h3>${ico('paperclip')}${t('cr.documents')}</h3><span class="badge">${docs.length}</span>
      ${can('documents.upload') && D.customer.is_active ? html`<label class="btn sm end">${ico('upload')}${t('qa.upload')}<input type="file" hidden multiple accept="${ACCEPT}" data-change="cr-upload"></label>` : ''}</div>
    ${docs.length ? html`<div class="list">${join(docs, (d) => html`<div class="li click" data-act="cr-doc" data-id="${d.id}">
      <span class="sector-ico other">${ico(/pdf/.test(d.mime_type) ? 'file' : 'eye')}</span>
      <span class="main-t"><b>${d.file_name}</b><small>${fmtDate(d.created_at)} · ${fmtBytes(d.size_bytes)}${d.version > 1 ? ' · v' + d.version : ''}${d.contract_id ? ' · ' + cname(d.contract_id) : ''}</small></span>
      ${docStatus(d.extraction_status)}</div>`)}</div>`
      : html`<div class="panel-body f13 muted" id="cr-drop">${t('cr.no_docs')}</div>`}</section>`;
}

// ---------------------------------------------------------------------------
// Right — merged timeline
// ---------------------------------------------------------------------------
const CH_ICON = { phone: 'phone', whatsapp: 'wa', email: 'mail', letter: 'send' };
const FIELD = { start_date: 'f.start', end_date: 'f.end', notice_period_days: 'f.notice', status: 'f.status', submission_status: 'f.submission',
  signed_date: 'f.signed', archived: 'cr.hidden_b', assigned_user_id: 'f.agent', provider_name: 'f.provider' };
function fmtVal(field, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (/date$/.test(field) && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtDate(v);
  if (field === 'status') return t('st.' + v);
  if (field === 'submission_status') return t('sub.' + v);
  return v;
}
function timeline() {
  const items = D.timeline.filter((x) => filter === 'all' || x.type === filter || (filter === 'event' && x.type === 'campaign'));
  if (!items.length) return raw(`<li style="display:block">${empty({ icon: 'history', title: t('cr.tl_empty'), text: t('cr.tl_empty_t'), compact: true })}</li>`);
  let lastDay = null;
  return join(items, (x) => {
    const d = day(x.created_at);
    const dayHead = d !== lastDay ? html`<div class="day">${d === today() ? t('fu.today') : fmtDate(d)}</div>` : '';
    lastDay = d;
    let ic = 'activity', tone = '', body;
    if (x.type === 'contact') {
      ic = CH_ICON[x.channel] || 'phone';
      tone = { renewed: 'var(--success-bg);color:var(--success)', refused: 'var(--danger-bg);color:var(--danger)', postponed: 'var(--accent-bg);color:var(--accent)', no_answer: 'var(--warning-bg);color:#d98200' }[x.outcome] || '';
      body = html`<b>${t('ch.' + x.channel)} · ${x.outcome ? t('oc.' + x.outcome) : t('cr.contacted')}</b>${x.note ? html`<p dir="auto">${x.note}</p>` : ''}`;
    } else if (x.type === 'event') {
      const i = eventInfo(x, false); ic = i.icon;
      tone = { good: 'var(--success-bg);color:var(--success)', bad: 'var(--danger-bg);color:var(--danger)', acc: 'var(--accent-bg);color:var(--accent)', warn: 'var(--warning-bg);color:#d98200' }[i.tone] || '';
      body = html`<b style="font-weight:400">${i.text}</b>`;
    } else if (x.type === 'change') {
      ic = 'edit';
      body = html`<b>${t(FIELD[x.field_name] || 'cr.change')}</b><p><bdi class="ltr">${fmtVal(x.field_name, x.old_value)}</bdi> → <bdi class="ltr"><b>${fmtVal(x.field_name, x.new_value)}</b></bdi></p>`;
    } else if (x.type === 'email') {
      ic = x.folder === 'sent' ? 'send' : 'inbox'; tone = 'var(--info-bg);color:var(--info)';
      body = html`<b>${x.folder === 'sent' ? t('cr.mail_out') : t('cr.mail_in')}</b><p>${x.subject || '—'}</p>`;
    } else if (x.type === 'campaign') {
      ic = 'megaphone'; tone = 'var(--violet-bg);color:var(--violet)';
      body = html`<b>${t('cr.campaign', { name: x.campaign })}</b><p>${x.channel === 'whatsapp' ? 'WhatsApp' : t('ch.email')} · ${t('cs.' + x.status)}</p>`;
    }
    return html`${dayHead}<li><span class="t-ico" ${tone ? raw('style="background:' + tone + '"') : ''}>${ico(ic)}</span>
      <div class="t-b">${body}<small>${fmtDateTime(x.created_at).split(', ')[1] || ''}${x.user_name ? ' · ' + x.user_name : ''}</small></div></li>`;
  });
}
on('cr-tl', (el) => { filter = el.dataset.k; $$('.rec-tl .seg button').forEach((b) => b.classList.toggle('on', b === el)); mount($('#cr-tl'), timeline()); });

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
const kOf = (id) => D.contracts.find((k) => k.id === id);
const withCust = (k) => Object.assign({}, D.customer, k, { id: k.id });
on('cr-closed', () => { showClosed = !showClosed; paint($('#view')); });
on('cr-hidden', () => { showHidden = !showHidden; paint($('#view')); });
on('cr-edit', () => customerForm({ customer: D.customer, onSaved: () => reload() }));
on('cr-move', () => moveForm(D.customer, { onSaved: () => reload() }));
on('cr-task', () => taskForm({ customer: D.customer, onSaved: () => reload() }));
on('cr-task-done', async (el) => { try { await post('/tasks/' + el.dataset.id + '/done'); toast(t('fu.done'), 'ok'); reload(); } catch (e) { toastErr(e); } });
on('cr-archive', async () => (await import('./archive.js')).openArchive({ customer: D.customer, onSaved: () => reload() }));
on('cr-outcome', (el) => openOutcome(withCust(kOf(el.dataset.id)), { onDone: () => reload() }));
on('cr-followup', (el) => openFollowup(withCust(kOf(el.dataset.id)), { onDone: () => reload() }));
on('cr-doc', (el) => openDoc(el.dataset.id, { contracts: D.contracts.filter((k) => !k.archived_at), onChange: () => reload() }));
on('cr-copy', (el) => copy(el.dataset.v));
on('cr-confirm', async (el) => {
  const k = kOf(el.dataset.id);
  menu(el, [{ label: t('sub.confirmed'), icon: 'checkCircle', act: 'cr-sub', attrs: { 'data-id': k.id, 'data-v': 'confirmed' } },
    { label: t('sub.review'), icon: 'clock', act: 'cr-sub', attrs: { 'data-id': k.id, 'data-v': 'review' } },
    { label: t('sub.rejected'), icon: 'x', act: 'cr-sub', danger: true, attrs: { 'data-id': k.id, 'data-v': 'rejected' } }]);
});
on('cr-sub', async (el) => {
  const body = { submission_status: el.dataset.v };
  if (el.dataset.v === 'rejected') {
    const r = await promptDialog({ title: t('cr.reject_t'), label: t('f.reason'), required: true, placeholder: t('kf.reason_ph') });
    if (!r) return;
    body.rejection_reason = r;
  }
  try { await patch('/contracts/' + el.dataset.id, body); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); }
});
on('cr-commission', async (el) => {
  try { await patch('/contracts/' + el.dataset.id, { commission_received: el.checked }); toast(el.checked ? t('cr.commission_yes') : t('cr.commission_no'), 'ok'); }
  catch (e) { el.checked = !el.checked; toastErr(e); }
});
on('cr-k-more', (el) => {
  const k = kOf(el.dataset.id);
  const items = [];
  if (can('contracts.edit.dates') || can('contracts.change.status')) items.push({ label: t('kf.edit'), icon: 'edit', act: 'cr-k-edit', attrs: { 'data-id': k.id } });
  items.push({ label: t('cr.assistant'), icon: 'wand', act: 'cr-assistant', attrs: { 'data-cid': k.id } });
  if (can('documents.upload')) items.push({ label: t('cr.attach'), icon: 'paperclip', act: 'cr-k-attach', attrs: { 'data-id': k.id } });
  items.push({ label: t('qa.task'), icon: 'calCheck', act: 'cr-k-task', attrs: { 'data-id': k.id } });
  if (can('contracts.edit.dates')) items.push({ label: k.reminder_muted ? t('cr.unmute') : t('cr.mute'), icon: 'bell', act: 'cr-k-mute', attrs: { 'data-id': k.id } });
  if (can('contracts.change.status')) {
    items.push('hr');
    items.push(k.archived_at ? { label: t('cr.restore'), icon: 'undo', act: 'cr-k-restore', attrs: { 'data-id': k.id } }
      : { label: t('cr.hide'), icon: 'archive', act: 'cr-k-hide', danger: true, attrs: { 'data-id': k.id } });
  }
  menu(el, items);
});
on('cr-k-edit', (el) => contractForm(withCust(kOf(el.dataset.id)), { onSaved: () => reload() }));
on('cr-k-task', (el) => taskForm({ customer: D.customer, contractId: el.dataset.id, onSaved: () => reload() }));
on('cr-k-mute', async (el) => { const k = kOf(el.dataset.id); try { await patch('/contracts/' + k.id, { reminder_muted: !k.reminder_muted }); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); } });
on('cr-k-hide', async (el) => {
  const reason = await promptDialog({ title: t('cr.hide'), text: t('cr.hide_t'), label: t('f.reason'), placeholder: t('cr.hide_ph') });
  if (reason === null) return;
  try { await post('/contracts/' + el.dataset.id + '/archive', { reason }); toast(t('cr.hidden_done'), 'ok'); reload(); } catch (e) { toastErr(e); }
});
on('cr-k-restore', async (el) => { try { await post('/contracts/' + el.dataset.id + '/restore'); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); } });
on('cr-k-attach', (el) => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = ACCEPT;
  i.addEventListener('change', async () => { if (i.files[0]) await doUpload([i.files[0]], el.dataset.id); });
  i.click();
});
on('cr-upload', (el) => doUpload(Array.from(el.files)));
async function doUpload(files, contractId) {
  let n = 0;
  for (const f of files) {
    try { await uploadDoc(f, { customer_id: D.customer.id, contract_id: contractId || '' }); n++; }
    catch (e) { toastErr(e); }
  }
  if (n) { toast(t('cr.uploaded', { n }), 'ok'); reload(); }
}

const FIELD_DEF = {
  phone: { type: 'tel', label: 'f.phone', dir: 'ltr' }, whatsapp: { type: 'tel', label: 'WhatsApp', dir: 'ltr' }, email: { type: 'email', label: 'f.email', dir: 'ltr' },
  birth_date: { type: 'date', label: 'f.birth_date' }, iban_last4: { type: 'text', label: 'f.iban_last4', dir: 'ltr' }, notes: { multiline: true, label: 'f.notes' }
};
on('cr-field', async (el) => {
  const f = el.dataset.f, c = D.customer;
  if (f === 'address' || f === 'preferred_channel') { customerForm({ customer: c, onSaved: () => reload() }); return; }
  const def = FIELD_DEF[f]; if (!def) return;
  const v = await promptDialog({ title: t('a.edit') + ': ' + (def.label.includes('.') ? t(def.label) : def.label), label: def.label.includes('.') ? t(def.label) : def.label,
    value: f === 'birth_date' && c[f] ? String(c[f]).slice(0, 10) : (c[f] || ''), type: def.type, dir: def.dir, multiline: def.multiline });
  if (v === null) return;
  try { await patch('/customers/' + c.id, { [f]: v || null }); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); }
});
on('cr-clear', async (el) => {
  const f = el.dataset.f;
  if (!(await confirmDialog({ title: t('cr.clear_t'), text: t('cr.clear_text', { v: D.customer[f] }), ok: t('a.delete'), danger: true }))) return;
  try { await patch('/customers/' + D.customer.id, { [f]: null }); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); }
});
on('cr-consent', async (el) => {
  const on2 = el.checked;
  const src = on2 ? await promptDialog({ title: t('cr.consent_give'), text: t('cr.consent_give_t'), label: t('f.consent_source'), placeholder: t('cf.source_ph'), required: true }) : 'widerrufen';
  if (src === null) { el.checked = !on2; return; }
  try { await patch('/customers/' + D.customer.id, { marketing_consent: on2, consent_source: src }); toast(t('a.saved'), 'ok'); reload(); }
  catch (e) { el.checked = !on2; toastErr(e); }
});
on('cr-tag-add', async (el) => {
  const all = await tags(true);
  const have = new Set(D.tags.map((g) => g.id));
  menu(el, [...all.filter((g) => !have.has(g.id)).map((g) => ({ label: g.name, icon: 'tag', act: 'cr-tag-do', attrs: { 'data-id': g.id } })), 'hr',
    { label: t('cl.tag_new'), icon: 'plus', act: 'cr-tag-new' }]);
});
on('cr-tag-do', async (el) => { try { await post('/customers/' + D.customer.id + '/tags', { tag_id: el.dataset.id }); reload(); } catch (e) { toastErr(e); } });
on('cr-tag-new', async () => {
  const name = await promptDialog({ title: t('cl.tag_new'), label: t('f.name'), required: true });
  if (!name) return;
  try { const g = await post('/tags', { name }); await tags(true); await post('/customers/' + D.customer.id + '/tags', { tag_id: g.id }); reload(); } catch (e) { toastErr(e); }
});
on('cr-tag-rm', async (el) => { try { await del('/customers/' + D.customer.id + '/tags/' + el.dataset.id); reload(); } catch (e) { toastErr(e); } });

// agent picker loads the team lazily
document.addEventListener('focusin', async (e) => {
  const s = e.target.closest && e.target.closest('#cr-agent select');
  if (!s || s.dataset.loaded) return;
  s.dataset.loaded = '1';
  const members = (await team()).filter((u) => u.status === 'active');
  const curId = D.customer.assigned_user_id || '';
  s.innerHTML = [['', t('f.unassigned')], ...members.map((u) => [u.id, u.name])].map(([v, l]) => '<option value="' + v + '"' + (v === curId ? ' selected' : '') + '>' + l.replace(/</g, '&lt;') + '</option>').join('');
  s.setAttribute('data-change', 'cr-agent');
});
on('cr-agent', async (el) => {
  try { await patch('/customers/' + D.customer.id, { assigned_user_id: el.value || null }); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); }
});

on('cr-more', (el) => {
  const c = D.customer;
  const items = [{ label: t('qa.task'), icon: 'calCheck', act: 'cr-task' }];
  if (can('customers.merge') && c.is_active) items.push({ label: t('mg.title'), icon: 'merge', act: 'cr-merge' });
  if (can('export.customers')) items.push({ label: t('cr.export'), icon: 'download', act: 'cr-export' });
  if (can('customers.edit')) items.push('hr', c.is_active ? { label: t('cr.deactivate'), icon: 'userX', act: 'cr-deactivate', danger: true } : { label: t('cr.reactivate'), icon: 'undo', act: 'cr-reactivate' });
  if (isOwner()) items.push({ label: t('cr.gdpr'), icon: 'shieldAlert', act: 'cr-gdpr', danger: true });
  menu(el, items);
});
on('cr-merge', () => mergeForm(D.customer, { onSaved: () => reload() }));
on('cr-export', async () => { try { await download('/customers/' + D.customer.id + '/export', 'kunde.json'); toast(t('cl.exported'), 'ok'); } catch (e) { toastErr(e); } });
on('cr-deactivate', async () => {
  if (!(await confirmDialog({ title: t('cr.deactivate'), text: t('cr.deactivate_t'), ok: t('cr.deactivate'), danger: true }))) return;
  try { await post('/customers/' + D.customer.id + '/deactivate'); toast(t('cr.deactivated'), 'ok'); reload(); } catch (e) { toastErr(e); }
});
on('cr-reactivate', async () => { try { await post('/customers/' + D.customer.id + '/reactivate'); toast(t('a.saved'), 'ok'); reload(); } catch (e) { toastErr(e); } });
on('cr-gdpr', async () => {
  const name = fullName(D.customer);
  if (!(await confirmDialog({ title: t('cr.gdpr'), text: t('cr.gdpr_t'), typed: name, ok: t('cr.gdpr_do'), danger: true }))) return;
  try { await post('/privacy/delete-customer', { customer_id: D.customer.id, confirm_name: name }); closeAll(); toast(t('cr.gdpr_done'), 'ok'); navigate('/kunden'); }
  catch (e) { toastErr(e); }
});

// Assistant: finished letters / messages from the stored data
on('cr-assistant', async (el) => {
  let kinds;
  try { kinds = await get('/assistant/kinds'); } catch (e) { toastErr(e); return; }
  const cid = el.dataset.cid || '';
  const open = D.contracts.filter((k) => !k.archived_at);
  const m = modal({
    title: t('as.title'), sub: fullName(D.customer), size: 'xwide',
    body: html`<div class="split" style="grid-template-columns:280px minmax(0,1fr)">
      <div class="col gap3">
        ${open.length ? html`<div class="field"><label>${t('as.contract')}</label>${select('as_contract', [['', t('as.auto')], ...open.map((k) => [k.id, svc(k.service_type) + ' · ' + (k.provider_name || '—')])], cid)}</div>` : ''}
        <div class="side-tabs">${join(kinds.builtin, (k) => html`<button data-act="as-gen" data-kind="${k}">${ico('wand')}${t('as.k_' + k)}</button>`)}
          ${kinds.templates.length ? html`<div class="section-t" style="margin:12px 0 6px">${t('as.own')}</div>${join(kinds.templates, (x) => html`<button data-act="as-gen" data-tpl="${x.id}">${ico('note')}${x.name}</button>`)}` : ''}</div>
      </div>
      <div id="as-out">${empty({ icon: 'wand', title: t('as.pick'), text: t('as.pick_t'), compact: true })}</div></div>`
  });
  m.el.dataset.cust = D.customer.id;
});
on('as-gen', async (el) => {
  const box = $('#as-out'); if (!box) return;
  document.querySelectorAll('.modal .side-tabs button').forEach((b) => b.classList.toggle('on', b === el));
  mount(box, skeleton(6));
  const sel = $('.modal [name=as_contract]');
  try {
    const r = await post('/assistant/generate', { kind: el.dataset.kind, template_id: el.dataset.tpl, customer_id: D.customer.id, contract_id: sel ? sel.value : '' });
    const wa = D.customer.whatsapp || D.customer.phone;
    mount(box, html`<div class="row gap2 mb3 wrap"><b class="grow">${r.subject || ''}</b>
        <button class="btn sm" data-act="as-copy">${ico('copy')}${t('a.copy')}</button>
        <button class="btn sm" data-act="as-print">${ico('printer')}${t('as.print')}</button>
        ${r.channel !== 'letter' && wa ? html`<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${waNumber(wa)}?text=${encodeURIComponent(r.body)}">${ico('wa')}WhatsApp</a>` : ''}
        ${D.customer.email ? html`<a class="btn sm" href="mailto:${D.customer.email}?subject=${encodeURIComponent(r.subject || '')}&body=${encodeURIComponent(r.body)}">${ico('mail')}${t('ch.email')}</a>` : ''}</div>
      <div class="letter" id="as-text" contenteditable="true" spellcheck="true">${r.body}</div>
      <p class="f12 muted mt2">${t('as.note')}</p>`);
  } catch (e) { mount(box, errorBox(e)); }
});
on('as-copy', () => { const el = $('#as-text'); if (el) copy(el.innerText); });
on('as-print', () => {
  const el = $('#as-text'); if (!el) return;
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write('<!doctype html><title>Brief</title><pre style="font:14.5px/1.75 Georgia,serif;white-space:pre-wrap;margin:25mm 20mm">' + el.innerText.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch])) + '</pre>');
  w.document.close(); w.focus(); w.print();
});
