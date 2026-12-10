/* Berichte — sector, provider, agent, month; renewal rate over time; funnel; commission counts; data quality panel; CSV / XLSX (spec 5.9). */
import { html, raw, join, mount, on, $ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/state.js';
import { get, download } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, empty, errorBox, skeleton, menu, toast, toastErr, svc, urgBox } from '../core/ui.js';
import { fmtNum, fmtDate, monthLabel } from '../core/format.js';
import { stackedBars, lineChart, donut, SECTOR_COLORS } from '../core/chart.js';
import { fullName } from './contact.js';

let tab = 'overview';
export async function render(root, ctx) {
  tab = ctx.query.tab === 'quality' ? 'quality' : 'overview';
  mount(root, html`<div class="page-head"><div><h1>${t('nav.reports')}</h1><div class="sub">${t('rp.sub')}</div></div>
      <button class="btn sm" data-act="rp-export">${ico('download')}${t('rp.export')}${ico('chevDown', 'sm')}</button></div>
    <div class="tabs">${join([['overview', 'chart', t('rp.t_overview')], ['quality', 'shieldAlert', t('rp.t_quality')]], ([k, i, l]) => html`<button class="${tab === k ? 'on' : ''}" data-act="rp-tab" data-k="${k}">${ico(i)}${l}</button>`)}</div>
    <div id="rp-body">${skeleton(6, 'cards')}</div>`);
  paint();
}
on('rp-tab', (el) => { tab = el.dataset.k; document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === el)); history.replaceState({}, '', '/berichte' + (tab === 'quality' ? '?tab=quality' : '')); paint(); });
on('rp-export', (el) => {
  const R = ['overview', 'sectors', 'providers', 'agents', 'months', 'renewal', 'funnel', 'commission', 'quality'];
  menu(el, [{ head: 'Excel (XLSX)' }, ...R.filter((r) => r !== 'commission' || can('commission.view')).map((r) => ({ label: t('rp.r_' + r), icon: 'database', act: 'rp-dl', attrs: { 'data-r': r, 'data-f': 'xlsx' } })),
    'hr', { head: 'CSV' }, { label: t('rp.r_' + (tab === 'quality' ? 'quality' : 'overview')), icon: 'download', act: 'rp-dl', attrs: { 'data-r': tab === 'quality' ? 'quality' : 'overview', 'data-f': 'csv' } }]);
});
on('rp-dl', async (el) => {
  try { await download('/reports/export?report=' + el.dataset.r + '&format=' + el.dataset.f, 'bericht.' + el.dataset.f); toast(t('rp.exported'), 'ok'); } catch (e) { toastErr(e); }
});

async function paint() {
  const box = $('#rp-body');
  try {
    if (tab === 'quality') return quality(box, await get('/reports/quality'));
    overview(box, await get('/reports'));
  } catch (e) { mount(box, html`<div class="card">${errorBox(e, 'rp-retry')}</div>`); }
}
on('rp-retry', () => paint());

const rate = (r, l) => (r + l ? Math.round(r / (r + l) * 100) : null);
function hbars(rows, label, value, max, color) {
  const m = max || Math.max(1, ...rows.map(value));
  return join(rows, (r) => html`<div class="hbar"><span class="hb-l trunc">${label(r)}</span><span class="hb-t"><i style="width:${Math.max(2, value(r) / m * 100)}%;${color ? 'background:' + color(r) : ''}"></i></span><span class="hb-v">${fmtNum(value(r))}</span></div>`);
}
function overview(box, o) {
  const total = o.bySector.reduce((s, x) => s + x.n, 0);
  if (!total) { mount(box, html`<div class="card">${empty({ icon: 'chart', tone: 'accent', title: t('rp.empty'), text: t('rp.empty_t'), action: can('contracts.create') ? { label: t('qa.archive'), act: 'qa-archive', icon: 'filePlus' } : null })}</div>`); return; }
  const f = o.funnel;
  const fmax = Math.max(1, f.archived);
  const ren = o.renewalTrend.reduce((a, x) => ({ r: a.r + x.renewed, l: a.l + x.lost }), { r: 0, l: 0 });
  mount(box, html`
    <div class="grid g4 mb4" style="margin-bottom:var(--sp4)">
      ${join([['file', t('rp.k_contracts'), fmtNum(total), 'accent'], ['clock', t('rp.k_open'), fmtNum(o.bySector.reduce((s, x) => s + x.open, 0)), 'warning'],
        ['trendUp', t('rp.k_rate'), rate(ren.r, ren.l) === null ? '—' : rate(ren.r, ren.l) + ' %', 'success'], ['users', t('rp.k_agents'), fmtNum(o.byAgent.length), 'info']],
        ([i, l, v, tone]) => html`<div class="kpi tone-${tone}" style="min-height:0;cursor:default"><span class="k-top"><span class="k-ico">${ico(i)}</span>${l}</span><span class="k-val">${v}</span></div>`)}</div>
    <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)">
      <section class="panel"><div class="panel-head"><h3>${ico('calendar')}${t('rp.months')}</h3><div class="end legend">${join(['energy', 'telecom', 'insurance'], (s) => html`<span><i style="background:${SECTOR_COLORS[s]}"></i>${t('sector.' + s)}</span>`)}</div></div><div class="chart-wrap" id="rp-months"></div></section>
      <section class="panel"><div class="panel-head"><h3>${ico('layers')}${t('rp.sectors')}</h3></div><div class="panel-body"><div id="rp-donut"></div>
        <div class="legend mt3" style="justify-content:center">${join(o.bySector, (s) => html`<span><i style="background:${SECTOR_COLORS[s.sector] || SECTOR_COLORS.other}"></i>${t('sector.' + s.sector)} · ${s.n}</span>`)}</div></div></section>
    </div>
    <div class="grid g2 mt4">
      <section class="panel"><div class="panel-head"><h3>${ico('trendUp')}${t('rp.renewal_trend')}</h3><span class="hint">${t('rp.renewal_hint')}</span></div><div class="chart-wrap" id="rp-trend"></div></section>
      <section class="panel"><div class="panel-head"><h3>${ico('filter')}${t('rp.funnel')}</h3></div><div class="panel-body"><div class="funnel">
        ${join([['archived', ''], ['due', ''], ['contacted', ''], ['renewed', 'good'], ['lost', 'bad']], ([k, cls]) => html`<div class="fs"><span>${t('rp.f_' + k)}</span><div class="fb ${cls}" style="width:${Math.max(6, f[k] / fmax * 100)}%">${fmtNum(f[k])}</div></div>`)}
      </div><p class="f12 muted mt3">${t('rp.funnel_hint')}</p></div></section>
    </div>
    <div class="grid g3 mt4">
      <section class="panel"><div class="panel-head"><h3>${ico('building')}${t('rp.providers')}</h3></div><div class="panel-body">${hbars(o.byProvider.slice(0, 12), (r) => r.provider, (r) => r.n)}</div></section>
      <section class="panel"><div class="panel-head"><h3>${ico('team')}${t('rp.agents')}</h3></div><div class="panel-body">
        <table class="table f13"><thead><tr><th>${t('f.agent')}</th><th class="w0">${t('rp.open')}</th><th class="w0">${t('rp.rate')}</th></tr></thead><tbody>
        ${join(o.byAgent, (r) => html`<tr><td class="trunc">${r.agent}</td><td class="w0 tnum">${r.open}</td><td class="w0 tnum">${rate(r.renewed, r.lost) === null ? '—' : rate(r.renewed, r.lost) + ' %'}</td></tr>`)}</tbody></table></div></section>
      <section class="panel"><div class="panel-head"><h3>${ico('target')}${t('rp.by_sector_rate')}</h3></div><div class="panel-body">
        ${o.renewalBySector.length ? hbars(o.renewalBySector, (r) => t('sector.' + r.sector), (r) => rate(r.renewed, r.lost) || 0, 100, (r) => SECTOR_COLORS[r.sector] || SECTOR_COLORS.other) : html`<p class="f13 muted">${t('rp.no_outcomes')}</p>`}
        ${o.commission ? html`<div class="section-t">${t('rp.commission')}</div>
          <div class="grid g3" style="gap:8px">${join([['received', 'success'], ['outstanding', 'warning'], ['pending', 'info']], ([k, tone]) => html`<div class="card" style="padding:10px"><div class="f12 muted">${t('rp.c_' + k)}</div><b class="f20 tnum" style="color:var(--${tone}-tx)">${fmtNum(o.commission[k])}</b></div>`)}</div>
          <p class="f12 muted mt2">${t('rp.counts_only')}</p>` : ''}</div></section>
    </div>`);
  const months = o.byMonth;
  const now = new Date();
  const data = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    const key = d.toISOString().slice(0, 7);
    const m = months.find((x) => x.month === key) || { energy: 0, telecom: 0, insurance: 0, other: 0 };
    data.push({ key, label: monthLabel(key, true), sub: i === 0 || key.endsWith('-01') ? key.slice(0, 4) : '', title: monthLabel(key), values: m });
  }
  stackedBars($('#rp-months'), data, ['energy', 'telecom', 'insurance', 'other'].map((s) => ({ key: s, label: t('sector.' + s), color: SECTOR_COLORS[s] })), { height: 240, onClick: (d) => navigate('/?m=' + d.key) });
  donut($('#rp-donut'), o.bySector.map((s) => ({ label: t('sector.' + s.sector), value: s.n, color: SECTOR_COLORS[s.sector] || SECTOR_COLORS.other })), { center: t('rp.k_contracts') });
  const pts = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const m = o.renewalTrend.find((x) => x.month === key);
    pts.push({ label: monthLabel(key, true), title: monthLabel(key), value: m ? rate(m.renewed, m.lost) : null, extra: m ? t('rp.trend_extra', { r: m.renewed, l: m.lost }) : '' });
  }
  lineChart($('#rp-trend'), pts, { max: 100, unit: ' %', name: t('rp.rate'), color: '#12a150', id: 'ren' });
}

const QUAL = [['no_end', 'calendar'], ['no_notice', 'clock'], ['no_provider', 'building'], ['no_document', 'paperclip'], ['past_deadline', 'alertCircle'], ['duplicates', 'merge'], ['no_contact', 'phone']];
function quality(box, q) {
  const total = QUAL.reduce((s, [k]) => s + q[k].length, 0);
  mount(box, html`<div class="card pad mb4" style="margin-bottom:var(--sp4)"><div class="row gap3">
      <span class="sector-ico" style="width:44px;height:44px;background:${raw(total ? 'var(--warning-bg);color:#d98200' : 'var(--success-bg);color:var(--success)')}">${ico(total ? 'shieldAlert' : 'shieldCheck', 'lg')}</span>
      <div class="grow"><b class="f16">${total ? t('rp.q_title', { n: total }) : t('rp.q_clean')}</b><div class="f13 sec">${t('rp.q_text')}</div></div></div></div>
    <div class="grid g2">${join(QUAL, ([k, icon]) => html`<section class="panel"><div class="panel-head"><h3>${ico(icon)}${t('rp.q_' + k)}</h3><span class="badge end ${q[k].length ? 'warning' : 'success'}">${q[k].length}</span></div>
      ${q[k].length ? html`<div class="list" style="max-height:340px;overflow:auto">${join(q[k].slice(0, 100), (r) => qrow(k, r))}</div>`
        : html`<div class="panel-body f13" style="color:var(--success-tx)">${ico('checkCircle', 'sm')} ${t('rp.q_ok')}</div>`}</section>`)}</div>`);
}
function qrow(k, r) {
  if (k === 'duplicates') {
    return html`<div class="li"><span class="main-t"><b><a href="/kunden/${r.a_id}" data-nav>${r.a_first} ${r.a_last}</a> ↔ <a href="/kunden/${r.b_id}" data-nav>${r.b_first} ${r.b_last}</a></b>
      <small>${t('rp.dup_' + r.reason)}</small></span>${can('customers.merge') ? html`<a class="btn xs" href="/kunden/${r.a_id}" data-nav>${ico('merge')}${t('rp.merge')}</a>` : ''}</div>`;
  }
  if (k === 'no_contact') return html`<a class="li click" href="/kunden/${r.customer_id}" data-nav style="color:inherit;text-decoration:none"><span class="main-t"><b>${fullName(r)}</b><small>${r.city || '—'}</small></span>${ico('chevRight', 'sm')}</a>`;
  return html`<a class="li click" href="/kunden/${r.customer_id}" data-nav style="color:inherit;text-decoration:none">${urgBox(r.days_remaining)}<span class="main-t"><b>${fullName(r)}</b>
    <small>${svc(r.service_type)} · ${r.provider_name || '—'} · ${t('f.deadline')} <bdi class="ltr">${fmtDate(r.cancel_deadline)}</bdi></small></span>${ico('chevRight', 'sm')}</a>`;
}
