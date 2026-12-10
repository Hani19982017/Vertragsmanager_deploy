/* Document viewer drawer (preview, extracted text, versions) + upload helper. Files are only ever opened via short-lived signed URLs. */
import { html, raw, join, mount, on, $ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/state.js';
import { api, get, post, patch } from '../core/api.js';
import { ico, drawer, toast, toastErr, errorBox, skeleton, select, confirmDialog, badge } from '../core/ui.js';
import { fmtDateTime, fmtBytes, fmtDate } from '../core/format.js';
import { changed, fullName } from './contact.js';

export const DOC_TYPES = ['contract', 'confirmation', 'rejection', 'price_increase', 'cancellation', 'invoice', 'letter', 'other'];
const STATUS_TONE = { pending: '', extracted: 'info', verified: 'success', failed: 'danger' };
export const docStatus = (s) => badge(t('ds.' + (s || 'pending')), STATUS_TONE[s] || '', s === 'verified' ? 'check' : null);
export const docIcon = (mime) => (/^image\//.test(mime || '') ? 'eye' : /pdf/.test(mime || '') ? 'file' : 'note');

export async function uploadDoc(file, fields) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  Object.entries(fields || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') fd.append(k, typeof v === 'object' ? JSON.stringify(v) : v); });
  return api('/documents', { method: 'POST', body: fd });
}
export const ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp,text/plain,.eml';

let cur = null;
export async function openDoc(id, o) {
  const x = o || {};
  const d = drawer({ title: t('dv.title'), wide: true, body: skeleton(6) });
  cur = { id, drawer: d, contracts: x.contracts || null, onChange: x.onChange || null, tab: 'preview' };
  await paint();
}
async function paint() {
  const d = cur.drawer;
  let r;
  try { r = await get('/documents/' + cur.id); }
  catch (e) { d.set(errorBox(e)); return; }
  const doc = r.document;
  cur.doc = doc; cur.versions = r.versions;
  d.el.querySelector('.drawer-head h3').textContent = doc.file_name;
  const head = d.el.querySelector('.drawer-head');
  let acts = head.querySelector('.dv-acts');
  if (!acts) { acts = document.createElement('div'); acts.className = 'row gap1 dv-acts'; head.insertBefore(acts, head.lastElementChild); }
  mount(acts, html`${can('documents.download') ? html`<button class="btn sm" data-act="dv-download">${ico('download')}<span class="hide-sm">${t('dv.download')}</span></button>` : ''}
    ${can('documents.upload') ? html`<label class="btn sm">${ico('layers')}<span class="hide-sm">${t('dv.new_version')}</span><input type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp" data-change="dv-version"></label>` : ''}`);
  d.set(html`
    <div class="row wrap gap2 mb3">${docStatus(doc.extraction_status)}${doc.doc_type ? badge(t('dt.' + doc.doc_type), 'accent') : ''}
      <span class="badge">v${doc.version}</span><span class="f13 muted">${fmtBytes(doc.size_bytes)} · ${fmtDateTime(doc.created_at)}${doc.uploaded_by_name ? ' · ' + doc.uploaded_by_name : ''}</span></div>
    <div class="tabs" id="dv-tabs">${join([['preview', 'eye', t('dv.preview')], ['text', 'note', t('dv.text')], ['versions', 'layers', t('dv.versions') + ' (' + r.versions.length + ')'], ['details', 'info', t('dv.details')]],
      ([k, i, l]) => html`<button class="${cur.tab === k ? 'on' : ''}" data-act="dv-tab" data-k="${k}">${ico(i)}${l}</button>`)}</div>
    <div id="dv-body"></div>`);
  tab();
}
async function tab() {
  const el = $('#dv-body'); if (!el) return;
  const doc = cur.doc;
  if (cur.tab === 'preview') {
    if (!can('documents.download')) { mount(el, html`<div class="empty compact"><div class="art">${ico('lock')}</div><b>${t('dv.no_access')}</b></div>`); return; }
    mount(el, html`<div class="skel" style="height:70vh"></div>`);
    try {
      const l = await get('/documents/' + doc.id + '/link');
      if (/^image\//.test(doc.mime_type)) mount(el, html`<img src="${l.url}" alt="${doc.file_name}" style="max-width:100%;border-radius:12px;border:1px solid var(--border);margin:0 auto">`);
      else if (doc.mime_type === 'application/pdf') mount(el, html`<iframe src="${l.url}" title="${doc.file_name}" style="width:100%;height:72vh;border:1px solid var(--border);border-radius:12px;background:#fff"></iframe>`);
      else mount(el, html`<pre class="code" style="white-space:pre-wrap;max-height:72vh;overflow:auto">${doc.extracted_text || ''}</pre>`);
    } catch (e) { mount(el, errorBox(e)); }
  } else if (cur.tab === 'text') {
    mount(el, doc.extracted_text ? html`<p class="f12 muted mb2">${t('dv.text_hint')}</p><pre class="code" style="white-space:pre-wrap;max-height:70vh;overflow:auto;direction:ltr">${doc.extracted_text}</pre>`
      : html`<div class="empty compact"><div class="art">${ico('note')}</div><b>${t('dv.no_text')}</b><p>${t('dv.no_text_t')}</p></div>`);
  } else if (cur.tab === 'versions') {
    mount(el, html`<div class="list card">${join(cur.versions, (v) => html`<div class="li ${v.id === doc.id ? '' : 'click'}" ${v.id === doc.id ? '' : raw('data-act="dv-open" data-id="' + v.id + '"')}>
      <span class="sector-ico other">${ico('file')}</span><span class="main-t"><b>v${v.version} · ${v.file_name}</b><small>${fmtDateTime(v.created_at)} · ${fmtBytes(v.size_bytes)}${v.uploaded_by_name ? ' · ' + v.uploaded_by_name : ''}</small></span>
      ${v.id === doc.id ? badge(t('dv.current'), 'accent') : html`<span class="acts">${ico('chevRight')}</span>`}</div>`)}</div>
      <p class="f12 muted mt3">${t('dv.versions_hint')}</p>`);
  } else {
    let contracts = cur.contracts;
    if (!contracts && doc.customer_id && can('documents.upload')) {
      try { contracts = (await get('/customers/' + doc.customer_id)).contracts.filter((k) => !k.archived_at); } catch (_) { contracts = []; }
    }
    mount(el, html`<div class="card pad">
      <div class="idrow">${ico('user')}<span class="v ${doc.customer_id ? '' : 'empty-v'}">${doc.customer_id ? html`<a href="/kunden/${doc.customer_id}" data-nav data-act="close-all">${fullName(doc)}</a>` : t('dv.no_customer')}</span></div>
      <div class="idrow">${ico('file')}<span class="v">${doc.contract_id ? t('svc.' + doc.service_type) + (doc.provider_name ? ' · ' + doc.provider_name : '') : html`<span class="muted">${t('dv.no_contract')}</span>`}</span></div>
      ${doc.verified_at ? html`<div class="idrow">${ico('shieldCheck')}<span class="v">${t('dv.verified_by', { name: doc.verified_by_name || '—', date: fmtDate(doc.verified_at) })}</span></div>` : ''}
      ${can('documents.upload') ? html`<div class="form-grid mt4">
        <div class="field"><label>${t('dv.type')}</label>${select('doc_type', [['', '—'], ...DOC_TYPES.map((k) => [k, t('dt.' + k)])], doc.doc_type || '', { change: 'dv-type' })}</div>
        ${contracts && contracts.length ? html`<div class="field"><label>${t('dv.link_contract')}</label>${select('contract_id', [['', '—'], ...contracts.map((k) => [k.id, t('svc.' + k.service_type) + ' · ' + (k.provider_name || '—') + (k.contract_number ? ' · ' + k.contract_number : '')])], doc.contract_id || '', { change: 'dv-link' })}</div>` : ''}
      </div>
      <div class="row gap2 mt4">${doc.extraction_status !== 'verified' ? html`<button class="btn sm" data-act="dv-verify">${ico('shieldCheck')}${t('dv.mark_verified')}</button>` : ''}
        ${doc.archived_at ? html`<button class="btn sm" data-act="dv-restore">${ico('undo')}${t('dv.restore')}</button>` : html`<button class="btn sm danger-soft" data-act="dv-archive">${ico('archive')}${t('dv.archive')}</button>`}</div>` : ''}
    </div>`);
  }
}
on('dv-tab', (el) => { cur.tab = el.dataset.k; $('#dv-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el)); tab(); });
on('dv-open', (el) => { cur.id = el.dataset.id; cur.tab = 'preview'; paint(); });
on('dv-download', async () => {
  try { const l = await get('/documents/' + cur.doc.id + '/link?download=1'); const a = document.createElement('a'); a.href = l.url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
  catch (e) { toastErr(e); }
});
on('dv-version', async (el) => {
  const f = el.files[0]; if (!f) return;
  try { const r = await uploadDoc(f, { version_of: cur.doc.id }); toast(t('dv.version_saved', { v: r.version }), 'ok'); cur.id = r.id; cur.tab = 'preview'; paint(); done(); }
  catch (e) { toastErr(e); }
});
const done = () => { changed('document'); if (cur.onChange) cur.onChange(); };
on('dv-type', async (el) => { try { await patch('/documents/' + cur.doc.id, { doc_type: el.value || null }); toast(t('a.saved'), 'ok'); done(); } catch (e) { toastErr(e); } });
on('dv-link', async (el) => { try { await patch('/documents/' + cur.doc.id, { contract_id: el.value || null }); toast(t('a.saved'), 'ok'); paint(); done(); } catch (e) { toastErr(e); } });
on('dv-verify', async () => { try { await patch('/documents/' + cur.doc.id, { verified: true }); toast(t('a.saved'), 'ok'); paint(); done(); } catch (e) { toastErr(e); } });
on('dv-archive', async () => {
  if (!(await confirmDialog({ title: t('dv.archive'), text: t('dv.archive_t'), ok: t('dv.archive') }))) return;
  try { await post('/documents/' + cur.doc.id + '/archive'); toast(t('dv.archived'), 'ok'); paint(); done(); } catch (e) { toastErr(e); }
});
on('dv-restore', async () => { try { await post('/documents/' + cur.doc.id + '/restore'); toast(t('a.saved'), 'ok'); paint(); done(); } catch (e) { toastErr(e); } });
