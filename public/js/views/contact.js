/*
 * Contact flows shared by every work list: one-click phone / WhatsApp / e-mail,
 * then "how did it go?" — the outcome closes the loop (renewed → successor,
 * refused → competitor contract, postponed / no answer → follow-up).
 */
import { html, raw, join, on, $, formData } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can } from '../core/state.js';
import { post } from '../core/api.js';
import { ico, modal, field, input, select, textarea, toast, toastErr, svc, closeAll } from '../core/ui.js';
import { fmtDate, waNumber, addDays, today } from '../core/format.js';

export const fullName = (r) => (r ? [r.first_name, r.last_name].filter(Boolean).join(' ') : '') || '—';

// Rows are registered so a click handler finds its data without serialising it into the DOM.
const REG = new Map();
export function reg(row) {
  const key = row ? (row.id || row.customer_id) : '';
  if (key) REG.set(String(key), row);
  return key || '';
}
export const regGet = (id) => REG.get(String(id));
const listeners = new Set();
/** Views subscribe to refresh after an outcome / follow-up / task change. */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function changed(what) { listeners.forEach((f) => { try { f(what); } catch (_) { /* ignore */ } }); }

export function waText(row) {
  const name = row.first_name ? (row.salutation ? row.salutation + ' ' + row.last_name : row.first_name) : '';
  const parts = ['Hallo ' + (name || '') + ','];
  if (row.service_type && row.cancel_deadline) {
    parts.push('Ihr ' + svcDe(row.service_type) + '-Vertrag' + (row.provider_name ? ' bei ' + row.provider_name : '') +
      ' kann noch bis zum ' + fmtDate(row.cancel_deadline) + ' gekündigt werden. Sollen wir gemeinsam ein besseres Angebot prüfen?');
  } else parts.push('ich melde mich kurz wegen Ihrer Verträge.');
  parts.push('Viele Grüße\n' + (S.me ? S.me.name + '\n' + S.me.company : ''));
  return parts.join('\n\n');
}
const DE_SVC = { electricity: 'Strom', gas: 'Gas', internet: 'Internet', mobile: 'Mobilfunk', kfz: 'Kfz', health: 'Kranken',
  liability: 'Haftpflicht', home: 'Hausrat', legal: 'Rechtsschutz', other: '' };
const svcDe = (s) => DE_SVC[s] || '';

/** Phone, WhatsApp, e-mail (+ outcome when a contract is known). */
export function contactActs(row, o) {
  const x = o || {};
  const id = reg(x.prompt === false ? Object.assign({}, row, { noPrompt: true }) : row);
  const wa = row.whatsapp || row.phone;
  return html`<div class="acts">
    ${row.phone ? html`<button class="qa" data-act="c-call" data-id="${id}" data-tip="${t('c.call')}" aria-label="${t('c.call')}">${ico('phone')}</button>` : ''}
    ${wa ? html`<button class="qa wa" data-act="c-wa" data-id="${id}" data-tip="WhatsApp" aria-label="WhatsApp">${ico('wa')}</button>` : ''}
    ${row.email ? html`<button class="qa" data-act="c-mail" data-id="${id}" data-tip="${t('c.mail')}" aria-label="${t('c.mail')}">${ico('mail')}</button>` : ''}
    ${x.outcome !== false && x.contractId && can('contracts.change.status') ? html`<button class="qa ok" data-act="c-outcome" data-id="${id}" data-cid="${x.contractId}" data-tip="${t('c.outcome')}" aria-label="${t('c.outcome')}">${ico('checkCircle')}</button>` : ''}
    ${x.extra || ''}
  </div>`;
}

function afterContact(row, channel) {
  const cid = row.contract_id || (row.cancel_deadline || row.service_type ? row.id : null);
  if (!cid || row.noPrompt || !can('contracts.change.status') || row.type === 'task' || row.kind) return;
  setTimeout(() => openOutcome(Object.assign({}, row, { id: cid }), { channel }), 900);
}
on('c-call', (el) => {
  const r = regGet(el.dataset.id); if (!r) return;
  window.location.href = 'tel:' + String(r.phone).replace(/[^0-9+]/g, '');
  afterContact(r, 'phone');
});
on('c-wa', (el) => {
  const r = regGet(el.dataset.id); if (!r) return;
  window.open('https://wa.me/' + waNumber(r.whatsapp || r.phone) + '?text=' + encodeURIComponent(waText(r)), '_blank', 'noopener');
  afterContact(r, 'whatsapp');
});
on('c-mail', (el) => {
  const r = regGet(el.dataset.id); if (!r) return;
  const subj = r.service_type ? 'Ihr ' + svcDe(r.service_type) + '-Vertrag' + (r.provider_name ? ' bei ' + r.provider_name : '') : '';
  window.location.href = 'mailto:' + encodeURIComponent(r.email) + '?subject=' + encodeURIComponent(subj) + '&body=' + encodeURIComponent(waText(r));
  afterContact(r, 'email');
});
on('c-outcome', (el) => {
  const r = regGet(el.dataset.id) || {};
  openOutcome(Object.assign({}, r, { id: el.dataset.cid || r.id }), {});
});

// ---------------------------------------------------------------------------
// Outcome dialog
// ---------------------------------------------------------------------------
const OUT = [
  ['renewed', 'checkCircle', 'success', 'var(--success-bg)', 'var(--success)'],
  ['refused', 'x', 'danger', 'var(--danger-bg)', 'var(--danger)'],
  ['postponed', 'calendar', 'accent', 'var(--accent-bg)', 'var(--accent)'],
  ['no_answer', 'phone', 'warning', 'var(--warning-bg)', '#d98200']
];
export function openOutcome(k, o) {
  const x = o || {};
  const m = modal({
    title: t('oc.title'), size: 'wide',
    sub: html`${fullName(k)}${k.service_type ? html` · ${svc(k.service_type)}` : ''}${k.provider_name ? html` · ${k.provider_name}` : ''}${k.cancel_deadline ? html` · ${t('f.deadline')} <bdi class="ltr">${fmtDate(k.cancel_deadline)}</bdi>` : ''}`,
    body: html`<form data-submit="oc-save" id="oc-form">
      <input type="hidden" name="cid" value="${k.id}">
      <div class="choice-grid" id="oc-choices">${join(OUT, ([key, ic, , bg, fg]) => html`
        <button type="button" class="choice" data-act="oc-pick" data-v="${key}"><span class="c-ico" style="background:${raw(bg)};color:${raw(fg)}">${ico(ic)}</span>
          <span><b>${t('oc.' + key)}</b><small>${t('oc.' + key + '_d')}</small></span></button>`)}</div>
      <input type="hidden" name="outcome" value="">
      <div id="oc-fields" class="mt4"></div>
    </form>`,
    foot: html`<span class="left f13 muted">${t('oc.audit')}</span><button class="btn" data-modal-close>${t('a.cancel')}</button>
      <button class="btn primary" form="oc-form" type="submit" id="oc-ok" disabled>${ico('check')}${t('a.save')}</button>`
  });
  m.el.dataset.ctx = JSON.stringify({ provider: k.provider_name || '', channel: x.channel || 'phone' });
  OUTCOME_CB = x.onDone || null;
  return m;
}
let OUTCOME_CB = null;
on('oc-pick', (el) => {
  const form = $('#oc-form'); if (!form) return;
  const v = el.dataset.v;
  form.querySelectorAll('#oc-choices .choice').forEach((b) => { b.style.borderColor = b === el ? 'var(--accent)' : ''; b.style.background = b === el ? 'var(--accent-bg)' : ''; });
  form.querySelector('[name=outcome]').value = v;
  const ctx = JSON.parse(form.closest('.overlay').dataset.ctx || '{}');
  const ch = select('channel', [['phone', t('ch.phone')], ['whatsapp', 'WhatsApp'], ['email', t('ch.email')], ['letter', t('ch.letter')]], ctx.channel);
  let f;
  if (v === 'renewed') f = html`<div class="form-grid">
      ${field(t('oc.new_provider'), input('provider_name', ctx.provider, { placeholder: ctx.provider }), { hint: t('oc.same_provider') })}
      ${field(t('f.tariff'), input('tariff_name', ''))}
      ${field(t('oc.months'), select('duration_months', [[12, '12'], [24, '24'], [36, '36']], 24))}
      ${field(t('f.channel'), ch)}
      ${field(t('f.note'), textarea('note', '', { rows: 2 }), { cls: 'span2' })}</div>`;
  else if (v === 'refused') f = html`<div class="form-grid">
      ${field(t('oc.competitor'), input('new_provider', '', { placeholder: t('oc.competitor_ph') }), { hint: t('oc.competitor_hint'), cls: 'span2' })}
      ${field(t('oc.months'), select('duration_months', [[12, '12'], [24, '24'], [36, '36']], 24))}
      ${field(t('f.channel'), ch)}
      ${field(t('f.note'), textarea('note', '', { rows: 2 }), { cls: 'span2' })}</div>`;
  else f = html`<div class="form-grid">
      ${field(t('oc.followup'), input('follow_up_date', addDays(today(), v === 'no_answer' ? 2 : 7), { type: 'date' }))}
      ${field(t('f.channel'), ch)}
      ${field(t('f.note'), textarea('note', '', { rows: 2, placeholder: t('oc.note_ph') }), { cls: 'span2' })}</div>`;
  form.querySelector('#oc-fields').innerHTML = String(f);
  $('#oc-ok').disabled = false;
});
on('oc-save', async (form) => {
  const d = formData(form);
  if (!d.outcome) return;
  const btn = $('#oc-ok'); btn.disabled = true;
  try {
    const r = await post('/contracts/' + d.cid + '/outcome', d);
    closeAll();
    toast(t('oc.saved_' + d.outcome) || t('a.saved'), 'ok');
    if (OUTCOME_CB) OUTCOME_CB(r);
    changed('outcome');
  } catch (e) { btn.disabled = false; toastErr(e); }
});

// ---------------------------------------------------------------------------
// Follow-up (Wiedervorlage) on a contract
// ---------------------------------------------------------------------------
export function openFollowup(k, o) {
  const x = o || {};
  modal({
    title: t('fu.title'), sub: html`${fullName(k)}${k.provider_name ? html` · ${k.provider_name}` : ''}`,
    body: html`<form data-submit="fu-save" id="fu-form"><input type="hidden" name="cid" value="${k.id}">
      <div class="row gap2 wrap mb3">${join([[1, t('fu.tomorrow')], [3, t('fu.in3')], [7, t('fu.week')], [14, t('fu.2weeks')], [30, t('fu.month')]],
        ([n, l]) => html`<button type="button" class="pill" data-act="fu-quick" data-n="${n}">${l}</button>`)}</div>
      <div class="form-grid">${field(t('f.date'), input('follow_up_date', k.follow_up_date ? String(k.follow_up_date).slice(0, 10) : addDays(today(), 3), { type: 'date', required: true }))}
      ${field(t('f.note'), textarea('follow_up_note', k.follow_up_note || '', { rows: 3 }), { cls: 'span2' })}</div></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" form="fu-form" type="submit">${t('a.save')}</button>`
  });
  FU_CB = x.onDone || null;
}
let FU_CB = null;
on('fu-quick', (el) => { const f = $('#fu-form'); if (f) f.querySelector('[name=follow_up_date]').value = addDays(today(), +el.dataset.n); });
on('fu-save', async (form) => {
  const d = formData(form);
  try {
    await post('/contracts/' + d.cid + '/followup', d);
    closeAll(); toast(t('fu.saved'), 'ok'); if (FU_CB) FU_CB(); changed('followup');
  } catch (e) { toastErr(e); }
});
/** Marks a follow-up (contract) or task as done. */
export async function doneFollowup(type, id) {
  try {
    if (type === 'task') await post('/tasks/' + id + '/done');
    else await post('/contracts/' + id + '/followup', { clear: true });
    toast(t('fu.done'), 'ok');
    changed('followup');
    return true;
  } catch (e) { toastErr(e); return false; }
}
