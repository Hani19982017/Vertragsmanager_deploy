/* Abonnement — plan, usage meters, plans (monthly / yearly), invoices. */
import { html, raw, join, mount, on, $ } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S } from '../core/state.js';
import { get, post } from '../core/api.js';
import { ico, badge, toast, toastErr, skeleton, errorBox } from '../core/ui.js';
import { fmtDate, fmtNum, fmtBytes } from '../core/format.js';

let cycle = 'monthly', O = null, P = null;
export async function render(root) {
  mount(root, html`<div class="page-head"><div><h1>${t('nav.billing')}</h1><div class="sub">${t('bl.sub')}</div></div></div><div id="bl-body">${skeleton(4, 'cards')}</div>`);
  try { [O, P] = await Promise.all([get('/billing/overview'), get('/billing/plans')]); }
  catch (e) { mount($('#bl-body'), html`<div class="card">${errorBox(e, 'reload-view')}</div>`); return; }
  paint();
}
function meter(label, used, max, extra) {
  const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
  return html`<div class="meter"><div class="m-top"><span>${label}</span><span class="tnum">${fmtNum(used)}${max ? ' / ' + fmtNum(max) : ''}</span></div>
    <div class="progress ${pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : 'good'}"><i style="width:${Math.max(2, pct)}%"></i></div>${extra ? html`<span class="f12 muted">${extra}</span>` : ''}</div>`;
}
function paint() {
  const trial = O.status === 'trial';
  const left = S.me.trialDaysLeft;
  const tone = { trial: 'info', active: 'success', past_due: 'danger', suspended: 'danger', cancelled: '' }[O.status] || '';
  mount($('#bl-body'), html`
    ${O.readOnly ? html`<div class="ro-banner">${ico('lock')}<span>${t('ro.banner')}</span></div>` : ''}
    <div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);align-items:stretch">
      <section class="card pad"><div class="row gap2 mb2"><span class="f13 sec">${t('bl.current')}</span>${badge(t('bl.st_' + O.status), tone)}</div>
        <h2 style="font-size:28px;text-transform:capitalize">${O.plan}</h2>
        <p class="sec mt1">${trial ? (left > 0 ? t('trial.left', { n: left }) + ' · ' + t('bl.until', { date: fmtDate(O.trialEndsAt) }) : t('trial.ended')) : O.currentPeriodEnd ? t('bl.renews', { date: fmtDate(O.currentPeriodEnd) }) : ''}</p>
        ${!O.enforced && trial && left <= 0 ? html`<p class="f13 mt2" style="color:var(--success-tx)">${ico('checkCircle', 'sm')} ${t('bl.grace')}</p>` : ''}
        ${O.stripe && O.status !== 'trial' ? html`<button class="btn sm mt4" data-act="bl-portal">${ico('card')}${t('bl.portal')}</button>` : ''}</section>
      <section class="card pad"><h3 class="f14 mb3">${t('bl.usage')}</h3><div class="col gap4">
        ${meter(t('bl.customers'), O.usage.customers, O.limits.customers)}
        ${meter(t('bl.seats'), O.usage.seats, O.limits.seats)}
        <div class="row gap2 f13 sec">${ico('paperclip', 'sm')}${t('bl.docs', { n: fmtNum(O.usage.documents.n), size: fmtBytes(O.usage.documents.b) })}</div></div></section>
    </div>
    <div class="row mt5 mb3" style="justify-content:space-between;flex-wrap:wrap;gap:12px"><h2 class="f20">${t('bl.plans')}</h2>
      <div class="seg">${join([['monthly', t('bl.monthly')], ['yearly', t('bl.yearly')]], ([k, l]) => html`<button class="${cycle === k ? 'on' : ''}" data-act="bl-cycle" data-v="${k}">${l}${k === 'yearly' ? html` <span class="badge success" style="height:18px">${t('bl.save2')}</span>` : ''}</button>`)}</div></div>
    <div class="grid g3">${join(Object.entries(P.plans), ([name, p]) => {
      const cur = O.plan === name && O.status !== 'trial';
      return html`<article class="plan ${cur ? 'cur' : ''} ${name === 'growth' ? 'best' : ''}" data-best="${t('bl.popular')}">
        <h3>${name}</h3>
        <div class="price">${fmtNum(cycle === 'yearly' ? p.yearly : p.monthly)} €<small> / ${cycle === 'yearly' ? t('bl.year') : t('bl.month')}</small></div>
        <span class="f12 muted">${t('bl.net')}</span>
        <ul>${join([t('bl.f_customers', { n: p.customers }), t('bl.f_seats', { n: p.seats }), t('bl.f_all'), t('bl.f_support')], (f) => html`<li>${ico('check')}${f}</li>`)}</ul>
        <button class="btn ${cur ? '' : 'primary'} block" data-act="bl-choose" data-plan="${name}" ${cur || !P.enabled ? raw('disabled') : ''}>${cur ? t('bl.your_plan') : t('bl.choose')}</button>
      </article>`;
    })}</div>
    ${!P.enabled ? html`<p class="f13 sec mt3">${ico('info', 'sm')} ${t('bl.not_configured')}</p>` : ''}
    <section class="panel mt5"><div class="panel-head"><h3>${ico('receipt')}${t('bl.invoices')}</h3></div>
      ${O.invoices.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>${t('bl.number')}</th><th>${t('ig.when')}</th><th>${t('bl.amount')}</th><th>${t('cp.c_status')}</th><th class="w0"></th></tr></thead><tbody>
        ${join(O.invoices, (i) => html`<tr><td class="ltr">${i.number || i.id}</td><td>${fmtDate(i.date)}</td><td class="tnum">${fmtNum(i.total, 2)} ${String(i.currency).toUpperCase()}</td><td>${badge(t('bl.i_' + i.status) !== 'bl.i_' + i.status ? t('bl.i_' + i.status) : i.status, i.status === 'paid' ? 'success' : i.status === 'open' ? 'warning' : '')}</td>
          <td class="w0">${i.pdf ? html`<a class="btn xs" href="${i.pdf}" target="_blank" rel="noopener">${ico('download')}PDF</a>` : ''}</td></tr>`)}</tbody></table></div>`
        : html`<div class="panel-body f13 muted">${t('bl.no_invoices')}</div>`}</section>`);
}
on('bl-cycle', (el) => { cycle = el.dataset.v; paint(); });
on('bl-choose', async (el) => {
  el.disabled = true;
  try { const r = await post('/billing/checkout', { plan: el.dataset.plan, cycle }); location.href = r.url; }
  catch (e) { el.disabled = false; toastErr(e); }
});
on('bl-portal', async () => { try { const r = await post('/billing/portal'); location.href = r.url; } catch (e) { toastErr(e); } });
