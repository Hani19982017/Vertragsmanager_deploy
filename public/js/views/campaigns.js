/* Kampagnen — segmented outreach with the safety model (spec 5.8): consent for marketing, opt-out line,
   WhatsApp prepared only, daily caps, auto-pause above 5 % failures or opt-outs, live preview against a real customer. */
import { html, raw, join, mount, on, $, $$, formData, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, canFull, team, tags } from '../core/state.js';
import { get, post } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, btn, load, empty, modal, field, input, select, textarea, toast, toastErr, badge, svcOptions, closeAll, skeleton, errorBox, confirmDialog } from '../core/ui.js';
import { fmtDate, fmtDateTime, fmtNum } from '../core/format.js';
import { fullName } from './contact.js';

const ST_TONE = { running: 'accent', paused: 'warning', completed: 'success', draft: '' };
const statusB = (k) => badge(t('cp.st_' + k.status) + (k.status === 'paused' && k.paused_reason ? ' · ' + t('cp.pr_' + k.paused_reason) : ''), ST_TONE[k.status], k.status === 'paused' ? 'pause' : k.status === 'completed' ? 'check' : 'play');

export async function render(root, ctx) {
  mount(root, html`<div class="page-head"><div><h1>${t('nav.campaigns')}</h1><div class="sub">${t('cp.sub')}</div></div>
    ${btn(t('cp.new'), { icon: 'plus', act: 'cp-new', cls: 'primary sm' })}</div>
    <div class="card pad mb4" style="margin-bottom:var(--sp4)"><div class="row wrap gap3 f13 sec">
      ${join([['shieldCheck', 'cp.r1'], ['x', 'cp.r2'], ['wa', 'cp.r3'], ['clock', 'cp.r4'], ['pause', 'cp.r5']], ([i, k]) => html`<span class="row gap1">${ico(i, 'sm')}${t(k)}</span>`)}</div></div>
    <div class="card" id="cp-list"></div>`);
  list();
  const q = ctx.query;
  if (q.new) {
    let seg = null;
    if (q.new === 'selection') { try { seg = { type: 'customers', ids: JSON.parse(sessionStorage.getItem('vm_campaign_ids') || '[]') }; } catch (_) { seg = null; } }
    if (q.new === 'provider') seg = { type: 'provider', provider: q.provider || '' };
    if (q.new === 'sector') seg = { type: 'missing_sector', sector: q.sector || 'energy' };
    history.replaceState({}, '', '/kampagnen');
    wizard(seg);
  }
}
function list() {
  load($('#cp-list'), async () => {
    const rows = await get('/campaigns');
    if (!rows.length) return empty({ icon: 'megaphone', tone: 'accent', title: t('cp.first'), text: t('cp.first_t'), action: { label: t('cp.new'), act: 'cp-new', icon: 'plus' } });
    return html`<div class="table-wrap"><table class="table"><thead><tr><th>${t('cp.c_name')}</th><th>${t('cp.c_channel')}</th><th>${t('cp.c_status')}</th><th>${t('cp.c_progress')}</th><th class="w0">${t('cp.c_issues')}</th><th class="w0">${t('cp.c_created')}</th></tr></thead>
      <tbody>${join(rows, (k) => {
        const pct = k.total_count ? Math.round(k.sent_count / k.total_count * 100) : 0;
        return html`<tr class="clickable" data-act="nav-to" data-to="/kampagnen/${k.id}">
          <td><b>${k.name}</b><div class="f12 muted">${t('cp.cat_' + k.category)}${k.excluded_count ? ' · ' + t('cp.excluded_n', { n: k.excluded_count }) : ''}</div></td>
          <td>${k.channel === 'email' ? badge(t('ch.email'), 'info', 'mail') : badge('WhatsApp', 'success', 'wa')}</td>
          <td>${statusB(k)}</td>
          <td style="min-width:180px"><div class="row gap2"><div class="progress grow ${k.status === 'completed' ? 'good' : ''}"><i style="width:${pct}%"></i></div><span class="f12 tnum">${k.sent_count}/${k.total_count}</span></div></td>
          <td class="w0 f13">${k.failed ? html`<span class="badge danger">${k.failed} ${t('cp.failed')}</span>` : ''} ${k.opted_out ? html`<span class="badge warning">${k.opted_out} ${t('cp.opted')}</span>` : ''}${!k.failed && !k.opted_out ? html`<span class="muted">—</span>` : ''}</td>
          <td class="w0 f13 sec">${fmtDate(k.created_at)}<div class="f12 muted">${k.created_by_name || ''}</div></td></tr>`;
      })}</tbody></table></div>`;
  }, { rows: 5 });
}
on('cp-new', () => wizard(null));

// ---------------------------------------------------------------------------
// Wizard
// ---------------------------------------------------------------------------
let W = null;
const SEGS = ['expiring', 'missing_sector', 'missing_service', 'provider', 'location', 'agent', 'dormant', 'tag', 'customers'];
async function wizard(seg) {
  const [members, tg, provs, tpl] = await Promise.all([canFull('customers.view.all') ? team().catch(() => []) : [], tags().catch(() => []),
    get('/contracts/providers').catch(() => []), get('/settings/templates').catch(() => ({ templates: [], variables: [] }))]);
  W = { seg: seg || { type: 'expiring', days: 90 }, members, tags: tg, provs, tpl, channel: 'email', category: 'utility' };
  modal({
    title: t('cp.new'), size: 'xwide',
    body: html`<div class="grid" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);align-items:start">
      <form id="cp-form" data-submit="cp-create" autocomplete="off">
        <div class="section-t" style="margin-top:0">1 · ${t('cp.audience')}</div>
        <div class="form-grid">
          ${field(t('cp.segment'), select('seg_type', SEGS.filter((s) => s !== 'customers' || W.seg.type === 'customers').filter((s) => s !== 'agent' || members.length).filter((s) => s !== 'tag' || tg.length).map((s) => [s, t('cp.seg_' + s)]), W.seg.type, { change: 'cp-seg' }), { cls: 'span2' })}
          <div class="span2" id="cp-seg-fields"></div>
        </div>
        <div class="section-t">2 · ${t('cp.channel')}</div>
        <div class="row gap3 wrap">
          <div class="seg" id="cp-ch">${join([['email', 'mail', t('ch.email')], ['whatsapp', 'wa', 'WhatsApp']], ([k, i, l]) => html`<button type="button" class="${W.channel === k ? 'on' : ''}" data-act="cp-ch" data-v="${k}">${ico(i)}${l}</button>`)}</div>
          <div class="seg" id="cp-cat">${join([['utility', t('cp.cat_utility')], ['marketing', t('cp.cat_marketing')]], ([k, l]) => html`<button type="button" class="${W.category === k ? 'on' : ''}" data-act="cp-cat" data-v="${k}">${l}</button>`)}</div>
        </div>
        <p class="f12 muted mt2" id="cp-cat-hint">${t('cp.cat_utility_t')}</p>
        <div class="section-t">3 · ${t('cp.message')}</div>
        <div class="form-grid">
          ${field(t('cp.name'), input('name', '', { required: true, placeholder: t('cp.name_ph'), dir: 'auto' }))}
          ${field(t('cp.template'), select('template', [['', t('cp.no_template')], ...W.tpl.templates.filter((x) => x.is_active !== false).map((x) => [x.id, x.name + ' (' + t('tp.ch_' + x.channel) + ')'])], '', { change: 'cp-tpl' }))}
          <div class="span2" id="cp-subject-wrap">${field(t('ib.subject'), input('subject', '', { dir: 'auto', input: 'cp-prev' }))}</div>
          ${field(t('ib.message'), textarea('message_body', t('cp.default_body'), { rows: 8, dir: 'auto', input: 'cp-prev' }), { cls: 'span2' })}
          <div class="span2 row gap1 wrap">${join(['kunde.anrede', 'kunde.vorname', 'kunde.nachname', 'vertrag.anbieter', 'vertrag.kuendigungstermin', 'vertrag.dienstleistung', 'fehlende.dienstleistungen', 'mitarbeiter.name', 'firma.name'],
            (v) => html`<button type="button" class="badge outline" data-act="cp-var" data-v="${v}" style="cursor:pointer">{{${v}}}</button>`)}</div>
          ${field(t('cp.daily'), input('daily_limit', 50, { type: 'number', min: 1, max: 250, input: 'cp-prev' }), { hint: t('cp.daily_hint') })}
        </div>
      </form>
      <aside class="card" style="position:sticky;top:0"><div class="panel-head"><h3>${ico('eye')}${t('cp.preview')}</h3></div><div class="panel-body" id="cp-prev">${skeleton(4)}</div></aside>
    </div>`,
    foot: html`<span class="left f12 muted">${ico('shieldCheck', 'sm')} ${t('cp.optout_auto')}</span><button class="btn" data-modal-close>${t('a.cancel')}</button>
      <button class="btn primary" type="submit" form="cp-form" id="cp-go">${ico('megaphone')}${t('cp.create')}</button>`,
    onClose: () => { W = null; }
  });
  segFields(); subj(); preview();
}
function segFields() {
  const s = W.seg, box = $('#cp-seg-fields'); if (!box) return;
  let f = '';
  if (s.type === 'expiring') f = field(t('cp.days'), select('seg_days', [[30, '30'], [60, '60'], [90, '90'], [180, '180'], [365, '365']], s.days || 90, { change: 'cp-segv' }));
  if (s.type === 'missing_sector') f = field(t('cp.sector_missing'), select('seg_sector', [['energy', t('sector.energy')], ['telecom', t('sector.telecom')], ['insurance', t('sector.insurance')]], s.sector || 'energy', { change: 'cp-segv' }));
  if (s.type === 'missing_service') f = field(t('cp.service_missing'), select('seg_service', svcOptions().filter(([k]) => k !== 'other'), s.service || 'gas', { change: 'cp-segv' }));
  if (s.type === 'provider') f = field(t('f.provider'), select('seg_provider', [['', t('op.choose')], ...W.provs.map((p) => [p.name, p.name + ' (' + p.n + ')'])], s.provider || '', { change: 'cp-segv' }));
  if (s.type === 'location') f = html`<div class="form-grid">${field(t('cp.plz'), input('seg_postal_prefix', s.postal_prefix || '', { dir: 'ltr', placeholder: '10', input: 'cp-segv' }))}${field(t('f.city'), input('seg_city', s.city || '', { input: 'cp-segv' }))}</div>`;
  if (s.type === 'agent') f = field(t('f.agent'), select('seg_user_id', W.members.map((u) => [u.id, u.name]), s.user_id || (W.members[0] || {}).id, { change: 'cp-segv' }));
  if (s.type === 'tag') f = field(t('cl.tag'), select('seg_tag_id', W.tags.map((x) => [x.id, x.name]), s.tag_id || (W.tags[0] || {}).id, { change: 'cp-segv' }));
  if (s.type === 'customers') f = html`<div class="picked">${ico('users')}<b>${t('cp.selection', { n: (s.ids || []).length })}</b></div>`;
  if (s.type === 'dormant') f = html`<p class="f13 sec">${t('cp.seg_dormant_t')}</p>`;
  mount(box, f);
  readSeg();
}
function readSeg() {
  const s = { type: W.seg.type };
  $$('#cp-seg-fields [name^=seg_]').forEach((el) => { s[el.name.slice(4)] = el.value; });
  if (W.seg.type === 'customers') s.ids = W.seg.ids;
  if (s.days) s.days = +s.days;
  W.seg = s;
}
on('cp-seg', (el) => { W.seg = { type: el.value, ids: W.seg.ids }; segFields(); preview(); });
on('cp-segv', () => { readSeg(); previewSoon(); });
on('cp-ch', (el) => { W.channel = el.dataset.v; $$('#cp-ch button').forEach((b) => b.classList.toggle('on', b === el)); subj(); preview(); });
on('cp-cat', (el) => { W.category = el.dataset.v; $$('#cp-cat button').forEach((b) => b.classList.toggle('on', b === el)); $('#cp-cat-hint').textContent = t('cp.cat_' + W.category + '_t'); preview(); });
function subj() { const w = $('#cp-subject-wrap'); if (w) w.hidden = W.channel !== 'email'; const d = $('#cp-form [name=daily_limit]'); if (d) d.max = W.channel === 'whatsapp' ? 250 : 2000; }
on('cp-var', (el) => {
  const ta = $('#cp-form [name=message_body]'); if (!ta) return;
  const v = '{{' + el.dataset.v + '}}', p = ta.selectionStart || ta.value.length;
  ta.value = ta.value.slice(0, p) + v + ta.value.slice(ta.selectionEnd || p);
  ta.focus(); ta.setSelectionRange(p + v.length, p + v.length);
  previewSoon();
});
on('cp-tpl', (el) => {
  const x = W.tpl.templates.find((y) => y.id === el.value); if (!x) return;
  const f = $('#cp-form');
  f.querySelector('[name=message_body]').value = x.body;
  if (x.subject) f.querySelector('[name=subject]').value = x.subject;
  if (!f.querySelector('[name=name]').value) f.querySelector('[name=name]').value = x.name;
  preview();
});
const previewSoon = debounce(() => preview(), 350);
on('cp-prev', () => previewSoon());
async function preview() {
  if (!W) return;
  const box = $('#cp-prev'); if (!box) return;
  const d = formData($('#cp-form'));
  try {
    const r = await post('/campaigns/preview', { segment: W.seg, channel: W.channel, category: W.category, subject: d.subject, message_body: d.message_body, daily_limit: d.daily_limit });
    if (!W) return;
    W.total = r.total;
    mount(box, html`<div class="grid g3 mb3" style="gap:8px">
        <div class="card" style="padding:10px"><div class="f12 muted">${t('cp.recipients')}</div><b class="f20 tnum">${fmtNum(r.total)}</b></div>
        <div class="card" style="padding:10px"><div class="f12 muted">${t('cp.excluded')}</div><b class="f20 tnum" style="color:${raw(r.excluded ? 'var(--warning-tx)' : 'inherit')}">${fmtNum(r.excluded)}</b></div>
        <div class="card" style="padding:10px"><div class="f12 muted">${t('cp.days_needed')}</div><b class="f20 tnum">${r.days}</b></div></div>
      ${r.excluded ? html`<p class="f12 sec mb2">${ico('shield', 'sm')} ${t('cp.excluded_t', { n: r.excluded })}</p>` : ''}
      ${r.unreachable ? html`<p class="f12 sec mb2">${ico('info', 'sm')} ${t('cp.unreachable_t', { n: r.unreachable, ch: W.channel === 'email' ? t('ch.email') : 'WhatsApp' })}</p>` : ''}
      ${r.rendered ? html`<div class="f12 muted mb1">${t('cp.preview_for', { name: r.rendered.customer })}</div>
        ${W.channel === 'email' && r.rendered.subject ? html`<div class="f13 mb1"><b>${r.rendered.subject}</b></div>` : ''}
        <div class="${W.channel === 'whatsapp' ? '' : 'letter'}" style="${W.channel === 'whatsapp' ? 'background:#e7fbd9;border-radius:14px 14px 14px 4px;padding:12px 14px;white-space:pre-wrap;font-size:14px;max-height:300px;overflow:auto' : 'padding:14px 16px;max-height:300px;overflow:auto;font-size:13.5px'}" dir="auto">${r.rendered.body}</div>`
        : empty({ icon: 'users', title: t('cp.nobody'), text: t('cp.nobody_t'), compact: true })}
      ${r.sample.length ? html`<details class="mt3"><summary class="f13 sec" style="cursor:pointer">${t('cp.sample')}</summary><ul class="f12 sec mt2" style="list-style:none">${join(r.sample, (u) => html`<li>${u.name} · <bdi class="ltr">${u.target}</bdi></li>`)}</ul></details>` : ''}`);
    $('#cp-go').disabled = !r.total;
  } catch (e) { mount(box, errorBox(e)); }
}
on('cp-create', async (form) => {
  const d = formData(form);
  if (!W.total) return toast(t('err.no_recipients'), 'err');
  if (!(await confirmDialog({ title: t('cp.confirm_t'), text: t('cp.confirm', { n: W.total, ch: W.channel === 'email' ? t('ch.email') : 'WhatsApp' }), ok: t('cp.create') }))) return;
  try {
    const k = await post('/campaigns', { name: d.name, subject: d.subject, message_body: d.message_body, daily_limit: d.daily_limit, segment: W.seg, channel: W.channel, category: W.category });
    closeAll(); toast(t('cp.created'), 'ok');
    try { sessionStorage.removeItem('vm_campaign_ids'); } catch (_) { /* ignore */ }
    navigate('/kampagnen/' + k.id);
  } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Campaign report with per-recipient status
// ---------------------------------------------------------------------------
let R = null;
export async function renderReport(root, ctx) {
  R = { id: ctx.params.id, prepared: null };
  mount(root, html`<div id="cr-root">${skeleton(6)}</div>`);
  await report();
}
async function report() {
  const root = $('#cr-root'); if (!root) return;
  let r;
  try { r = await get('/campaigns/' + R.id); } catch (e) { mount(root, html`<div class="card">${errorBox(e, 'cp-reload')}</div>`); return; }
  R.data = r;
  const k = r.campaign, s = r.stats;
  const sent = (s.sent || 0) + (s.delivered || 0) + (s.read || 0);
  const canSend = can('campaigns.send');
  mount(root, html`
    <div class="crumbs"><a href="/kampagnen" data-nav>${t('nav.campaigns')}</a>${ico('chevRight', 'sm')}<span>${k.name}</span></div>
    <div class="page-head"><div><h1>${k.name}</h1><div class="row gap2 mt2 wrap">${statusB(k)}${k.channel === 'email' ? badge(t('ch.email'), 'info', 'mail') : badge('WhatsApp', 'success', 'wa')}${badge(t('cp.cat_' + k.category), 'outline')}
      <span class="f13 muted">${fmtDateTime(k.created_at)} · ${t('cp.daily_n', { n: k.daily_limit })}</span></div></div>
      <div class="row gap2">${canSend && k.status === 'running' ? btn(k.channel === 'email' ? t('cp.run_email') : t('cp.run_wa'), { icon: k.channel === 'email' ? 'send' : 'wa', act: 'cp-run', cls: 'primary sm' }) : ''}
        ${canSend && k.status === 'running' ? btn(t('cp.pause'), { icon: 'pause', act: 'cp-pause', cls: 'sm' }) : ''}
        ${canSend && k.status === 'paused' ? btn(t('cp.resume'), { icon: 'play', act: 'cp-resume', cls: 'sm primary' }) : ''}</div></div>
    ${k.status === 'paused' && k.paused_reason && k.paused_reason !== 'manual' ? html`<div class="ro-banner">${ico('pause')}<span>${t('cp.autopaused', { reason: t('cp.pr_' + k.paused_reason) })}</span></div>` : ''}
    <div class="kpis" style="grid-template-columns:repeat(5,minmax(0,1fr));margin-bottom:var(--sp4)">
      ${join([['users', 'cp.total', k.total_count, 'accent'], ['send', 'cp.sent', sent, 'success'], ['clock', 'cp.pending', s.pending || 0, 'info'], ['alertCircle', 'cp.failed', s.failed || 0, 'danger'], ['x', 'cp.opted', s.opted_out || 0, 'warning']],
        ([i, l, v, tone]) => html`<div class="kpi tone-${tone}" style="min-height:0;cursor:default"><span class="k-top"><span class="k-ico">${ico(i)}</span>${t(l)}</span><span class="k-val">${fmtNum(v)}</span></div>`)}</div>
    <div id="cp-prepared"></div>
    <section class="panel"><div class="panel-head"><h3>${ico('list')}${t('cp.recipients')}</h3><span class="hint">${k.excluded_count ? t('cp.excluded_n', { n: k.excluded_count }) : ''}</span></div>
      <div class="table-wrap" style="max-height:60vh"><table class="table"><thead><tr><th>${t('cl.c_name')}</th><th>${t('cp.target')}</th><th>${t('cp.c_status')}</th><th class="w0">${t('cp.when')}</th><th class="w0"></th></tr></thead>
      <tbody>${join(r.recipients, (x) => html`<tr><td><a href="/kunden/${x.customer_id}" data-nav>${fullName(x)}</a></td>
        <td class="f13 ltr">${k.channel === 'email' ? x.email : (x.whatsapp || x.phone)}</td>
        <td>${badge(t('cs.' + x.status), { sent: 'success', delivered: 'success', read: 'success', failed: 'danger', opted_out: 'warning', pending: '' }[x.status])}${x.error_reason ? html` <span class="f12 muted">${t('err.' + x.error_reason) !== 'err.' + x.error_reason ? t('err.' + x.error_reason) : x.error_reason}</span>` : ''}</td>
        <td class="w0 f13 sec">${x.sent_at ? fmtDateTime(x.sent_at) : '—'}</td>
        <td class="w0">${canSend && x.status !== 'opted_out' ? html`<button class="btn xs ghost" data-act="cp-opt" data-id="${x.id}">${t('cp.mark_opt')}</button>` : ''}</td></tr>`)}</tbody></table></div></section>`);
  if (R.prepared) paintPrepared();
}
on('cp-reload', () => report());
on('cp-pause', async () => { try { await post('/campaigns/' + R.id + '/pause'); report(); } catch (e) { toastErr(e); } });
on('cp-resume', async () => { try { await post('/campaigns/' + R.id + '/resume'); report(); } catch (e) { toastErr(e); } });
on('cp-run', async (el) => {
  el.disabled = true;
  try {
    const r = await post('/campaigns/' + R.id + '/run');
    if (r.cap_reached) toast(t('cp.cap'), 'info');
    else if (r.prepared) { R.prepared = r.prepared; toast(t('cp.prepared', { n: r.prepared.length }), 'ok'); }
    else toast(t('cp.batch', { sent: r.sent, failed: r.failed }) + (r.auto_paused ? ' · ' + t('cp.autopause_now') : ''), r.failed ? 'err' : 'ok');
    report();
  } catch (e) { el.disabled = false; toastErr(e); }
});
function paintPrepared() {
  const list = R.prepared.filter((p) => !p.done);
  mount($('#cp-prepared'), list.length ? html`<section class="panel mb4" style="margin-bottom:var(--sp4)"><div class="panel-head"><h3>${ico('wa')}${t('cp.wa_batch', { n: list.length })}</h3><span class="hint">${t('cp.wa_hint')}</span></div>
    <div class="list">${join(list, (p) => html`<div class="li"><span class="main-t"><b>${p.name}</b><small class="ltr">+${p.number}</small><span class="note" dir="auto">${p.text}</span></span>
      <span class="acts" style="opacity:1"><a class="btn xs" href="${p.link}" target="_blank" rel="noopener" data-act="cp-wa-open" data-rid="${p.recipient_id}">${ico('wa')}${t('cp.open_wa')}</a>
      <button class="btn xs primary" data-act="cp-mark" data-rid="${p.recipient_id}" data-s="sent">${ico('check')}${t('cp.mark_sent')}</button>
      <button class="btn xs ghost" data-act="cp-mark" data-rid="${p.recipient_id}" data-s="failed">${t('cp.mark_failed')}</button></span></div>`)}</div></section>` : '');
}
on('cp-wa-open', (el) => { window.open(el.getAttribute('href'), '_blank', 'noopener'); });
on('cp-mark', async (el) => {
  try {
    const r = await post('/campaigns/' + R.id + '/recipients/' + el.dataset.rid, { status: el.dataset.s });
    const p = R.prepared.find((x) => x.recipient_id === el.dataset.rid); if (p) p.done = true;
    if (r.auto_paused) toast(t('cp.autopause_now'), 'err');
    report();
  } catch (e) { toastErr(e); }
});
on('cp-opt', async (el) => {
  if (!(await confirmDialog({ title: t('cp.mark_opt'), text: t('cp.opt_t'), ok: t('cp.mark_opt') }))) return;
  try { await post('/campaigns/' + R.id + '/recipients/' + el.dataset.id, { status: 'opted_out' }); report(); } catch (e) { toastErr(e); }
});
