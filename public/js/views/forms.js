/* Shared forms: customer, task, contract edit, move, merge, feedback. */
import { html, raw, join, on, $, formData, debounce, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, team, providers } from '../core/state.js';
import { get, post, patch } from '../core/api.js';
import { ico, modal, field, input, select, textarea, toggleRow, toast, toastErr, svcOptions, closeAll, avatar, errMsg } from '../core/ui.js';
import { fmtDate, today, addDays } from '../core/format.js';
import { navigate } from '../core/router.js';
import { fullName, changed } from './contact.js';

const CB = {};

// ---------------------------------------------------------------------------
// Customer (create / edit) with duplicate check
// ---------------------------------------------------------------------------
export async function customerForm(o) {
  const x = o || {};
  const c = x.customer || {};
  const edit = !!c.id;
  const members = canFull('customers.edit') ? await team().catch(() => []) : [];
  CB.customer = x.onSaved || null;
  CB.customerEdit = edit ? c : null;
  const agentSel = members.length ? field(t('f.agent'), select('assigned_user_id',
    [['', t('f.unassigned')], ...members.filter((u) => u.status === 'active').map((u) => [u.id, u.name])],
    edit ? (c.assigned_user_id || '') : (S.me.id))) : '';
  modal({
    title: edit ? t('cf.edit') : t('cf.new'), size: 'wide',
    body: html`<form id="cf-form" data-submit="cf-save" autocomplete="off">
      <div class="form-grid three">
        ${field(t('f.salutation'), select('salutation', [['', '—'], ['Frau', t('sal.frau')], ['Herr', t('sal.herr')], ['Divers', t('sal.divers')], ['Firma', t('sal.firma')]], c.salutation || ''))}
        ${field(t('f.first_name') + ' *', input('first_name', c.first_name, { required: true, dir: 'auto' }))}
        ${field(t('f.last_name') + ' *', input('last_name', c.last_name, { required: true, dir: 'auto' }))}
      </div>
      <div class="section-t">${t('cf.contact')}</div>
      <div class="form-grid three">
        ${field(t('f.phone'), input('phone', c.phone, { type: 'tel', dir: 'ltr', placeholder: '+49 …' }))}
        ${field('WhatsApp', input('whatsapp', c.whatsapp, { type: 'tel', dir: 'ltr', placeholder: t('cf.wa_same') }))}
        ${field(t('f.email'), input('email', c.email, { type: 'email', dir: 'ltr' }))}
        ${field(t('f.street'), input('street', c.street, { dir: 'auto' }), { cls: 'span2' })}
        ${field(t('f.postal_code'), input('postal_code', c.postal_code, { dir: 'ltr', inputmode: 'numeric' }))}
        ${field(t('f.city'), input('city', c.city, { dir: 'auto' }))}
        ${field(t('f.birth_date'), input('birth_date', c.birth_date ? String(c.birth_date).slice(0, 10) : '', { type: 'date' }))}
        ${field(t('f.channel'), select('preferred_channel', [['', '—'], ['whatsapp', 'WhatsApp'], ['phone', t('ch.phone')], ['email', t('ch.email')], ['letter', t('ch.letter')]], c.preferred_channel || ''))}
        ${field(t('f.iban_last4'), input('iban_last4', c.iban_last4 || '', { dir: 'ltr', placeholder: '1234' }), { hint: t('cf.iban_hint') })}
        ${agentSel}
      </div>
      <div class="section-t">${t('cf.consent')}</div>
      ${toggleRow('marketing_consent', !!c.marketing_consent, t('cf.consent_t'), t('cf.consent_s'))}
      ${field(t('f.consent_source'), input('consent_source', c.consent_source || '', { placeholder: t('cf.source_ph') }))}
      <div class="section-t">${t('f.notes')}</div>
      ${textarea('notes', c.notes || '', { rows: 3, dir: 'auto' })}
      <div id="cf-dup"></div>
      <input type="hidden" name="force" value="">
    </form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="cf-form" id="cf-ok">${ico('check')}${edit ? t('a.save') : t('cf.create')}</button>`
  });
}
on('cf-save', async (form) => {
  const d = formData(form);
  const ok = $('#cf-ok'); ok.disabled = true;
  const edit = CB.customerEdit;
  try {
    if (!d.assigned_user_id && d.assigned_user_id !== undefined && !edit) delete d.assigned_user_id;
    const body = Object.assign({}, d, { force: d.force === '1' });
    let r;
    if (edit) {
      // only send what changed — every change is audited
      const diff = {};
      for (const k of Object.keys(d)) {
        if (k === 'force') continue;
        const before = edit[k] === null || edit[k] === undefined ? '' : (k === 'birth_date' ? String(edit[k]).slice(0, 10) : edit[k]);
        if (k === 'marketing_consent') { if (!!edit[k] !== d[k]) diff[k] = d[k]; continue; }
        if (String(before) !== String(d[k])) diff[k] = d[k] === '' ? null : d[k];
      }
      if (!Object.keys(diff).length) { closeAll(); return; }
      r = await patch('/customers/' + edit.id, diff);
    } else r = await post('/customers', body);
    closeAll();
    toast(edit ? t('a.saved') : t('cf.created'), 'ok');
    changed('customer');
    if (CB.customer) CB.customer(r); else if (!edit) navigate('/kunden/' + r.id);
  } catch (e) {
    ok.disabled = false;
    if (e.code === 'possible_duplicate') {
      const list = (e.data && e.data.candidates) || [];
      mount($('#cf-dup'), html`<div class="kc-warn w mt4" style="border-radius:12px;border:1px solid #fae3b5;flex-direction:column;align-items:stretch">
        <div class="row">${ico('alert')}<span>${t('cf.dup', { n: list.length })}</span></div>
        <div class="list mt2" style="background:#fff;border-radius:10px">${join(list, (u) => html`<div class="li"><span class="main-t"><b>${fullName(u)}</b>
          <small>${[u.city, u.phone, u.email].filter(Boolean).join(' · ')}</small></span><a class="btn xs" href="/kunden/${u.id}" data-nav data-act="close-all">${t('cf.open_existing')}</a></div>`)}</div>
        <button type="button" class="btn sm mt2" data-act="cf-force" style="align-self:flex-start">${t('cf.create_anyway')}</button></div>`);
    } else toastErr(e);
  }
});
on('cf-force', () => { const f = $('#cf-form'); f.querySelector('[name=force]').value = '1'; f.requestSubmit(); });
on('close-all', () => closeAll());

// ---------------------------------------------------------------------------
// Task / Wiedervorlage without a contract date
// ---------------------------------------------------------------------------
export async function taskForm(o) {
  const x = o || {};
  const members = (canFull('customers.edit') || can('team.manage')) ? await team().catch(() => []) : [];
  CB.task = x.onSaved || null;
  modal({
    title: t('tf.title'), sub: x.customer ? fullName(x.customer) : '',
    body: html`<form id="tf-form" data-submit="tf-save">
      <input type="hidden" name="customer_id" value="${x.customer ? x.customer.id : ''}">
      <input type="hidden" name="contract_id" value="${x.contractId || ''}">
      <div class="form-grid">
        ${field(t('f.title') + ' *', input('title', x.title || '', { required: true, placeholder: t('tf.ph'), dir: 'auto' }), { cls: 'span2' })}
        ${field(t('f.due'), input('due_date', addDays(today(), 1), { type: 'date' }))}
        ${members.length ? field(t('f.assignee'), select('user_id', members.filter((u) => u.status === 'active').map((u) => [u.id, u.name]), S.me.id)) : ''}
        ${field(t('f.note'), textarea('note', '', { rows: 3, dir: 'auto' }), { cls: 'span2' })}
      </div></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="tf-form">${t('a.save')}</button>`
  });
}
on('tf-save', async (form) => {
  const d = formData(form);
  try { const r = await post('/tasks', d); closeAll(); toast(t('tf.saved'), 'ok'); changed('task'); if (CB.task) CB.task(r); }
  catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Contract edit (dates are audited; cancel_deadline is computed by the database)
// ---------------------------------------------------------------------------
export async function contractForm(k, o) {
  const x = o || {};
  const provs = await providers().catch(() => []);
  CB.contract = x.onSaved || null;
  CB.contractRow = k;
  const canDates = can('contracts.edit.dates'), canStatus = can('contracts.change.status');
  const d10 = (v) => (v ? String(v).slice(0, 10) : '');
  modal({
    title: t('kf.edit'), sub: html`${fullName(k)} · ${t('svc.' + k.service_type)}`, size: 'wide',
    body: html`<form id="kf-form" data-submit="kf-save">${providerDatalist(provs)}
      <div class="form-grid three">
        ${field(t('f.service'), canDates ? select('service_type', svcOptions(), k.service_type) : input('x', t('svc.' + k.service_type), { readonly: true }))}
        ${field(t('f.provider'), input('provider_name', k.provider_name, { list: 'prov-list', readonly: !canDates }))}
        ${field(t('f.contract_number'), input('contract_number', k.contract_number, { dir: 'ltr', readonly: !canDates }))}
        ${field(t('f.tariff'), input('tariff_name', k.tariff_name, { readonly: !canDates }))}
        ${field(t('f.meter'), input('meter_number', k.meter_number, { dir: 'ltr', readonly: !canDates }))}
        ${field(t('f.policy'), input('policy_number', k.policy_number, { dir: 'ltr', readonly: !canDates }))}
      </div>
      <div class="section-t">${t('kf.dates')}</div>
      <div class="form-grid three">
        ${field(t('f.signed'), input('signed_date', d10(k.signed_date), { type: 'date', readonly: !canDates }))}
        ${field(t('f.start'), input('start_date', d10(k.start_date), { type: 'date', readonly: !canDates, input: 'kf-calc' }))}
        ${field(t('f.end') + ' *', input('end_date', d10(k.end_date), { type: 'date', required: true, readonly: !canDates, input: 'kf-calc' }))}
        ${field(t('f.notice'), input('notice_period_days', k.notice_period_days, { type: 'number', min: 0, max: 365, readonly: !canDates, input: 'kf-calc' }), { hint: t('kf.notice_hint') })}
        ${field(t('f.lead'), input('reminder_lead_days', k.reminder_lead_days, { type: 'number', min: 0, max: 365, readonly: !canDates }))}
        ${field(t('f.consumption'), input('consumption_kwh', k.consumption_kwh, { type: 'number', min: 0, readonly: !canDates }))}
      </div>
      <div class="deadline-box" id="kf-deadline"></div>
      ${canStatus ? html`<div class="section-t">${t('kf.provider_status')}</div>
      <div class="form-grid">
        ${field(t('f.submission'), select('submission_status', ['submitted', 'review', 'confirmed', 'rejected'].map((s) => [s, t('sub.' + s)]), k.submission_status, { change: 'kf-sub' }))}
        ${field(t('f.reason'), input('rejection_reason', k.rejection_reason || '', { placeholder: t('kf.reason_ph') }), { cls: k.submission_status === 'rejected' ? '' : 'kf-reason', hint: '' })}
      </div>` : ''}
      ${canDates ? toggleRow('reminder_muted', !!k.reminder_muted, t('kf.mute'), t('kf.mute_s')) : ''}
      <p class="f12 muted mt3">${ico('history', 'sm')} ${t('kf.audit')}</p>
    </form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="kf-form">${t('a.save')}</button>`
  });
  calcDeadline($('#kf-form'), '#kf-deadline');
  const rr = $('#kf-form .kf-reason'); if (rr) rr.style.display = 'none';
}
export function deadlineOf(end, notice) {
  if (!end) return null;
  const n = parseInt(notice, 10);
  return addDays(end, -(isNaN(n) ? 42 : n));
}
export function calcDeadline(form, target) {
  const el = $(target); if (!form || !el) return;
  const end = form.querySelector('[name=end_date]').value;
  const dl = deadlineOf(end, form.querySelector('[name=notice_period_days]').value);
  if (!dl) { el.innerHTML = String(html`${ico('clock', 'lg')}<div><small>${t('f.deadline')}</small><b>—</b><small>${t('kf.need_end')}</small></div>`); return; }
  const days = Math.round((new Date(dl + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
  el.innerHTML = String(html`${ico('clock', 'lg')}<div class="grow"><small>${t('f.deadline')}</small><b class="ltr">${fmtDate(dl)}</b>
    <small>${days < 0 ? t('u.overdue', { n: -days }) : t('u.in_days', { n: days })}</small></div>`);
}
on('kf-calc', () => calcDeadline($('#kf-form'), '#kf-deadline'));
on('kf-sub', (el) => { const r = $('#kf-form [name=rejection_reason]'); if (r) r.closest('.field').style.display = el.value === 'rejected' ? '' : 'none'; });
on('kf-save', async (form) => {
  const d = formData(form);
  const k = CB.contractRow;
  const diff = {};
  const d10 = (v) => (v === null || v === undefined ? '' : String(v).slice(0, 10));
  for (const key of Object.keys(d)) {
    if (key === 'x') continue;
    if (key === 'reminder_muted') { if (!!k.reminder_muted !== d[key]) diff[key] = d[key]; continue; }
    const before = /date$/.test(key) ? d10(k[key]) : (k[key] === null || k[key] === undefined ? '' : String(k[key]));
    if (before !== String(d[key])) diff[key] = d[key] === '' ? null : d[key];
  }
  if (diff.submission_status === 'rejected' && !d.rejection_reason) { toast(t('kf.reason_needed'), 'err'); return; }
  if (!Object.keys(diff).length) { closeAll(); return; }
  try { const r = await patch('/contracts/' + k.id, diff); closeAll(); toast(t('a.saved'), 'ok'); changed('contract'); if (CB.contract) CB.contract(r); }
  catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Umzug (move)
// ---------------------------------------------------------------------------
export function moveForm(c, o) {
  CB.move = (o || {}).onSaved || null;
  modal({
    title: t('mv.title'), sub: fullName(c),
    body: html`<form id="mv-form" data-submit="mv-save"><input type="hidden" name="id" value="${c.id}">
      <p class="sec mb4">${t('mv.text')}</p>
      <div class="form-grid">
        ${field(t('mv.date') + ' *', input('moved_at', today(), { type: 'date', required: true }))}
        <div></div>
        ${field(t('mv.street'), input('street', '', { dir: 'auto' }), { cls: 'span2' })}
        ${field(t('f.postal_code'), input('postal_code', '', { dir: 'ltr' }))}
        ${field(t('f.city'), input('city', '', { dir: 'auto' }))}
      </div></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="mv-form">${ico('truck')}${t('mv.save')}</button>`
  });
}
on('mv-save', async (form) => {
  const d = formData(form);
  try { const r = await post('/customers/' + d.id + '/move', d); closeAll(); toast(t('mv.saved', { n: r.affected_contracts }), 'ok'); changed('customer'); if (CB.move) CB.move(r); }
  catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Merge another customer into this one
// ---------------------------------------------------------------------------
export function mergeForm(c, o) {
  CB.merge = (o || {}).onSaved || null;
  CB.mergeTarget = c;
  modal({
    title: t('mg.title'), sub: fullName(c), size: 'wide',
    body: html`<p class="sec mb3">${t('mg.text', { name: fullName(c) })}</p>
      <div class="cust-pick"><div class="input-icon">${ico('search')}<input class="input" id="mg-q" placeholder="${t('mg.search')}" data-input="mg-search" autocomplete="off" dir="auto"></div>
      <div id="mg-res"></div></div><div id="mg-pick" class="mt3"></div>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn danger" id="mg-ok" data-act="mg-do" disabled>${ico('merge')}${t('mg.do')}</button>`
  });
}
const mgSearch = debounce(async (q) => {
  const box = $('#mg-res'); if (!box) return;
  if (q.length < 2) { box.innerHTML = ''; return; }
  const r = await get('/search?q=' + encodeURIComponent(q)).catch(() => ({ customers: [] }));
  const list = r.customers.filter((u) => u.id !== CB.mergeTarget.id);
  mount(box, list.length ? html`<div class="cust-results">${join(list, (u) => html`<button data-act="mg-pick" data-id="${u.id}" data-name="${fullName(u)}" data-sub="${[u.city, u.phone, u.email].filter(Boolean).join(' · ')}">${avatar(fullName(u), 'sm')}<span class="grow"><b>${fullName(u)}</b><small class="muted"> ${[u.city, u.phone].filter(Boolean).join(' · ')}</small></span></button>`)}</div>` : '');
}, 220);
on('mg-search', (el) => mgSearch(el.value.trim()));
on('mg-pick', (el) => {
  CB.mergeSource = el.dataset.id;
  mount($('#mg-res'), '');
  mount($('#mg-pick'), html`<div class="picked">${avatar(el.dataset.name, 'sm')}<div class="grow"><b>${el.dataset.name}</b><div class="f12 muted">${el.dataset.sub}</div></div>${ico('arrowRight', 'dir')}<b>${fullName(CB.mergeTarget)}</b></div>
    <p class="f13 sec mt3">${t('mg.what')}</p>`);
  $('#mg-ok').disabled = false;
});
on('mg-do', async () => {
  try { await post('/customers/' + CB.mergeTarget.id + '/merge', { source_id: CB.mergeSource }); closeAll(); toast(t('mg.done'), 'ok'); changed('customer'); if (CB.merge) CB.merge(); }
  catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------
export function feedbackForm() {
  modal({
    title: t('fb.title'), sub: t('fb.sub'),
    body: html`<form id="fb-form" data-submit="fb-save">${textarea('message', '', { rows: 6, placeholder: t('fb.ph'), dir: 'auto' })}</form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="fb-form">${ico('send')}${t('fb.send')}</button>`
  });
}
on('fb-save', async (form) => {
  const d = formData(form);
  if (!d.message.trim()) return;
  try { await post('/feedback', d); closeAll(); toast(t('fb.thanks'), 'ok'); } catch (e) { toastErr(e); }
});

/** <datalist> with the provider directory for autocompletion. */
export function providerDatalist(list) {
  return raw('<datalist id="prov-list">' + (list || []).map((p) => '<option value="' + String(p.name).replace(/"/g, '&quot;') + '">').join('') + '</datalist>');
}
export { errMsg };
