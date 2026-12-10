/* Integrationen — adapters rendered from the server's registry (a new adapter needs no screen change),
   write-only credentials, sandbox mode, sync runs, webhooks, tariff quotes (spec 7). */
import { html, raw, join, mount, on, $, formData } from '../core/dom.js';
import { t, has } from '../core/i18n.js';
import { get, post, del } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, btn, load, empty, drawer, modal, field, input, select, toggleRow, toast, toastErr, badge, closeAll, confirmDialog, copy, skeleton, errorBox } from '../core/ui.js';
import { fmtDateTime, smartTime, fmtNum } from '../core/format.js';

let D = null;
const SECTOR_STYLE = { insurance: ['umbrella', 'var(--insurance-bg)', '#6a4af0'], energy: ['zap', 'var(--energy-bg)', '#c17300'], telecom: ['wifi', 'var(--telecom-bg)', '#0b86c0'] };
const ST = { connected: ['success', 'checkCircle'], sandbox: ['info', 'box'], error: ['danger', 'alertCircle'], disconnected: ['', 'plug'] };
const lbl = (k) => (has('ig.f_' + k) ? t('ig.f_' + k) : k);
const desc = (a) => (has('ig.d_' + a.kind) ? t('ig.d_' + a.kind) : a.description);

export async function render(root) {
  mount(root, html`<div class="page-head"><div><h1>${t('nav.integrations')}</h1><div class="sub">${t('ig.sub')}</div></div></div><div id="ig-body">${skeleton(4, 'cards')}</div>`);
  await paint();
}
async function paint() {
  try { D = await get('/integrations'); } catch (e) { mount($('#ig-body'), html`<div class="card">${errorBox(e, 'reload-view')}</div>`); return; }
  const conf = (kind) => D.configured.find((x) => x.kind === kind);
  mount($('#ig-body'), html`
    <section class="integ mb4" style="margin-bottom:var(--sp4);flex-direction:row;align-items:center;flex-wrap:wrap">
      <span class="i-logo" style="background:var(--accent-bg);color:var(--accent)">${ico('mail')}</span>
      <div class="grow"><h3>${t('ig.mail')}</h3><p>${D.email ? html`<bdi class="ltr">${D.email.email}</bdi> · ${D.email.last_error ? html`<span style="color:var(--danger-tx)">${t('ib.sync_error')}</span>` : D.email.last_sync_at ? t('ib.synced', { when: smartTime(D.email.last_sync_at) }) : t('ig.never')}` : t('ig.mail_none')}</p></div>
      ${D.email ? badge(D.email.last_error ? t('ig.st_error') : t('ig.st_connected'), D.email.last_error ? 'danger' : 'success') : ''}
      <button class="btn sm" data-act="nav-to" data-to="/posteingang">${ico(D.email ? 'inbox' : 'plug')}${D.email ? t('ig.open_inbox') : t('ig.connect_mail')}</button></section>
    <div class="section-t">${t('ig.providers')}</div>
    <div class="grid g3">${join(D.adapters, (a) => {
      const c = conf(a.kind);
      const [ic, bg, fg] = SECTOR_STYLE[a.sector] || ['plug', 'var(--s2)', 'var(--tx2)'];
      const [tone, sIc] = c ? ST[c.status] || ['', 'plug'] : ['', 'plug'];
      return html`<article class="integ">
        <div class="i-top"><span class="i-logo" style="background:${raw(bg)};color:${raw(fg)}">${ico(ic)}</span>
          <div class="grow"><h3>${a.name}</h3>${c ? html`<div class="row gap1 mt1">${badge(t('ig.st_' + c.status), tone, sIc)}${c.sandbox ? badge(t('ig.sandbox'), 'outline') : ''}</div>` : html`<div class="f12 muted mt1">${t('ig.not_set')}</div>`}</div></div>
        <p>${desc(a)}</p>
        <div class="caps">${join(a.capabilities, (x) => badge(t('ig.cap_' + x), 'outline'))}</div>
        ${c && c.last_error ? html`<div class="kc-warn" style="border-radius:10px;border:0">${ico('alertCircle')}<span class="trunc">${c.last_error}</span></div>` : ''}
        ${c && c.last_sync_at ? html`<div class="f12 muted">${t('ig.last_sync', { when: fmtDateTime(c.last_sync_at) })}</div>` : ''}
        <div class="i-foot">
          <button class="btn sm ${c ? '' : 'primary'}" data-act="ig-config" data-k="${a.kind}">${ico(c ? 'settings' : 'plus')}${c ? t('ig.configure') : t('ig.setup')}</button>
          ${c ? html`<button class="btn sm" data-act="ig-test" data-id="${c.id}">${ico('zap')}${t('ig.test')}</button>` : ''}
          ${c && a.capabilities.some((x) => x === 'documents' || x === 'portfolio') ? html`<button class="btn sm" data-act="ig-sync" data-id="${c.id}">${ico('refresh')}${t('ig.sync')}</button>` : ''}
          ${c && a.capabilities.includes('tariff') ? html`<button class="btn sm" data-act="ig-quote" data-id="${c.id}">${ico('euro')}${t('ig.quote')}</button>` : ''}
          ${c ? html`<button class="btn sm ghost" data-act="ig-runs" data-id="${c.id}" data-k="${a.kind}">${ico('history')}${t('ig.log')}</button>` : ''}
        </div>
        <p class="f12 muted" style="margin-top:auto">${ico('info', 'sm')} ${a.commercial}</p>
      </article>`;
    })}</div>
    <div class="card pad mt4"><div class="row gap3 wrap"><span class="i-logo" style="width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:var(--s2)">${ico('shieldCheck')}</span>
      <div class="grow f13 sec">${t('ig.security')}</div></div></div>`);
}

on('ig-config', (el) => {
  const a = D.adapters.find((x) => x.kind === el.dataset.k);
  const c = D.configured.find((x) => x.kind === a.kind);
  const cfg = (c && c.config) || {};
  const d = drawer({
    title: a.name, sub: desc(a),
    body: html`<form id="ig-form" data-submit="ig-save"><input type="hidden" name="kind" value="${a.kind}">
      ${toggleRow('sandbox', c ? c.sandbox : true, t('ig.sandbox_t'), t('ig.sandbox_s'))}
      <div class="section-t">${t('ig.connection')}</div>
      <div class="form-grid">
        ${field(t('f.name'), input('name', (c && c.name) || a.name), { cls: 'span2' })}
        ${join(a.requires, (k) => field(lbl(k), input('cfg_' + k, cfg[k] || '', { dir: 'ltr' }), { cls: 'span2' }))}
      </div>
      <div class="section-t">${t('ig.secrets')}</div>
      <p class="f12 muted mb3">${ico('lock', 'sm')} ${c && c.has_credentials ? t('ig.secrets_saved') : t('ig.secrets_t')}</p>
      <div class="form-grid">${join(a.secretFields, (k) => field(lbl(k), input('sec_' + k, '', { type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: c && c.has_credentials ? '••••••••' : '' }), { cls: 'span2' }))}</div>
      ${c ? html`<div class="section-t">${t('ig.webhook')}</div>
        <div class="field"><label>${t('ig.webhook_url')}</label><div class="row gap2"><div class="code grow">${D.webhookBase + c.id}</div><button type="button" class="btn sm" data-act="ig-copy" data-v="${D.webhookBase + c.id}">${ico('copy')}</button></div>
          <span class="hint">${t('ig.webhook_hint')}</span></div>
        <div id="ig-secret" class="mt3"></div>
        <button type="button" class="btn sm mt2" data-act="ig-rotate" data-id="${c.id}">${ico('key')}${t('ig.rotate')}</button>` : ''}
      <p class="f12 muted mt4">${ico('info', 'sm')} ${a.commercial}</p></form>`,
    foot: html`${c ? html`<button class="btn danger-soft" style="margin-inline-end:auto" data-act="ig-delete" data-id="${c.id}">${ico('trash')}${t('ig.remove')}</button>` : ''}
      <button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="ig-form">${t('a.save')}</button>`
  });
  return d;
});
on('ig-save', async (form) => {
  const d = formData(form);
  const body = { kind: d.kind, name: d.name, sandbox: d.sandbox, config: {}, secrets: {} };
  Object.entries(d).forEach(([k, v]) => { if (k.startsWith('cfg_')) body.config[k.slice(4)] = v; if (k.startsWith('sec_') && v) body.secrets[k.slice(4)] = v; });
  try {
    const r = await post('/integrations', body);
    if (r.webhook_secret) {
      closeAll();
      modal({ title: t('ig.saved'), body: html`<p class="sec mb3">${t('ig.secret_once')}</p><div class="code">${r.webhook_secret}</div>`, foot: html`<button class="btn primary" data-act="ig-copy" data-v="${r.webhook_secret}">${ico('copy')}${t('a.copy')}</button><button class="btn" data-modal-close>${t('a.close')}</button>` });
    } else { closeAll(); toast(t('a.saved'), 'ok'); }
    paint();
  } catch (e) { toastErr(e); }
});
on('ig-copy', (el) => copy(el.dataset.v));
on('ig-rotate', async (el) => {
  if (!(await confirmDialog({ title: t('ig.rotate'), text: t('ig.rotate_t'), ok: t('ig.rotate') }))) return;
  try { const r = await post('/integrations/' + el.dataset.id + '/rotate'); mount($('#ig-secret'), html`<div class="extract-status warn">${ico('key')}<span>${t('ig.secret_once')}</span></div><div class="row gap2"><div class="code grow">${r.webhook_secret}</div><button type="button" class="btn sm" data-act="ig-copy" data-v="${r.webhook_secret}">${ico('copy')}</button></div>`); }
  catch (e) { toastErr(e); }
});
on('ig-delete', async (el) => {
  if (!(await confirmDialog({ title: t('ig.remove'), text: t('ig.remove_t'), ok: t('ig.remove'), danger: true }))) return;
  try { await del('/integrations/' + el.dataset.id); closeAll(); toast(t('a.saved'), 'ok'); paint(); } catch (e) { toastErr(e); }
});
on('ig-test', async (el) => {
  el.disabled = true;
  try { const r = await post('/integrations/' + el.dataset.id + '/test'); toast(r.ok ? t('ig.test_ok') + (r.message === 'sandbox' ? ' (' + t('ig.sandbox') + ')' : '') : t('ig.test_fail', { msg: r.message || '' }), r.ok ? 'ok' : 'err'); paint(); }
  catch (e) { el.disabled = false; toastErr(e); }
});
on('ig-sync', async (el) => {
  el.disabled = true;
  try { await post('/integrations/' + el.dataset.id + '/sync'); toast(t('ig.queued'), 'ok'); setTimeout(paint, 4000); }
  catch (e) { el.disabled = false; toastErr(e); }
});
on('ig-runs', (el) => {
  const d = drawer({ title: t('ig.log'), sub: D.adapters.find((a) => a.kind === el.dataset.k).name, wide: true, body: skeleton(6) });
  load(d.body, async () => {
    const r = await get('/integrations/' + el.dataset.id + '/runs');
    const tone = { ok: 'success', failed: 'danger', retry: 'warning', running: 'info', queued: '' };
    return html`<h4 class="mb2">${t('ig.runs')}</h4>${r.runs.length ? html`<div class="card"><table class="table f13"><thead><tr><th>${t('ig.when')}</th><th>${t('cp.c_status')}</th><th>${t('ig.items')}</th><th>${t('ig.error')}</th></tr></thead><tbody>
      ${join(r.runs, (x) => html`<tr><td>${fmtDateTime(x.created_at)}<div class="f12 muted">${t('ig.trigger_' + x.trigger) !== 'ig.trigger_' + x.trigger ? t('ig.trigger_' + x.trigger) : x.trigger}${x.attempt ? ' · #' + x.attempt : ''}</div></td>
        <td>${badge(t('ig.r_' + x.status), tone[x.status])}</td><td class="tnum">${x.items_in} → ${x.items_created}</td><td class="f12" style="max-width:260px;word-break:break-word">${x.error_text || '—'}</td></tr>`)}</tbody></table></div>` : html`<p class="f13 muted">${t('ig.no_runs')}</p>`}
      <h4 class="mb2 mt5">${t('ig.webhooks')}</h4>${r.webhooks.length ? html`<div class="card"><table class="table f13"><thead><tr><th>${t('ig.when')}</th><th>${t('ig.signature')}</th><th>${t('ig.processed')}</th><th>${t('ig.error')}</th></tr></thead><tbody>
      ${join(r.webhooks, (w) => html`<tr><td>${fmtDateTime(w.created_at)}</td><td>${w.signature_ok ? badge(t('ig.valid'), 'success') : badge(t('ig.invalid'), 'danger')}</td><td>${w.processed_at ? fmtDateTime(w.processed_at) : '—'}</td><td class="f12">${w.error || '—'}</td></tr>`)}</tbody></table></div>` : html`<p class="f13 muted">${t('ig.no_hooks')}</p>`}
      <p class="f12 muted mt3">${t('ig.retry_hint')}</p>`;
  });
});
on('ig-quote', (el) => {
  modal({
    title: t('ig.quote'), size: 'wide',
    body: html`<form id="ig-q" data-submit="ig-quote-do" class="form-grid three"><input type="hidden" name="id" value="${el.dataset.id}">
      ${field(t('f.postal_code'), input('postal_code', '', { dir: 'ltr', required: true, placeholder: '10115' }))}
      ${field(t('ig.consumption'), input('consumption_kwh', 2500, { type: 'number', min: 100 }))}
      ${field(t('f.service'), select('service_type', [['electricity', t('svc.electricity')], ['gas', t('svc.gas')]], 'electricity'))}</form><div id="ig-offers" class="mt4"></div>`,
    foot: html`<button class="btn" data-modal-close>${t('a.close')}</button><button class="btn primary" type="submit" form="ig-q">${ico('search')}${t('ig.compare')}</button>`
  });
});
on('ig-quote-do', async (form) => {
  const d = formData(form);
  const box = $('#ig-offers');
  mount(box, skeleton(3));
  try {
    const r = await post('/integrations/' + d.id + '/quote', d);
    mount(box, r.offers.length ? html`${r.sandbox ? html`<div class="extract-status warn">${ico('box')}<span>${t('ig.sandbox_offers')}</span></div>` : ''}
      <div class="card"><table class="table"><thead><tr><th>${t('f.provider')}</th><th>${t('f.tariff')}</th><th class="w0">${t('ig.base')}</th><th class="w0">ct/kWh</th><th class="w0">${t('ig.year')}</th></tr></thead><tbody>
      ${join(r.offers, (o, i) => html`<tr><td><b>${o.provider_name}</b>${i === 0 ? html` ${badge(t('ig.cheapest'), 'success')}` : ''}</td><td>${o.tariff_name || '—'}</td><td class="w0 tnum">${fmtNum(o.base_eur_month, 2)} €</td><td class="w0 tnum">${fmtNum(o.ct_per_kwh, 2)}</td><td class="w0 tnum"><b>${fmtNum(o.est_eur_year)} €</b></td></tr>`)}</tbody></table></div>`
      : empty({ icon: 'search', title: t('ig.no_offers'), compact: true }));
  } catch (e) { mount(box, errorBox(e)); }
});
