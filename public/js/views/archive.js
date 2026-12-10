/*
 * Vertrag archivieren (spec 5.4): upload first → extraction → verification
 * (preview beside the fields, confidence per field, low confidence left empty)
 * → live cancel deadline → duplicate check → save (customer, document and
 * contract, all linked) → "second contract from this document".
 */
import { html, raw, join, mount, on, $, $$, formData, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, providers as loadProviders } from '../core/state.js';
import { get, post } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, modal, field, input, select, toast, toastErr, svcOptions, avatar, closeAll, errMsg, SECTOR_OF } from '../core/ui.js';
import { fmtDate, fmtBytes, today, addDays, addMonths } from '../core/format.js';
import { extractText, parse, LOW } from '../core/extract.js';
import { fullName, changed } from './contact.js';
import { uploadDoc, ACCEPT } from './docview.js';
import { deadlineOf, providerDatalist } from './forms.js';

let A = null;   // the open flow

export async function openArchive(o) {
  const x = o || {};
  const provs = await loadProviders().catch(() => []);
  A = { opts: x, provs, file: null, url: null, text: '', method: null, fields: {}, customer: x.customer || x.suggestedCustomer || null, lock: !!x.customer, newCustomer: false,
    docId: x.documentId || null, dupOk: false, saving: false, step: x.documentId || x.manual ? 'verify' : 'upload' };
  A.modal = modal({ size: 'full', dismissable: false, body: '', onClose: () => { if (A && A.url) URL.revokeObjectURL(A.url); A = null; } });
  A.modal.el.querySelector('.modal-body').style.cssText = 'padding:0;display:flex;flex-direction:column;min-height:0';
  if (A.step === 'upload') paintUpload(); else { paintVerify(); if (x.documentId) loadExisting(x.documentId); }
}

function head(title, sub) {
  return html`<div class="modal-head" style="padding:16px 22px;border-bottom:1px solid var(--border)"><div class="grow"><h3>${title}</h3>${sub ? html`<p>${sub}</p>` : ''}</div>
    <button class="btn ghost icon sm x" data-act="ar-close" aria-label="${t('a.close')}">${ico('x')}</button></div>`;
}

// ---------------------------------------------------------------------------
// Step 1 — upload (manual entry below, never above)
// ---------------------------------------------------------------------------
function paintUpload() {
  A.modal.set(html`${head(t('ar.title'), A.customer ? t('ar.for', { name: fullName(A.customer) }) : t('ar.sub'))}
    <div style="flex:1;display:flex;flex-direction:column;min-height:0;background:#eef1f7">
      <label class="dropzone" id="ar-drop" style="margin:22px 22px 12px">
        <span class="dz-ico">${ico('upload')}</span>
        <b>${t('ar.drop')}</b><span>${t('ar.drop_t')}</span>
        <span class="row gap2 mt2"><span class="badge">PDF</span><span class="badge">JPG / PNG</span><span class="badge">${t('ar.scan')}</span><span class="badge">max. 15 MB</span></span>
        <input type="file" hidden accept="${ACCEPT}" data-change="ar-file">
      </label>
      <div class="center" style="padding:0 22px 22px"><button class="btn ghost" data-act="ar-manual">${ico('edit')}${t('ar.manual')}</button></div>
    </div>`);
  const dz = $('#ar-drop');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) takeFile(f); });
}
on('ar-file', (el) => { const f = el.files[0]; if (f) takeFile(f); });
on('ar-manual', () => { A.step = 'verify'; paintVerify(); });
on('ar-close', async () => {
  if (A && (A.file || Object.keys(A.fields).length) && !A.saved) {
    const { confirmDialog } = await import('../core/ui.js');
    if (!(await confirmDialog({ title: t('ar.discard'), text: t('ar.discard_t'), ok: t('ar.discard_ok'), danger: true }))) return;
  }
  if (A) A.modal.close();
});

function takeFile(f) {
  if (f.size > 15 * 1024 * 1024) { toast(t('err.file_too_large'), 'err'); return; }
  if (!/^(application\/pdf|image\/(png|jpe?g|webp)|text\/plain)$/.test(f.type) && !/\.(pdf|png|jpe?g|webp|txt)$/i.test(f.name)) { toast(t('err.file_required_or_type_not_allowed'), 'err'); return; }
  A.file = f;
  if (A.url) URL.revokeObjectURL(A.url);
  A.url = URL.createObjectURL(f);
  A.step = 'verify';
  paintVerify();
  runExtraction();
}

async function loadExisting(id) {
  try {
    const r = await get('/documents/' + id);
    const d = r.document;
    A.existing = d;
    if (d.customer_id && !A.customer) {
      try { A.customer = (await get('/customers/' + d.customer_id)).customer; } catch (_) { /* scope */ }
    }
    const l = await get('/documents/' + id + '/link');
    A.remoteUrl = l.url; A.remoteMime = d.mime_type; A.remoteName = d.file_name;
    paintVerify();
    // read the stored file itself (PDF text layer / OCR); stored text is the fallback
    if (/pdf|^image\//.test(d.mime_type || '')) {
      try {
        const blob = await (await fetch(l.url, { credentials: 'same-origin' })).blob();
        if (!A) return;
        await runExtraction(new File([blob], d.file_name, { type: d.mime_type }));
        if (A && Object.keys(A.fields).length) return;
      } catch (_) { /* fall back to the stored text */ }
    }
    if (!A) return;
    if (d.extracted_text) { A.text = d.extracted_text; A.method = 'stored'; applyParse(); }
    else status('warn', t('ar.no_text_stored'));
  } catch (e) { status('err', errMsg(e)); }
}

// ---------------------------------------------------------------------------
// Step 2 — verification
// ---------------------------------------------------------------------------
function preview() {
  if (A.url && A.file) {
    return html`<div class="preview"><div class="pv-bar">${ico('file')}<b class="trunc grow">${A.file.name}</b><span class="muted">${fmtBytes(A.file.size)}</span>
      <label class="btn xs">${ico('refresh')}${t('ar.replace')}<input type="file" hidden accept="${ACCEPT}" data-change="ar-file"></label></div>
      ${/^image\//.test(A.file.type) ? html`<div style="flex:1;overflow:auto;padding:16px"><img src="${A.url}" alt="" style="max-width:100%;margin:0 auto;border-radius:8px;box-shadow:var(--sh-md)"></div>`
        : A.file.type === 'application/pdf' ? html`<iframe src="${A.url}" title="${A.file.name}"></iframe>`
        : html`<pre class="code" style="margin:16px;white-space:pre-wrap;overflow:auto">${A.text}</pre>`}</div>`;
  }
  if (A.remoteUrl) {
    return html`<div class="preview"><div class="pv-bar">${ico('paperclip')}<b class="trunc grow">${A.remoteName}</b></div>
      ${/^image\//.test(A.remoteMime) ? html`<div style="flex:1;overflow:auto;padding:16px"><img src="${A.remoteUrl}" alt="" style="max-width:100%;margin:0 auto"></div>` : html`<iframe src="${A.remoteUrl}" title="${A.remoteName}"></iframe>`}</div>`;
  }
  return html`<label class="dropzone" id="ar-drop2">${raw('')}<span class="dz-ico">${ico('upload')}</span><b>${t('ar.attach_later')}</b><span>${t('ar.attach_later_t')}</span>
    <input type="file" hidden accept="${ACCEPT}" data-change="ar-file"></label>`;
}

const conf = (k) => A.fields[k];
function cf(name, label, control, o) {
  const x = o || {};
  const f = conf(name);
  let badge = '', chip = '';
  if (f) {
    const lvl = f.confidence >= 0.85 ? 'hi' : f.confidence >= LOW ? 'mid' : 'lo';
    badge = html`<span class="conf ${lvl}" data-tip="${t('ar.confidence')}">${Math.round(f.confidence * 100)} %</span>`;
    if (lvl === 'lo') chip = html`<button type="button" class="suggest-chip" data-act="ar-take" data-f="${name}">${ico('sparkles', 'sm')}${t('ar.suggest', { v: display(name, f.value) })}</button>`;
  }
  return html`<div class="field ${x.cls || ''}"><label>${label}${badge}</label>${control}${chip}${x.hint ? html`<span class="hint">${x.hint}</span>` : ''}</div>`;
}
function display(name, v) {
  if (/date/.test(name)) return fmtDate(v);
  if (name === 'service_type') return t('svc.' + v);
  if (name === 'notice_period_days') return t('cr.days', { n: v });
  if (name === 'duration_months') return v + ' ' + t('ar.months');
  return v;
}
/** value for an input: extracted values ≥ LOW are filled, lower ones stay empty (orange). */
function val(name, fallback) {
  const f = conf(name);
  if (f && f.confidence >= LOW) return f.value;
  return fallback === undefined ? '' : fallback;
}
const lowCls = (name) => { const f = conf(name); return f && f.confidence < LOW ? 'low' : ''; };

function paintVerify() {
  const c = A.customer;
  const sector = SECTOR_OF[val('service_type', A.prefill && A.prefill.service_type) || 'electricity'];
  A.modal.set(html`${head(A.second ? t('ar.second_title') : t('ar.verify'), t('ar.verify_sub'))}
  <div class="archive" style="flex:1;min-height:0">
    <div class="ar-left">${preview()}</div>
    <div class="ar-right"><div class="ar-scroll">
      <div id="ar-status"></div>
      <form id="ar-form" data-submit="ar-save" autocomplete="off">${providerDatalist(A.provs)}
        <div class="section-t" style="margin-top:0">${ico('user', 'sm')}${t('ar.customer')}</div>
        <div id="ar-cust">${custBlock()}</div>
        <div class="section-t">${ico('file', 'sm')}${t('ar.contract')}</div>
        <div class="form-grid">
          ${cf('service_type', t('f.service') + ' *', select('service_type', svcOptions(), val('service_type', (A.prefill && A.prefill.service_type) || 'electricity'), { cls: lowCls('service_type'), change: 'ar-svc' }))}
          ${cf('provider_name', t('f.provider'), input('provider_name', val('provider_name', A.prefill && A.prefill.provider_name), { list: 'prov-list', cls: lowCls('provider_name'), input: 'ar-prov', dir: 'auto' }))}
          ${cf('contract_number', t('f.contract_number'), input('contract_number', val('contract_number', A.prefill && A.prefill.contract_number), { dir: 'ltr', cls: lowCls('contract_number') }))}
          ${cf('tariff_name', t('f.tariff'), input('tariff_name', val('tariff_name', A.prefill && A.prefill.tariff_name), { cls: lowCls('tariff_name'), dir: 'auto' }))}
          ${sector === 'energy' ? cf('meter_number', t('f.meter'), input('meter_number', val('meter_number'), { dir: 'ltr', cls: lowCls('meter_number') })) : ''}
          ${sector === 'insurance' ? cf('policy_number', t('f.policy'), input('policy_number', val('policy_number'), { dir: 'ltr', cls: lowCls('policy_number') })) : ''}
        </div>
        <div class="section-t">${ico('calendar', 'sm')}${t('ar.dates')}</div>
        <div class="form-grid">
          ${cf('signed_date', t('f.signed'), input('signed_date', val('signed_date', ''), { type: 'date', cls: lowCls('signed_date') }), { hint: t('ar.signed_hint') })}
          ${cf('start_date', t('f.start'), input('start_date', val('start_date', A.prefill && A.prefill.start_date), { type: 'date', cls: lowCls('start_date'), input: 'ar-calc' }))}
          ${cf('duration_months', t('f.duration'), select('duration_months', [['', '—'], ['1', '1'], ['12', '12'], ['24', '24'], ['36', '36']], String(val('duration_months', '')), { cls: lowCls('duration_months'), change: 'ar-dur' }))}
          ${cf('end_date', t('f.end') + ' *', input('end_date', val('end_date', A.prefill && A.prefill.end_date), { type: 'date', required: true, cls: lowCls('end_date'), input: 'ar-calc' }))}
          ${cf('notice_period_days', t('f.notice'), input('notice_period_days', val('notice_period_days', A.prefill && A.prefill.notice_period_days), { type: 'number', min: 0, max: 365, cls: lowCls('notice_period_days'), input: 'ar-calc', placeholder: '42' }), { hint: t('ar.notice_hint') })}
          ${field(t('f.lead'), input('reminder_lead_days', S.me.defaultLeadDays || 60, { type: 'number', min: 0, max: 365 }), { hint: t('ar.lead_hint') })}
        </div>
        <div class="deadline-box" id="ar-deadline"></div>
        <div class="section-t">${ico('send', 'sm')}${t('kf.provider_status')}</div>
        <div class="form-grid">
          ${field(t('f.submission'), select('submission_status', ['submitted', 'review', 'confirmed'].map((s) => [s, t('sub.' + s)]), 'submitted'))}
          ${field(t('f.consumption'), input('consumption_kwh', '', { type: 'number', min: 0, placeholder: 'kWh' }))}
        </div>
        <div id="ar-dup"></div>
      </form>
    </div>
    <div class="modal-foot" style="justify-content:space-between">
      <span class="f12 muted left">${ico('shieldCheck', 'sm')} ${t('ar.nothing_auto')}</span>
      <button class="btn" data-act="ar-close">${t('a.cancel')}</button>
      <button class="btn primary" type="submit" form="ar-form" id="ar-save">${ico('check')}${t('ar.save')}</button>
    </div></div></div>`);
  const dz = $('#ar-drop2');
  if (dz) {
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) takeFile(f); });
  }
  if (A.statusHtml) mount($('#ar-status'), A.statusHtml);
  calc();
}

function custBlock() {
  const c = A.customer;
  if (c && c.id) {
    return html`<div class="picked">${avatar(fullName(c), '', c.id)}<div class="grow"><b>${fullName(c)}</b><div class="f12 sec">${[c.street, [c.postal_code, c.city].filter(Boolean).join(' '), c.phone].filter(Boolean).join(' · ')}</div></div>
      ${A.lock || A.second ? '' : html`<button type="button" class="btn ghost xs" data-act="ar-cust-change">${t('ar.change')}</button>`}</div>`;
  }
  if (A.newCustomer) {
    return html`<div class="form-grid three">
      ${cf('salutation', t('f.salutation'), select('c_salutation', [['', '—'], ['Frau', t('sal.frau')], ['Herr', t('sal.herr')], ['Firma', t('sal.firma')]], val('salutation')))}
      ${cf('first_name', t('f.first_name') + ' *', input('c_first_name', val('first_name'), { required: true, cls: lowCls('first_name'), dir: 'auto' }))}
      ${cf('last_name', t('f.last_name') + ' *', input('c_last_name', val('last_name'), { required: true, cls: lowCls('last_name'), dir: 'auto' }))}
      ${cf('street', t('f.street'), input('c_street', val('street'), { cls: lowCls('street'), dir: 'auto' }), { cls: 'span2' })}
      ${cf('birth_date', t('f.birth_date'), input('c_birth_date', val('birth_date'), { type: 'date', cls: lowCls('birth_date') }))}
      ${cf('postal_code', t('f.postal_code'), input('c_postal_code', val('postal_code'), { dir: 'ltr', cls: lowCls('postal_code') }))}
      ${cf('city', t('f.city'), input('c_city', val('city'), { cls: lowCls('city'), dir: 'auto' }))}
      ${cf('phone', t('f.phone'), input('c_phone', val('phone'), { type: 'tel', dir: 'ltr', cls: lowCls('phone') }))}
      ${cf('email', t('f.email'), input('c_email', val('email'), { type: 'email', dir: 'ltr', cls: lowCls('email') }), { cls: 'span2' })}
    </div><button type="button" class="btn ghost xs mt2" data-act="ar-cust-search">${ico('search')}${t('ar.pick_existing')}</button>`;
  }
  const guess = [val('first_name'), val('last_name')].filter(Boolean).join(' ');
  return html`<div class="cust-pick"><div class="input-icon">${ico('search')}<input class="input" id="ar-q" value="${guess}" placeholder="${t('ar.search_cust')}" data-input="ar-search" autocomplete="off" dir="auto"></div>
    <div id="ar-res"></div></div>
    <button type="button" class="btn soft sm mt2" data-act="ar-cust-new">${ico('userPlus')}${t('ar.new_cust')}${guess ? ': ' + guess : ''}</button>`;
}
const search = debounce(async (q) => {
  const box = $('#ar-res'); if (!box) return;
  if (q.length < 2) { box.innerHTML = ''; return; }
  const r = await get('/search?q=' + encodeURIComponent(q)).catch(() => ({ customers: [] }));
  A.results = r.customers.filter((u) => u.is_active);
  mount(box, A.results.length ? html`<div class="cust-results">${join(A.results, (u, i) => html`<button type="button" data-act="ar-cust-pick" data-i="${i}">${avatar(fullName(u), 'sm', u.id)}<span class="grow"><b>${fullName(u)}</b><small class="muted"> ${[u.city, u.phone, u.email].filter(Boolean).join(' · ')}</small></span></button>`)}</div>`
    : html`<div class="cust-results"><div class="f13 muted" style="padding:10px">${t('ar.no_match')}</div></div>`);
}, 200);
on('ar-search', (el) => search(el.value.trim()));
on('ar-cust-pick', (el) => { A.customer = A.results[+el.dataset.i]; A.newCustomer = false; mount($('#ar-cust'), custBlock()); dupCheck(); });
on('ar-cust-new', () => { A.newCustomer = true; A.customer = null; mount($('#ar-cust'), custBlock()); });
on('ar-cust-search', () => { A.newCustomer = false; mount($('#ar-cust'), custBlock()); const q = $('#ar-q'); if (q) { q.focus(); search(q.value.trim()); } });
on('ar-cust-change', () => { A.customer = null; mount($('#ar-cust'), custBlock()); });

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------
function status(kind, text) {
  A.statusHtml = html`<div class="extract-status ${kind}">${kind === 'run' ? html`<span class="btn ghost xs" style="pointer-events:none;height:auto;padding:0"><span class="spin"></span></span>` : ico(kind === 'ok' ? 'checkCircle' : kind === 'warn' ? 'alert' : 'alertCircle')}<span class="grow">${text}</span></div>`;
  const el = $('#ar-status'); if (el) mount(el, A.statusHtml);
}
async function runExtraction(file) {
  status('run', t('ar.reading'));
  try {
    const r = await extractText(file || A.file, (phase, p) => status('run', (phase === 'ocr' ? t('ar.ocr') : t('ar.reading')) + ' ' + Math.round(p * 100) + ' %'));
    if (!A) return;
    A.text = r.text; A.method = r.method;
    applyParse();
  } catch (e) {
    console.warn(e);
    if (!A) return;
    status('warn', t('ar.extract_failed'));
  }
}
function applyParse() {
  const r = parse(A.text, A.provs, { method: A.method });
  A.fields = r.fields;
  const n = Object.keys(r.fields).length;
  const low = Object.values(r.fields).filter((f) => f.confidence < LOW).length;
  if (!A.customer && (r.fields.first_name || r.fields.last_name)) A.newCustomer = false;
  paintVerify();
  if (!n) status('warn', t('ar.nothing_found'));
  else status(low ? 'warn' : 'ok', t('ar.found', { n }) + (low ? ' · ' + t('ar.low', { n: low }) : '') + (A.method === 'ocr' ? ' · ' + t('ar.via_ocr') : ''));
  const q = $('#ar-q'); if (q && q.value.trim().length >= 2) search(q.value.trim());
  if (r.services.length > 1) status('warn', t('ar.multi', { list: r.services.map((s) => t('svc.' + s)).join(' + ') }));
}
on('ar-take', (el) => {
  const k = el.dataset.f, f = A.fields[k];
  const name = ['salutation', 'first_name', 'last_name', 'street', 'postal_code', 'city', 'phone', 'email', 'birth_date'].includes(k) ? 'c_' + k : k;
  const inp = $('#ar-form [name="' + name + '"]');
  if (inp) { inp.value = f.value; inp.classList.remove('low'); }
  el.remove();
  if (k === 'service_type') paintVerify();
  calc(); dupCheck();
});

// ---------------------------------------------------------------------------
// Live deadline, provider defaults, duplicate check
// ---------------------------------------------------------------------------
function calc() {
  const form = $('#ar-form'); const box = $('#ar-deadline'); if (!form || !box) return;
  const end = form.querySelector('[name=end_date]').value;
  const notice = form.querySelector('[name=notice_period_days]').value;
  const dl = deadlineOf(end, notice === '' ? 42 : notice);
  if (!dl) { mount(box, html`${ico('clock', 'lg')}<div><small>${t('f.deadline')}</small><b>—</b><small>${t('kf.need_end')}</small></div>`); return; }
  const days = Math.round((new Date(dl + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
  const tone = days < 0 ? 'var(--danger-tx)' : days <= 14 ? 'var(--danger-tx)' : days <= 45 ? 'var(--warning-tx)' : 'var(--accent-tx)';
  mount(box, html`${ico('clock', 'lg')}<div class="grow"><small>${t('ar.deadline_live')}</small><b class="ltr" style="color:${raw(tone)}">${fmtDate(dl)}</b>
    <small>${days < 0 ? t('u.overdue', { n: -days }) : t('u.in_days', { n: days })} · ${t('ar.formula', { end: fmtDate(end), n: notice === '' ? 42 : notice })}</small></div>`);
}
on('ar-calc', () => { calc(); dupCheckSoon(); });
on('ar-dur', (el) => {
  const form = $('#ar-form'); const s = form.querySelector('[name=start_date]').value;
  if (s && el.value) { form.querySelector('[name=end_date]').value = addDays(addMonths(s, +el.value), -1); form.querySelector('[name=end_date]').classList.remove('low'); calc(); dupCheckSoon(); }
});
on('ar-svc', (el) => {
  const d = formData($('#ar-form'));
  A.prefill = Object.assign({}, A.prefill, d, { service_type: el.value });
  A.fields.service_type = { value: el.value, confidence: 1 };
  const keep = formData($('#ar-form'));
  paintVerify();
  Object.entries(keep).forEach(([k, v]) => { const i = $('#ar-form [name="' + k + '"]'); if (i && k !== 'service_type' && v !== '' && i.type !== 'checkbox') i.value = v; });
  calc(); dupCheckSoon();
});
on('ar-prov', (el) => {
  const p = A.provs.find((x) => x.name.toLowerCase() === el.value.trim().toLowerCase());
  if (!p) return;
  const form = $('#ar-form');
  const n = form.querySelector('[name=notice_period_days]');
  if (n && n.value === '' && p.default_notice_days !== null) { n.value = p.default_notice_days; n.classList.remove('low'); calc(); }
  const s = form.querySelector('[name=service_type]');
  if (p.service_type && s && !conf('service_type')) s.value = p.service_type;
});
const dupCheckSoon = debounce(() => dupCheck(), 400);
async function dupCheck() {
  const box = $('#ar-dup'); const form = $('#ar-form'); if (!box || !form) return;
  A.dupOk = false;
  if (!A.customer || !A.customer.id) { mount(box, ''); return; }
  const d = formData(form);
  if (!d.end_date || !d.service_type) { mount(box, ''); return; }
  try {
    const list = await post('/contracts/check-duplicate', { customer_id: A.customer.id, service_type: d.service_type, start_date: d.start_date, end_date: d.end_date });
    A.dups = list;
    mount(box, list.length ? dupHtml(list) : '');
  } catch (_) { mount(box, ''); }
}
function dupHtml(list) {
  return html`<div class="kc-warn w mt4" style="border-radius:12px;border:1px solid #fae3b5;flex-direction:column;align-items:stretch;gap:8px">
    <div class="row">${ico('alert')}<span>${t('ar.dup', { n: list.length })}</span></div>
    ${join(list, (k) => html`<div class="f13" style="font-weight:400">${t('svc.' + k.service_type)} · ${k.provider_name || '—'} · ${k.contract_number || ''} · ${fmtDate(k.start_date)} – ${fmtDate(k.end_date)}</div>`)}
    <label class="check f13"><input type="checkbox" data-change="ar-dup-ok"><span>${t('ar.dup_ok')}</span></label></div>`;
}
on('ar-dup-ok', (el) => { A.dupOk = el.checked; });

// ---------------------------------------------------------------------------
// Save: customer (if new) → document → contract, all linked
// ---------------------------------------------------------------------------
on('ar-save', async (form) => {
  if (A.saving) return;
  const d = formData(form);
  if (!d.end_date) { form.querySelector('[name=end_date]').classList.add('bad'); form.querySelector('[name=end_date]').focus(); return toast(t('err.end_date_required'), 'err'); }
  if (d.start_date && d.end_date < d.start_date) return toast(t('err.end_before_start'), 'err');
  if (!A.customer && !A.newCustomer) { toast(t('ar.need_customer'), 'err'); const q = $('#ar-q'); if (q) q.focus(); return; }
  if (A.dups && A.dups.length && !A.dupOk) { toast(t('ar.confirm_dup'), 'err'); $('#ar-dup').scrollIntoView({ behavior: 'smooth' }); return; }
  A.saving = true;
  const btn = $('#ar-save'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try {
    // 1. customer
    if (!A.customer) {
      const body = { salutation: d.c_salutation, first_name: d.c_first_name, last_name: d.c_last_name, street: d.c_street, postal_code: d.c_postal_code,
        city: d.c_city, phone: d.c_phone, email: d.c_email, birth_date: d.c_birth_date, force: !!A.forceCustomer };
      if (!body.first_name || !body.last_name) throw Object.assign(new Error('name_required'), { code: 'name_required' });
      try { A.customer = await post('/customers', body); }
      catch (e) {
        if (e.code === 'possible_duplicate') { custDup(e.data.candidates || []); throw Object.assign(new Error('dup'), { code: 'silent' }); }
        throw e;
      }
      A.newCustomer = false;
    }
    // 2. document
    let docId = A.docId || (A.existing && A.existing.id) || null;
    if (A.file && !A.uploadedId) {
      const meta = Object.fromEntries(Object.entries(A.fields).map(([k, v]) => [k, v.value]));
      const up = await uploadDoc(A.file, { customer_id: A.customer.id, extracted_text: A.text || '', extracted_data: meta, doc_type: 'contract' });
      A.uploadedId = up.id;
    }
    if (A.uploadedId) docId = A.uploadedId;
    // 3. contract
    const body = {
      customer_id: A.customer.id, service_type: d.service_type, provider_name: d.provider_name, contract_number: d.contract_number,
      tariff_name: d.tariff_name, meter_number: d.meter_number, policy_number: d.policy_number, signed_date: d.signed_date, start_date: d.start_date,
      duration_months: d.duration_months, end_date: d.end_date, notice_period_days: d.notice_period_days === '' ? 42 : d.notice_period_days,
      reminder_lead_days: d.reminder_lead_days, submission_status: d.submission_status, consumption_kwh: d.consumption_kwh,
      source_document_id: docId, source: docId ? (A.opts.source || 'upload') : 'manual', force: A.dupOk,
      inbox_message_id: A.opts.inboxMessageId, suggestion_id: A.opts.suggestionId
    };
    const k = await post('/contracts', body);
    A.saved = k; A.saving = false;
    changed('contract');
    if (A.opts.onSaved) A.opts.onSaved(k);
    done(k, docId);
  } catch (e) {
    A.saving = false;
    btn.disabled = false; btn.innerHTML = String(html`${ico('check')}${t('ar.save')}`);
    if (e.code === 'possible_duplicate') { A.dups = e.data.candidates || []; mount($('#ar-dup'), dupHtml(A.dups)); toast(t('ar.confirm_dup'), 'err'); return; }
    if (e.code !== 'silent') toastErr(e);
  }
});
function custDup(list) {
  mount($('#ar-dup'), html`<div class="kc-warn w mt4" style="border-radius:12px;border:1px solid #fae3b5;flex-direction:column;align-items:stretch">
    <div class="row">${ico('alert')}<span>${t('cf.dup', { n: list.length })}</span></div>
    <div class="list mt2" style="background:#fff;border-radius:10px">${join(list, (u, i) => html`<div class="li"><span class="main-t"><b>${fullName(u)}</b><small>${[u.city, u.phone, u.email].filter(Boolean).join(' · ')}</small></span>
      <button type="button" class="btn xs" data-act="ar-use-existing" data-i="${i}">${t('ar.use_this')}</button></div>`)}</div>
    <button type="button" class="btn sm mt2" data-act="ar-force-cust" style="align-self:flex-start">${t('cf.create_anyway')}</button></div>`);
  A.custCandidates = list;
  $('#ar-dup').scrollIntoView({ behavior: 'smooth' });
}
on('ar-use-existing', (el) => { A.customer = A.custCandidates[+el.dataset.i]; A.newCustomer = false; mount($('#ar-cust'), custBlock()); mount($('#ar-dup'), ''); dupCheck(); });
on('ar-force-cust', () => { A.forceCustomer = true; mount($('#ar-dup'), ''); $('#ar-form').requestSubmit(); });

function done(k, docId) {
  const c = A.customer;
  const days = Math.round((new Date(String(k.cancel_deadline).slice(0, 10) + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
  A.lastDoc = docId;
  A.modal.set(html`${head(t('ar.done_title'), fullName(c))}
    <div style="flex:1;display:grid;place-items:center;padding:32px">
      <div class="center" style="max-width:520px">
        <div class="empty" style="padding:0"><div class="art good" style="width:72px;height:72px;border-radius:22px">${ico('checkCircle', 'xl')}</div></div>
        <h2 class="f20 mt3">${t('ar.done_h', { service: t('svc.' + k.service_type), provider: k.provider_name || '—' })}</h2>
        <div class="deadline-box" style="justify-content:center;text-align:start">${ico('clock', 'lg')}<div><small>${t('f.deadline')}</small><b class="ltr">${fmtDate(k.cancel_deadline)}</b>
          <small>${days < 0 ? t('u.overdue', { n: -days }) : t('u.in_days', { n: days })} · ${t('ar.reminder_in', { n: k.reminder_lead_days })}</small></div></div>
        <div class="row gap2 wrap mt5" style="justify-content:center">
          ${docId ? html`<button class="btn primary" data-act="ar-second">${ico('layers')}${t('ar.second')}</button>` : ''}
          <button class="btn" data-act="ar-goto" data-id="${c.id}">${ico('user')}${t('ar.to_record')}</button>
          <button class="btn" data-act="ar-again">${ico('filePlus')}${t('ar.another')}</button>
        </div>
        ${docId ? html`<p class="f13 muted mt3">${t('ar.second_hint')}</p>` : ''}
      </div></div>`);
}
on('ar-second', () => {
  // same customer and same document, fields re-read from the extraction
  A.second = true; A.saved = null; A.dups = null; A.dupOk = false; A.docId = A.lastDoc; A.uploadedId = A.lastDoc;
  const other = A.text ? parse(A.text, A.provs, { method: A.method }).services.find((s) => s !== (A.fields.service_type || {}).value) : null;
  A.prefill = { service_type: other || 'gas' };
  A.fields = Object.fromEntries(Object.entries(A.fields).filter(([k]) => !['service_type', 'contract_number', 'meter_number', 'tariff_name', 'end_date', 'start_date', 'notice_period_days', 'duration_months'].includes(k)));
  if (other) A.fields.service_type = { value: other, confidence: 0.75 };
  A.step = 'verify';
  paintVerify();
  status('ok', t('ar.second_status'));
});
on('ar-goto', (el) => { const id = el.dataset.id; A.modal.close(); navigate('/kunden/' + id); });
on('ar-again', () => { const cust = A.opts.customer || null; const cb = A.opts.onSaved; A.modal.close(); openArchive({ customer: cust, onSaved: cb }); });
