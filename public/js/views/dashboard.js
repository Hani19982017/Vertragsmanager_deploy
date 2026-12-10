/* Übersicht — the command centre (spec 5.1). Shell first, every section streams on its own. */
import { html, raw, join, mount, on, $ } from '../core/dom.js';
import { t, getLang } from '../core/i18n.js';
import { S, can } from '../core/state.js';
import { get } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, btn, load, empty, urgBox, svc, sectorIcon, badge, skeleton } from '../core/ui.js';
import { fmtDate, fmtNum, monthLabel, relTime, daysUntil } from '../core/format.js';
import { stackedBars, SECTOR_COLORS } from '../core/chart.js';
import { contactActs, fullName, onChange, doneFollowup, reg } from './contact.js';
import { eventInfo } from './feed.js';

let state = { month: null, sector: null };
let off = null;

export async function render(root, ctx) {
  state = { month: ctx.query.m || null, sector: null };
  const firstUse = S.me.usage && S.me.usage.customers === 0;
  mount(root, html`
    <section class="hero"><div class="hero-in">
      <div class="grow">
        <div class="hero-date">${longDate()}</div>
        <h1>${greet()}, ${S.me.name.split(' ')[0]}.</h1>
        <p id="d-sum"><span class="skel skel-line" style="display:inline-block;width:320px;opacity:.25"></span></p>
      </div>
      <div class="qa-row">
        ${can('contracts.create') ? btn(t('qa.archive'), { cls: 'primary', icon: 'filePlus', act: 'qa-archive' }) : ''}
        ${can('customers.create') ? btn(t('qa.customer'), { icon: 'userPlus', act: 'qa-customer' }) : ''}
        ${can('documents.upload') ? btn(t('qa.upload'), { icon: 'upload', act: 'qa-upload' }) : ''}
      </div></div></section>
    ${firstUse ? onboarding() : ''}
    <div class="kpis" id="d-kpis">${skeleton(6, 'cards')}</div>
    <div class="dash-grid">
      <section class="panel">
        <div class="panel-head"><h2>${ico('chart')}${t('dash.pipeline')}</h2><span class="hint hide-sm">${t('dash.pipeline_hint')}</span>
          <div class="end legend">${join(['energy', 'telecom', 'insurance'], (s) => html`<span><i style="background:${SECTOR_COLORS[s]}"></i>${t('sector.' + s)}</span>`)}</div></div>
        <div class="chart-wrap" id="d-pipe"><div class="skel" style="height:250px"></div></div>
      </section>
      <section class="panel" style="max-height:372px">
        <div class="panel-head"><h2>${ico('activity')}${t('dash.activity')}</h2><span class="hint end">${can('customers.view.all') && S.me.permissions['customers.view.all'] === true ? t('dash.team') : t('dash.mine')}</span></div>
        <div id="d-feed" style="overflow:auto"></div>
      </section>
    </div>
    <div class="queue">
      <section class="panel"><div class="panel-head"><h2>${ico('calCheck')}${t('dash.followups')}</h2><span class="badge end" id="n-fu"></span></div><div class="list" id="d-fu"></div></section>
      <section class="panel"><div class="panel-head"><h2>${ico('clock')}${t('dash.due')}</h2><span id="d-due-filter" class="end row gap1"></span><span class="badge" id="n-due"></span></div><div class="list" id="d-due"></div></section>
      <section class="panel"><div class="panel-head"><h2>${ico('alert')}${t('dash.attention')}</h2><span class="badge end" id="n-att"></span></div><div class="list" id="d-att"></div></section>
    </div>`);
  loadAll();
  if (off) off();
  off = onChange(() => { loadSummary(); loadKpis(); loadQueue(); loadFeed(); });
}
export function destroy() { if (off) { off(); off = null; } }

function loadAll() { loadSummary(); loadKpis(); loadPipeline(); loadQueue(); loadFeed(); }

function greet() {
  const h = new Date().getHours();
  return t(h < 11 ? 'dash.morning' : h < 18 ? 'dash.day' : 'dash.evening');
}
function longDate() {
  return new Date().toLocaleDateString(getLang() === 'ar' ? 'ar-EG' : 'de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', numberingSystem: 'latn' });
}

async function loadSummary() {
  const el = $('#d-sum'); if (!el) return;
  try {
    const g = await get('/dashboard/greeting');
    const parts = [];
    if (g.urgent) parts.push(t('dash.s_urgent', { n: g.urgent }));
    if (g.followups) parts.push(t('dash.s_followups', { n: g.followups }));
    if (g.rejected) parts.push(t('dash.s_rejected', { n: g.rejected }));
    mount(el, parts.length ? html`${t('dash.today')} ${raw(parts.map((p) => '<b>' + p + '</b>').join(', '))}.` : t('dash.s_none'));
  } catch (_) { mount(el, ''); }
}

const KPI = {
  urgent: ['alertCircle', 'kpi.urgent', true], in60: ['clock', 'kpi.in60', true], followups: ['calCheck', 'kpi.followups', true],
  renewal: ['trendUp', 'kpi.renewal', false], customers: ['users', 'kpi.customers', false], commissions: ['euro', 'kpi.commissions', true]
};
function trend(k) {
  if (k.key === 'customers') {
    return k.netNew ? html`<span class="trend up">${ico('trendUp', 'sm')}+${k.netNew}</span><span>${t('kpi.net_new')}</span>` : html`<span>${t('kpi.no_new')}</span>`;
  }
  if (k.prev === null || k.prev === undefined || k.value === null) {
    return html`<span>${k.key === 'followups' ? t('kpi.today_overdue') : k.key === 'commissions' ? t('kpi.count_only') : t('kpi.no_trend')}</span>`;
  }
  const d = k.value - k.prev;
  const badIsUp = KPI[k.key][2];
  if (d === 0) return html`<span class="trend flat">±0</span><span>${t('kpi.vs_' + k.period)}</span>`;
  const up = d > 0;
  const cls = up ? (badIsUp ? 'up bad' : 'up') : (badIsUp ? 'down good' : 'down');
  return html`<span class="trend ${cls}">${ico(up ? 'trendUp' : 'trendDown', 'sm')}${up ? '+' : '−'}${Math.abs(d)}${k.unit === '%' ? ' pp' : ''}</span><span>${t('kpi.vs_' + k.period)}</span>`;
}
async function loadKpis() {
  await load($('#d-kpis'), async () => {
    const cards = await get('/dashboard/kpis');
    return join(cards, (k) => {
      const [icon, label] = KPI[k.key] || ['grid', k.key];
      const zero = k.value === 0 || k.value === null;
      return html`<button class="kpi tone-${k.tone} ${zero ? 'muted' : ''}" data-act="nav-to" data-to="${k.link}">
        <span class="k-top"><span class="k-ico">${ico(icon)}</span>${t(label)}</span>
        <span class="k-val">${k.value === null ? '—' : fmtNum(k.value)}${k.unit && k.value !== null ? html`<small>${k.unit}</small>` : ''}</span>
        <span class="k-foot">${trend(k)}</span></button>`;
    });
  }, { silent: !!$('#d-kpis button.kpi'), skeleton: skeleton(6, 'cards') });
}

let pipeData = [];
async function loadPipeline() {
  const el = $('#d-pipe'); if (!el) return;
  try {
    const months = await get('/dashboard/pipeline');
    const total = months.reduce((s, m) => s + m.energy + m.telecom + m.insurance + m.other, 0);
    if (!total) {
      mount(el, empty({ icon: 'chart', title: t('dash.pipe_empty'), text: t('dash.pipe_empty_t'),
        action: can('contracts.create') ? { label: t('qa.archive'), act: 'qa-archive', icon: 'filePlus' } : null, compact: true }));
      return;
    }
    pipeData = months.map((m, i) => ({ key: m.m, label: monthLabel(m.m, true), sub: (i === 0 || m.m.endsWith('-01')) ? m.m.slice(0, 4) : '',
      title: monthLabel(m.m), values: m }));
    const series = ['energy', 'telecom', 'insurance', 'other'].filter((s) => s !== 'other' || months.some((m) => m.other))
      .map((s) => ({ key: s, label: t('sector.' + s), color: SECTOR_COLORS[s] }));
    drawPipe(series);
  } catch (e) { mount(el, html`<div class="errorbox">${ico('alertCircle')}<b>${t('state.error_title')}</b><button class="btn sm" data-act="d-pipe-retry">${t('state.retry')}</button></div>`); }
}
let pipeSeries = [];
function drawPipe(series) {
  if (series) pipeSeries = series;
  stackedBars($('#d-pipe'), pipeData, pipeSeries, {
    selected: state.month, label: t('dash.pipeline'), hint: t('dash.pipe_click'),
    onClick: (d) => { state.month = state.month === d.key ? null : d.key; drawPipe(); loadQueue(true); }
  });
}
on('d-pipe-retry', () => loadPipeline());
on('d-clear-month', () => { state.month = null; drawPipe(); loadQueue(true); });

async function loadQueue(onlyDue) {
  const q = state.month ? '?month=' + state.month : '';
  const f = $('#d-due-filter');
  if (f) mount(f, state.month ? html`<button class="badge accent" data-act="d-clear-month">${monthLabel(state.month)} ${ico('x', 'sm')}</button>` : '');
  const data = get('/dashboard/queue' + q);
  const set = (id, n) => { const b = $(id); if (b) b.textContent = n; };
  if (!onlyDue) {
    load($('#d-fu'), async () => {
      const r = await data; set('#n-fu', r.followups.length);
      if (!r.followups.length) return empty({ icon: 'calCheck', tone: 'good', title: t('dash.fu_empty'), text: t('dash.fu_empty_t'), compact: true, action: { label: t('qa.task'), act: 'qa-task', icon: 'plus', cls: '' } });
      return join(r.followups, fuRow);
    }, { rows: 4 });
    load($('#d-att'), async () => {
      const r = await data; set('#n-att', r.attention.length);
      if (!r.attention.length) return empty({ icon: 'shieldCheck', tone: 'good', title: t('dash.att_empty'), text: t('dash.att_empty_t'), compact: true });
      return join(r.attention, attRow);
    }, { rows: 4 });
  }
  load($('#d-due'), async () => {
    const r = await data; set('#n-due', r.due.length);
    if (!r.due.length) return empty({ icon: 'checkCircle', tone: 'good', title: state.month ? t('dash.due_empty_m') : t('dash.due_empty'), text: state.month ? '' : t('dash.due_empty_t'), compact: true });
    return join(r.due, dueRow);
  }, { rows: 5 });
}

function fuRow(r) {
  const days = daysUntil(r.due);
  const late = days !== null && days < 0;
  const row = Object.assign({}, r, { id: r.type + ':' + r.id, contract_id: r.type === 'contract' ? r.id : null });
  reg(row);
  return html`<div class="li ${r.customer_id ? 'click' : ''}" ${r.customer_id ? raw('data-act="open-cust" data-id="' + r.customer_id + '"') : ''}>
    <span class="sector-ico ${r.type === 'task' ? 'other' : ''}" style="${r.type === 'task' ? '' : 'background:var(--accent-bg);color:var(--accent)'}">${ico(r.type === 'task' ? 'calCheck' : 'calendar')}</span>
    <span class="main-t"><b>${r.first_name ? fullName(r) : (r.note || t('fu.task'))}</b>
      <small>${r.type === 'task' ? t('fu.task') : html`${svc(r.service_type)}${r.provider_name ? ' · ' + r.provider_name : ''}`} · <span class="${late ? 'days-chip red' : ''}">${days === 0 ? t('fu.today') : late ? t('fu.late', { n: -days }) : fmtDate(r.due)}</span></small>
      ${r.note && r.first_name ? html`<span class="note">${r.note}</span>` : ''}</span>
    ${contactActs(row, { outcome: false, extra: html`<button class="qa ok" data-act="d-done" data-type="${r.type}" data-id="${r.id}" data-tip="${t('fu.mark_done')}" aria-label="${t('fu.mark_done')}">${ico('check')}</button>` })}
  </div>`;
}
function dueRow(r) {
  return html`<div class="li click" data-act="open-cust" data-id="${r.customer_id}">
    ${urgBox(r.days_remaining)}
    <span class="main-t"><b>${fullName(r)}</b><small>${svc(r.service_type)}${r.provider_name ? ' · ' + r.provider_name : ''} · <bdi class="ltr">${fmtDate(r.cancel_deadline)}</bdi></small>
      ${r.submission_status === 'rejected' ? html`<span class="badge danger mt1">${t('sub.rejected')}</span>` : r.status === 'contacted' ? html`<span class="badge info mt1">${t('st.contacted')}${r.follow_up_date ? ' · ' + fmtDate(r.follow_up_date) : ''}</span>` : ''}</span>
    ${contactActs(r, { contractId: r.id })}
  </div>`;
}
const ATT = {
  rejected: ['x', 'danger', (r) => t('att.rejected', { reason: r.info || t('att.no_reason') })],
  past_deadline: ['alertCircle', 'danger', (r) => t('att.past', { n: r.info })],
  withdrawal: ['hourglass', 'violet', (r) => t('att.withdrawal', { n: r.info })],
  incomplete: ['fileSearch', 'warning', () => t('att.incomplete')],
  sync_failed: ['plug', 'danger', (r) => t('att.sync', { kind: r.provider_name || '' })],
  suggestions: ['sparkles', 'accent', (r) => t('att.suggestions', { n: r.info })]
};
const TONE = { danger: ['var(--danger-bg)', 'var(--danger)'], warning: ['var(--warning-bg)', '#d98200'], violet: ['var(--violet-bg)', 'var(--violet)'], accent: ['var(--accent-bg)', 'var(--accent)'] };
function attRow(r) {
  const [icon, tone, text] = ATT[r.kind] || ['alert', 'warning', () => r.kind];
  const [bg, fg] = TONE[tone];
  const target = r.kind === 'suggestions' ? '/posteingang?box=suggestions' : r.kind === 'sync_failed' ? '/integrationen' : r.customer_id ? '/kunden/' + r.customer_id : '/';
  return html`<div class="li click" data-act="nav-to" data-to="${target}">
    <span class="sector-ico" style="background:${raw(bg)};color:${raw(fg)}">${ico(icon)}</span>
    <span class="main-t"><b>${r.kind === 'suggestions' || r.kind === 'sync_failed' ? text(r) : fullName(r)}</b>
      <small>${r.kind === 'suggestions' || r.kind === 'sync_failed' ? (r.kind === 'sync_failed' ? r.info || '' : t('att.suggestions_t')) : html`${r.service_type ? svc(r.service_type) + ' · ' : ''}${r.provider_name ? r.provider_name + ' · ' : ''}${text(r)}`}</small></span>
    ${r.first_name ? contactActs(r, { contractId: r.kind === 'incomplete' || r.kind === 'rejected' ? null : r.id }) : html`<span class="acts">${ico('chevRight', 'dir')}</span>`}
  </div>`;
}
on('open-cust', (el) => navigate('/kunden/' + el.dataset.id));
on('d-done', async (el) => { el.disabled = true; if (!(await doneFollowup(el.dataset.type, el.dataset.id))) el.disabled = false; });

async function loadFeed() {
  await load($('#d-feed'), async () => {
    const rows = await get('/dashboard/activity');
    if (!rows.length) return empty({ icon: 'activity', title: t('dash.feed_empty'), text: t('dash.feed_empty_t'), compact: true });
    return html`<ul class="feed">${join(rows, (e) => {
      const i = eventInfo(e, true);
      return html`<li ${e.customer_id ? raw('data-act="open-cust" data-id="' + e.customer_id + '" style="cursor:pointer"') : ''}><span class="f-ico ${i.tone}">${ico(i.icon)}</span>
        <span class="f-t">${i.text}<small>${relTime(e.created_at)}</small></span></li>`;
    })}</ul>`;
  }, { rows: 5 });
}

function onboarding() {
  const steps = [
    ['filePlus', 'ob.s1', 'ob.s1_t', can('contracts.create') ? 'qa-archive' : null],
    ['database', 'ob.s2', 'ob.s2_t', can('customers.create') ? 'qa-import' : null],
    ['userPlus', 'ob.s3', 'ob.s3_t', can('team.manage') ? 'ob-team' : null],
    ['inbox', 'ob.s4', 'ob.s4_t', can('inbox.access') ? 'ob-inbox' : null]
  ].filter((s) => s[3]);
  if (!steps.length) return '';
  return html`<section class="panel mb4" style="margin-bottom:var(--sp4)"><div class="panel-head"><h2>${ico('sparkles')}${t('ob.title')}</h2><span class="hint">${t('ob.sub')}</span></div>
    <div class="grid g4 panel-body">${join(steps, ([icon, title, text, act], i) => html`<button class="choice" data-act="${act}" style="align-items:flex-start">
      <span class="c-ico" style="background:var(--accent-bg);color:var(--accent)">${ico(icon)}</span><span><b>${i + 1}. ${t(title)}</b><small>${t(text)}</small></span></button>`)}</div></section>`;
}
on('ob-team', () => navigate('/team'));
on('ob-inbox', () => navigate('/posteingang'));
