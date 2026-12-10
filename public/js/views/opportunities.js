/* Chancen — six working lists (spec 5.7): price increase, unconfirmed, withdrawal, moves, cross-selling, dormant. */
import { html, raw, join, mount, on, $ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/state.js';
import { get, post, patch } from '../core/api.js';
import { navigate, setQuery } from '../core/router.js';
import { ico, btn, load, empty, svc, urgBox, badge, sectorDots, subBadge, promptDialog, toast, toastErr, select, modal, skeleton, errorBox, copy } from '../core/ui.js';
import { fmtDate, relTime, waNumber } from '../core/format.js';
import { contactActs, fullName, onChange } from './contact.js';

const BLOCKS = [
  ['price', 'trendUp', 'danger'], ['unconfirmed', 'clock', 'warning'], ['withdrawal', 'hourglass', 'violet'],
  ['moves', 'truck', 'info'], ['cross', 'sparkles', 'accent'], ['dormant', 'moon', 'neutral']
];
let st = null, off = null, summary = null;

export async function render(root, ctx) {
  st = { b: BLOCKS.some((b) => b[0] === ctx.query.b) ? ctx.query.b : 'price', provider: ctx.query.provider || '' };
  mount(root, html`<div class="page-head"><div><h1>${t('nav.opportunities')}</h1><div class="sub">${t('op.sub')}</div></div></div>
    <div class="split"><nav class="side-tabs" id="op-tabs">${tabs()}</nav><section class="panel" id="op-panel"><div class="panel-body">${skeleton(6)}</div></section></div>`);
  if (off) off();
  off = onChange(() => { loadSummary(); block(); });
  await loadSummary();
  block();
}
export function destroy() { if (off) { off(); off = null; } }

function tabs() {
  return join(BLOCKS, ([k, i]) => html`<button class="${st.b === k ? 'on' : ''}" data-act="op-b" data-k="${k}">${ico(i)}${t('op.' + k)}
    ${summary && k !== 'price' ? html`<span class="n">${summary[k]}</span>` : summary && k === 'price' ? html`<span class="n">${summary.providers.length}</span>` : ''}</button>`);
}
async function loadSummary() {
  try { summary = await get('/opportunities/summary'); mount($('#op-tabs'), tabs()); } catch (_) { /* counts are optional */ }
}
on('op-b', (el) => { st.b = el.dataset.k; setQuery({ b: st.b, provider: st.b === 'price' ? st.provider || null : null }); mount($('#op-tabs'), tabs()); block(); });

function head(k, extra) {
  const [, icon] = BLOCKS.find((b) => b[0] === k);
  return html`<div class="panel-head"><h2>${ico(icon)}${t('op.' + k)}</h2><span class="hint">${t('op.' + k + '_t')}</span><div class="end">${extra || ''}</div></div>`;
}
async function block() {
  const p = $('#op-panel'); if (!p) return;
  const k = st.b;
  if (k === 'price') return price(p);
  mount(p, html`${head(k)}<div id="op-list">${skeleton(6)}</div>`);
  load($('#op-list'), async () => {
    const rows = await get('/opportunities/' + k);
    if (!rows.length) return empty({ icon: 'checkCircle', tone: 'good', title: t('op.' + k + '_empty'), text: t('op.' + k + '_empty_t') });
    return html`<div class="list">${join(rows, ROW[k])}</div>`;
  }, { rows: 6 });
}

const ROW = {
  unconfirmed: (r) => {
    const late = r.days_waiting > 21;
    return html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">
      <span class="urg ${r.submission_status === 'rejected' ? 'red' : late ? 'red' : r.days_waiting > 10 ? 'orange' : 'grey'}"><b class="tnum">${r.days_waiting === null ? '—' : r.days_waiting}</b><small>${t('op.days_waiting')}</small></span>
      <span class="main-t"><b>${fullName(r)}</b><small>${svc(r.service_type)} · ${r.provider_name || '—'} · ${t('op.submitted')} <bdi class="ltr">${fmtDate(r.submitted_at)}</bdi></small>
        <span class="row gap1 mt1">${subBadge(r.submission_status)}${r.rejection_reason ? html`<span class="f12 sec">${r.rejection_reason}</span>` : ''}${late && r.submission_status !== 'rejected' ? badge(t('op.late'), 'danger') : ''}</span></span>
      ${can('contracts.change.status') ? html`<span class="acts"><button class="btn xs" data-act="op-confirm" data-id="${r.id}">${ico('check')}${t('sub.confirmed')}</button>
        ${r.submission_status !== 'rejected' ? html`<button class="btn xs danger-soft" data-act="op-reject" data-id="${r.id}">${ico('x')}${t('op.reject')}</button>` : ''}</span>` : ''}
      ${contactActs(r, { outcome: false, prompt: false })}</div>`;
  },
  withdrawal: (r) => html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">
      <span class="urg ${r.days_left <= 3 ? 'red' : r.days_left <= 7 ? 'orange' : 'grey'}"><b class="tnum">${r.days_left}</b><small>${t('u.days')}</small></span>
      <span class="main-t"><b>${fullName(r)}</b><small>${svc(r.service_type)} · ${r.provider_name || '—'} · ${t('f.signed')} <bdi class="ltr">${fmtDate(r.signed_date)}</bdi></small>
        <span class="note">${t('op.withdrawal_row', { n: r.days_left })}</span></span>
      ${contactActs(r, { outcome: false, prompt: false })}</div>`,
  moves: (r) => html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">
      <span class="sector-ico" style="background:var(--info-bg);color:var(--info)">${ico('truck')}</span>
      <span class="main-t"><b>${fullName(r)}</b><small>${t('op.moved_on', { date: fmtDate(r.moved_at) })} · ${[r.street, [r.postal_code, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'}</small>
        <span class="row gap1 mt1 wrap">${r.open_needs.length ? join(r.open_needs, (s) => html`<span class="badge accent">${ico('plus')}${svc(s)}</span>`) : badge(t('op.moves_done'), 'success', 'check')}</span></span>
      ${can('contracts.create') && r.open_needs.length ? html`<button class="btn xs primary" data-act="op-archive" data-id="${r.customer_id}">${ico('filePlus')}${t('op.new_contract')}</button>` : ''}
      ${contactActs(r, { outcome: false, prompt: false })}</div>`,
  cross: (r) => html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">
      <span class="urg grey"><b class="tnum">${r.contracts}</b><small>${t('op.contracts')}</small></span>
      <span class="main-t"><b>${fullName(r)}</b><small class="row gap2" style="display:flex">${t('op.holds')} ${sectorDots(r.held || [])}</small>
        <span class="row gap1 mt1 wrap">${join(r.missing, (s) => html`<span class="badge ${s}">${ico('plus')}${t('sector.' + s)}</span>`)}${r.marketing_consent ? '' : badge(t('op.no_consent'), '', 'shield')}</span></span>
      ${contactActs(r, { outcome: false, prompt: false })}</div>`,
  dormant: (r) => html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">
      <span class="sector-ico" style="background:var(--violet-bg);color:var(--violet)">${ico('moon')}</span>
      <span class="main-t"><b>${fullName(r)}</b><small>${r.last_contact_at ? t('op.last_contact', { when: relTime(r.last_contact_at) }) : t('cr.no_contact')} · ${t('op.n_contracts', { n: r.contracts })}${r.next_deadline ? html` · ${t('f.deadline')} <bdi class="ltr">${fmtDate(r.next_deadline)}</bdi>` : ''}</small></span>
      ${contactActs(r, { outcome: false, prompt: false })}</div>`
};

// 1. price increase: pick a provider, everyone there gains a special right of termination
async function price(p) {
  const provs = summary ? summary.providers : [];
  mount(p, html`${head('price', can('campaigns.create') && st.provider ? btn(t('op.to_campaign'), { icon: 'megaphone', act: 'op-campaign', cls: 'sm primary' }) : '')}
    <div class="panel-body" style="border-bottom:1px solid var(--border)"><div class="row gap3 wrap">
      <div class="field" style="min-width:280px"><label>${t('op.pick_provider')}</label>${select('provider', [['', t('op.choose')], ...provs.map((x) => [x.name, x.name + ' · ' + t('op.n_customers', { n: x.n })])], st.provider, { change: 'op-provider' })}</div>
      <p class="f13 sec grow" style="max-width:520px">${ico('info', 'sm')} ${t('op.price_info')}</p></div></div>
    <div id="op-list"></div>`);
  if (!st.provider) { mount($('#op-list'), empty({ icon: 'trendUp', title: t('op.price_pick'), text: t('op.price_pick_t'), compact: true })); return; }
  load($('#op-list'), async () => {
    const rows = await get('/opportunities/price?provider=' + encodeURIComponent(st.provider));
    if (!rows.length) return empty({ icon: 'users', title: t('op.price_empty'), compact: true });
    return html`<div class="panel-foot" style="border-top:0;border-bottom:1px solid var(--border)">${t('op.price_count', { n: rows.length, provider: st.provider })}</div>
      <div class="list">${join(rows, (r) => html`<div class="li click" data-act="op-open" data-id="${r.customer_id}">${urgBox(r.days_remaining)}
        <span class="main-t"><b>${fullName(r)}</b><small>${svc(r.service_type)} · ${t('f.end')} <bdi class="ltr">${fmtDate(r.end_date)}</bdi>${r.marketing_consent ? '' : ' · ' + t('op.no_consent')}</small></span>
        <button class="btn xs" data-act="op-letter" data-c="${r.customer_id}" data-k="${r.id}">${ico('wand')}${t('op.sk_letter')}</button>
        ${contactActs(r, { contractId: r.id })}</div>`)}</div>`;
  }, { rows: 6 });
}
on('op-provider', (el) => { st.provider = el.value; setQuery({ provider: st.provider || null }); block(); });
on('op-campaign', () => navigate('/kampagnen?new=provider&provider=' + encodeURIComponent(st.provider)));
on('op-open', (el) => navigate('/kunden/' + el.dataset.id));
on('op-archive', async (el) => {
  const c = await get('/customers/' + el.dataset.id).catch(() => null);
  (await import('./archive.js')).openArchive({ customer: c ? c.customer : null });
});
on('op-confirm', async (el) => { try { await patch('/contracts/' + el.dataset.id, { submission_status: 'confirmed' }); toast(t('op.confirmed'), 'ok'); loadSummary(); block(); } catch (e) { toastErr(e); } });
on('op-reject', async (el) => {
  const reason = await promptDialog({ title: t('cr.reject_t'), label: t('f.reason'), required: true, placeholder: t('kf.reason_ph') });
  if (!reason) return;
  try { await patch('/contracts/' + el.dataset.id, { submission_status: 'rejected', rejection_reason: reason }); toast(t('a.saved'), 'ok'); loadSummary(); block(); } catch (e) { toastErr(e); }
});
on('op-letter', async (el) => {
  const m = modal({ title: t('op.sk_letter'), size: 'wide', body: skeleton(6) });
  try {
    const r = await post('/assistant/generate', { kind: 'sonderkuendigung', customer_id: el.dataset.c, contract_id: el.dataset.k });
    m.set(html`<div class="row gap2 mb3"><b class="grow">${r.subject}</b><button class="btn sm" data-act="op-copy">${ico('copy')}${t('a.copy')}</button></div>
      <div class="letter" id="op-letter-text" contenteditable="true">${r.body}</div>`);
  } catch (e) { m.set(errorBox(e)); }
});
on('op-copy', () => { const el = $('#op-letter-text'); if (el) copy(el.innerText); });
