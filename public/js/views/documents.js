/* Dokumente — library with full-text search, filters, versions, bulk upload queue, "contracts without a document" (spec 5.6). */
import { html, raw, join, mount, on, $, debounce, esc } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/state.js';
import { get } from '../core/api.js';
import { navigate, setQuery } from '../core/router.js';
import { ico, btn, load, empty, modal, toast, toastErr, select, svc, sectorBadge, urgBox, badge } from '../core/ui.js';
import { fmtDate, fmtBytes } from '../core/format.js';
import { extractText, parse } from '../core/extract.js';
import { fullName, onChange } from './contact.js';
import { openDoc, uploadDoc, docStatus, DOC_TYPES, ACCEPT } from './docview.js';

let st = null, off = null;

export async function render(root, ctx) {
  const q = ctx.query;
  st = { tab: ['library', 'missing', 'unlinked', 'archived'].includes(q.tab) ? q.tab : 'library', q: q.q || '', sector: q.sector || '', provider: q.provider || '',
    year: q.year || '', status: q.status || '', type: q.type || '' };
  const provs = await get('/contracts/providers').catch(() => []);
  const y = new Date().getFullYear();
  mount(root, html`
    <div class="page-head"><div><h1>${t('nav.documents')}</h1><div class="sub">${t('doc.sub')}</div></div>
      ${can('documents.upload') ? btn(t('doc.bulk'), { icon: 'upload', act: 'qa-upload', cls: 'primary sm' }) : ''}</div>
    <div class="tabs">${join([['library', 'layers', t('doc.t_library')], ['missing', 'fileSearch', t('doc.t_missing')], ['unlinked', 'link', t('doc.t_unlinked')], ['archived', 'archive', t('doc.t_archived')]],
      ([k, i, l]) => html`<button class="${st.tab === k ? 'on' : ''}" data-act="doc-tab" data-k="${k}">${ico(i)}${l}</button>`)}</div>
    <div class="card" style="overflow:hidden">
      <div class="row wrap gap3" id="doc-filters" style="padding:12px 14px;border-bottom:1px solid var(--border)" ${st.tab === 'missing' ? raw('hidden') : ''}>
        <div class="input-icon grow" style="min-width:240px;max-width:460px">${ico('search')}<input class="input" value="${st.q}" placeholder="${t('doc.search')}" data-input="doc-q" dir="auto"></div>
        ${select('sector', [['', t('cl.all_sectors')], ['energy', t('sector.energy')], ['telecom', t('sector.telecom')], ['insurance', t('sector.insurance')]], st.sector, { change: 'doc-f', cls: 'w-auto' })}
        ${select('provider', [['', t('doc.all_providers')], ...provs.map((p) => [p.name.toLowerCase(), p.name + ' (' + p.n + ')'])], st.provider, { change: 'doc-f', cls: 'w-auto' })}
        ${select('year', [['', t('doc.all_years')], ...[0, 1, 2, 3, 4].map((i) => [String(y - i), String(y - i)])], st.year, { change: 'doc-f', cls: 'w-auto' })}
        ${select('status', [['', t('doc.all_status')], ...['pending', 'extracted', 'verified', 'failed'].map((s) => [s, t('ds.' + s)])], st.status, { change: 'doc-f', cls: 'w-auto' })}
        ${select('type', [['', t('doc.all_types')], ...DOC_TYPES.map((k) => [k, t('dt.' + k)])], st.type, { change: 'doc-f', cls: 'w-auto' })}
      </div>
      <div id="doc-list"></div>
    </div>`);
  if (off) off();
  off = onChange((w) => { if (w === 'document' || w === 'contract') list(); });
  list();
  if (q.doc) openDoc(q.doc, { onChange: () => list() });
}
export function destroy() { if (off) { off(); off = null; } }

function list() {
  setQuery({ tab: st.tab === 'library' ? null : st.tab, q: st.q || null, sector: st.sector || null, provider: st.provider || null, year: st.year || null, status: st.status || null, type: st.type || null });
  if (st.tab === 'missing') return missing();
  load($('#doc-list'), async () => {
    const p = new URLSearchParams();
    ['q', 'sector', 'provider', 'year', 'status', 'type'].forEach((k) => { if (st[k]) p.set(k, st[k]); });
    if (st.tab === 'unlinked') p.set('unlinked', '1');
    if (st.tab === 'archived') p.set('archived', '1');
    const rows = await get('/documents?' + p.toString());
    const filtered = st.q || st.sector || st.provider || st.year || st.status || st.type;
    if (!rows.length) {
      if (filtered) return empty({ icon: 'search', title: t('doc.none_f'), text: st.q ? t('doc.none_q', { q: st.q }) : t('cl.none_f') });
      if (st.tab === 'unlinked') return empty({ icon: 'link', tone: 'good', title: t('doc.unlinked_empty'), text: t('doc.unlinked_empty_t') });
      if (st.tab === 'archived') return empty({ icon: 'archive', title: t('doc.archived_empty'), text: t('doc.archived_empty_t') });
      return empty({ icon: 'file', tone: 'accent', title: t('doc.first'), text: t('doc.first_t'), action: can('documents.upload') ? { label: t('doc.bulk'), act: 'qa-upload', icon: 'upload' } : null });
    }
    return html`<div class="table-wrap"><table class="table"><thead><tr><th>${t('doc.c_file')}</th><th>${t('doc.c_customer')}</th><th>${t('doc.c_contract')}</th><th>${t('doc.c_type')}</th><th>${t('doc.c_status')}</th><th class="w0">${t('doc.c_date')}</th></tr></thead>
      <tbody>${join(rows, (d) => html`<tr class="clickable" data-act="doc-open" data-id="${d.id}">
        <td style="max-width:420px"><div class="row gap2"><span class="sector-ico other">${ico(/^image\//.test(d.mime_type) ? 'eye' : 'file')}</span>
          <div class="trunc"><b class="trunc" style="display:block">${d.file_name}</b>
          ${d.hit ? html`<small class="f12 sec" style="display:block;white-space:normal">${raw(esc(d.hit).replace(/«/g, '<mark>').replace(/»/g, '</mark>'))}</small>` : html`<small class="f12 muted">${fmtBytes(d.size_bytes)}${d.version > 1 ? ' · v' + d.version : ''}</small>`}</div></div></td>
        <td>${d.customer_id ? html`<a href="/kunden/${d.customer_id}" data-nav>${fullName(d)}</a>` : html`<span class="muted">—</span>`}</td>
        <td>${d.contract_id ? html`<div class="row gap1">${sectorBadge(d.sector)}<span class="f13 trunc">${d.provider_name || svc(d.service_type)}</span></div>` : html`<span class="muted f13">${t('doc.unlinked')}</span>`}</td>
        <td>${d.doc_type ? badge(t('dt.' + d.doc_type)) : html`<span class="muted">—</span>`}</td>
        <td>${docStatus(d.extraction_status)}</td>
        <td class="w0 f13 sec ltr">${fmtDate(d.created_at)}</td></tr>`)}</tbody></table></div>
      ${rows.length >= 300 ? html`<div class="panel-foot">${t('doc.limit')}</div>` : ''}`;
  }, { rows: 8 });
}
function missing() {
  load($('#doc-list'), async () => {
    const rows = await get('/documents/missing');
    if (!rows.length) return empty({ icon: 'checkCircle', tone: 'good', title: t('doc.missing_empty'), text: t('doc.missing_empty_t') });
    return html`<div class="panel-foot" style="border-top:0;border-bottom:1px solid var(--border)">${ico('info', 'sm')}${t('doc.missing_hint', { n: rows.length })}</div>
      <div class="list">${join(rows, (k) => html`<div class="li">
      ${urgBox(k.days_remaining)}
      <a class="main-t" href="/kunden/${k.customer_id}" data-nav style="color:inherit;text-decoration:none"><b>${fullName(k)}</b><small>${svc(k.service_type)} · ${k.provider_name || '—'} · ${t('f.deadline')} <bdi class="ltr">${fmtDate(k.cancel_deadline)}</bdi></small></a>
      ${can('documents.upload') ? html`<label class="btn sm">${ico('upload')}${t('qa.upload')}<input type="file" hidden accept="${ACCEPT}" data-change="doc-attach" data-k="${k.id}" data-c="${k.customer_id}"></label>` : ''}</div>`)}</div>`;
  }, { rows: 6 });
}
on('doc-tab', (el) => {
  st.tab = el.dataset.k;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === el));
  $('#doc-filters').hidden = st.tab === 'missing';
  list();
});
const qSoon = debounce(() => list(), 300);
on('doc-q', (el) => { st.q = el.value.trim(); qSoon(); });
on('doc-f', (el) => { st[el.name] = el.value; list(); });
on('doc-open', (el, e) => { if (e.target.closest('a')) return; openDoc(el.dataset.id, { onChange: () => list() }); });
on('doc-attach', async (el) => {
  const f = el.files[0]; if (!f) return;
  try {
    let text = '';
    try { text = (await extractText(f)).text; } catch (_) { /* stored without text */ }
    await uploadDoc(f, { customer_id: el.dataset.c, contract_id: el.dataset.k, extracted_text: text, doc_type: 'contract' });
    toast(t('cr.uploaded', { n: 1 }), 'ok'); list();
  } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Bulk upload: a queue with progress and a review list at the end
// ---------------------------------------------------------------------------
let Q = null;
export function openBulkUpload(o) {
  Q = { items: [], running: false, ocr: false, customer: (o || {}).customer || null };
  const m = modal({
    title: t('bu.title'), sub: t('bu.sub'), size: 'wide',
    body: html`<label class="dropzone" id="bu-drop" style="margin:0;min-height:170px">
        <span class="dz-ico">${ico('upload')}</span><b>${t('bu.drop')}</b><span>${t('bu.drop_t')}</span>
        <input type="file" hidden multiple accept="application/pdf,image/png,image/jpeg,image/webp" data-change="bu-files"></label>
      <label class="check f13 mt3"><input type="checkbox" data-change="bu-ocr"><span>${t('bu.ocr')}</span></label>
      <div id="bu-list" class="mt3"></div>`,
    foot: html`<span class="left f13 muted" id="bu-sum"></span><button class="btn" data-modal-close>${t('a.close')}</button>`,
    onClose: () => { Q = null; list && $('#doc-list') && list(); }
  });
  const dz = m.el.querySelector('#bu-drop');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => add(Array.from(e.dataTransfer.files)));
}
on('bu-files', (el) => { add(Array.from(el.files)); el.value = ''; });
on('bu-ocr', (el) => { if (Q) Q.ocr = el.checked; });
function add(files) {
  if (!Q) return;
  files.slice(0, 50).forEach((f) => Q.items.push({ f, state: 'wait', id: null, err: null, match: null }));
  paintQ(); run();
}
function paintQ() {
  if (!Q) return;
  const done = Q.items.filter((x) => x.state === 'done').length;
  const sum = $('#bu-sum'); if (sum) sum.textContent = Q.items.length ? t('bu.progress', { done, n: Q.items.length }) : '';
  const S = { wait: ['clock', '', t('bu.s_wait')], read: ['scan', 'info', t('bu.s_read')], up: ['upload', 'info', t('bu.s_up')], done: ['checkCircle', 'success', t('bu.s_done')], fail: ['alertCircle', 'danger', t('bu.s_fail')] };
  mount($('#bu-list'), Q.items.length ? html`<div class="card"><div class="list">${join(Q.items, (x, i) => {
    const [ic, tone, label] = S[x.state];
    return html`<div class="li"><span class="sector-ico other">${ico('file')}</span>
      <span class="main-t"><b>${x.f.name}</b><small>${fmtBytes(x.f.size)}${x.err ? ' · ' + x.err : ''}${x.match ? html` · ${t('bu.match')} <b>${fullName(x.match)}</b>` : ''}</small></span>
      ${badge(label, tone, ic)}
      ${x.state === 'done' && can('contracts.create') ? html`<button class="btn xs primary" data-act="bu-archive" data-i="${i}">${ico('filePlus')}${t('bu.archive')}</button>` : ''}</div>`;
  })}</div></div>
    ${Q.items.every((x) => x.state === 'done' || x.state === 'fail') ? html`<p class="f13 sec mt3">${ico('info', 'sm')} ${t('bu.review')}</p>` : ''}` : '');
}
async function run() {
  if (!Q || Q.running) return;
  Q.running = true;
  for (const x of Q.items) {
    if (!Q) return;
    if (x.state !== 'wait') continue;
    try {
      x.state = 'read'; paintQ();
      let text = '';
      const isPdf = x.f.type === 'application/pdf';
      if (isPdf || Q.ocr) {
        try { const r = await extractText(x.f, null, { ocr: Q.ocr }); text = r.text; } catch (_) { text = ''; }
      }
      const parsed = text ? parse(text, [], {}) : { fields: {} };
      const nm = [parsed.fields.first_name && parsed.fields.first_name.value, parsed.fields.last_name && parsed.fields.last_name.value].filter(Boolean).join(' ');
      if (Q && Q.customer) x.match = Q.customer;
      else if (nm) {
        try { const s = await get('/search?q=' + encodeURIComponent(nm)); const act = s.customers.filter((c) => c.is_active); if (act.length === 1) x.match = act[0]; } catch (_) { /* no match */ }
      }
      x.state = 'up'; paintQ();
      const meta = Object.fromEntries(Object.entries(parsed.fields).map(([k, v]) => [k, v.value]));
      const r = await uploadDoc(x.f, { extracted_text: text, extracted_data: meta, customer_id: x.match ? x.match.id : '', doc_type: 'contract' });
      x.id = r.id; x.state = 'done';
    } catch (e) { x.state = 'fail'; x.err = (e && e.code) ? t('err.' + e.code) : t('err.generic'); }
    paintQ();
  }
  if (Q) Q.running = false;
}
on('bu-archive', async (el) => {
  const x = Q && Q.items[+el.dataset.i]; if (!x) return;
  const { openArchive } = await import('./archive.js');
  openArchive({ documentId: x.id, suggestedCustomer: x.match || null });
});
