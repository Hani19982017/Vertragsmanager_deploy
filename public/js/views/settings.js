/* Einstellungen — grouped (spec 5.11): Konto, Firma, Dienstleistungen, Anbieter, Vorlagen, Absender, Erinnerungen, Sicherheit, Datenschutz, Import. */
import { html, raw, join, mount, on, $, $$, formData, debounce } from '../core/dom.js';
import { t, getLang, setLang } from '../core/i18n.js';
import { S, can, canFull, isOwner, team, providers as loadProviders, invalidate } from '../core/state.js';
import { api, get, post, patch, del } from '../core/api.js';
import { navigate } from '../core/router.js';
import { ico, btn, load, empty, modal, field, input, select, textarea, toggleRow, toast, toastErr, badge, closeAll, confirmDialog, skeleton, errorBox, SERVICES, SECTOR_OF, sectorBadge, avatar, errMsg } from '../core/ui.js';
import { fmtDate, fmtDateTime } from '../core/format.js';
import { fullName } from './contact.js';

const content = () => can('settings.tenant') || can('team.manage');
const SECTIONS = [
  ['konto', 'user', () => true], ['firma', 'building', () => can('settings.tenant')], ['dienstleistungen', 'layers', () => can('settings.tenant')],
  ['anbieter', 'list', () => true], ['vorlagen', 'note', content], ['absender', 'send', content],
  ['erinnerungen', 'bell', () => can('settings.tenant')], ['sicherheit', 'shield', () => can('settings.tenant')],
  ['datenschutz', 'shieldCheck', () => can('settings.tenant')], ['import', 'database', () => can('customers.create') && can('contracts.create')]
];
let sec = 'konto', T = null;

export async function render(root, ctx) {
  const vis = SECTIONS.filter((s) => s[2]());
  sec = vis.some((s) => s[0] === ctx.params.section) ? ctx.params.section : 'konto';
  mount(root, html`<div class="page-head"><div><h1>${t('nav.settings')}</h1><div class="sub">${t('st.sub')}</div></div></div>
    <div class="split"><nav class="side-tabs">${join(vis, ([k, i]) => html`<button class="${sec === k ? 'on' : ''}" data-act="nav-to" data-to="/einstellungen/${k}">${ico(i)}${t('st.s_' + k)}</button>`)}</nav>
    <div id="st-body">${skeleton(5)}</div></div>`);
  try { T = await get('/settings'); } catch (e) { mount($('#st-body'), html`<div class="card">${errorBox(e, 'reload-view')}</div>`); return; }
  ({ konto, firma, dienstleistungen, anbieter, vorlagen, absender, erinnerungen, sicherheit, datenschutz, import: imp })[sec]($('#st-body'));
}
const card = (title, sub, body, foot) => html`<section class="card mb4" style="margin-bottom:var(--sp4)"><div class="panel-head"><div><h2>${title}</h2>${sub ? html`<div class="f13 sec" style="font-weight:400;margin-top:2px">${sub}</div>` : ''}</div></div>
  <div class="panel-body">${body}</div>${foot ? html`<div class="panel-foot" style="justify-content:flex-end">${foot}</div>` : ''}</section>`;
async function saveTenant(body, msg) {
  try { T.tenant = Object.assign(T.tenant, await patch('/settings', body)); toast(msg || t('a.saved'), 'ok'); return true; }
  catch (e) { if (e.code === 'own_ip_missing') toast(t('err.own_ip_missing', { ip: e.data.ip }), 'err'); else toastErr(e); return false; }
}

// ---------------------------------------------------------------------------
function konto(el) {
  const me = S.me;
  mount(el, html`
    ${card(t('st.profile'), t('st.profile_t'), html`<form id="st-prof" data-submit="st-prof" class="form-grid">
      ${field(t('f.name'), input('name', me.name, { required: true, dir: 'auto' }))}
      ${field(t('f.phone'), input('phone', me.phone || '', { type: 'tel', dir: 'ltr' }))}
      ${field(t('st.lang'), select('locale', [['de', 'Deutsch'], ['ar', 'العربية']], getLang()))}
      ${field(t('st.density'), select('density', [['comfortable', t('um.comfortable')], ['compact', t('um.compact')]], document.body.classList.contains('compact') ? 'compact' : 'comfortable'))}
      ${field(t('st.signature'), textarea('signature', me.signature || '', { rows: 4, dir: 'auto', placeholder: t('st.signature_ph') }), { cls: 'span2', hint: t('st.signature_hint') })}</form>`,
      html`<button class="btn primary" type="submit" form="st-prof">${t('a.save')}</button>`)}
    ${card(t('st.password'), t('st.password_t'), html`<form id="st-pw" data-submit="st-pw" class="form-grid">
      ${field(t('st.pw_current'), input('current', '', { type: 'password', required: true, autocomplete: 'current-password', dir: 'ltr' }), { cls: 'span2' })}
      ${field(t('au.new_password'), input('password', '', { type: 'password', required: true, autocomplete: 'new-password', dir: 'ltr', placeholder: t('au.min8') }))}
      ${field(t('au.repeat'), input('password2', '', { type: 'password', required: true, autocomplete: 'new-password', dir: 'ltr' }))}</form>`,
      html`<button class="btn primary" type="submit" form="st-pw">${t('st.pw_change')}</button>`)}
    ${card(t('st.2fa'), t('st.2fa_t'), html`<div class="row gap3 wrap"><span class="sector-ico" style="width:44px;height:44px;${me.totpEnabled ? 'background:var(--success-bg);color:var(--success)' : 'background:var(--s2);color:var(--tx3)'}">${ico(me.totpEnabled ? 'shieldCheck' : 'shield', 'lg')}</span>
      <div class="grow"><b>${me.totpEnabled ? t('st.2fa_on') : t('st.2fa_off')}</b><div class="f13 sec">${me.require2fa ? t('st.2fa_required') : t('st.2fa_optional')}</div></div>
      ${me.totpEnabled ? (me.require2fa ? '' : btn(t('st.2fa_disable'), { act: 'st-2fa-off', cls: 'sm danger-soft' })) : btn(t('st.2fa_enable'), { act: 'st-2fa-on', cls: 'sm primary', icon: 'shieldCheck' })}</div>`)}
    ${card(t('st.sessions'), t('st.sessions_t'), html`<button class="btn" data-act="logout-all">${ico('shieldAlert')}${t('um.logout_all')}</button>`)}`);
}
on('st-prof', async (form) => {
  const d = formData(form);
  try {
    await patch('/auth/profile', d);
    Object.assign(S.me, { name: d.name, phone: d.phone, signature: d.signature, locale: d.locale, density: d.density });
    document.body.classList.toggle('compact', d.density === 'compact');
    try { localStorage.setItem('vm_density', d.density); } catch (_) { /* ignore */ }
    toast(t('a.saved'), 'ok');
    if (d.locale !== getLang()) { setLang(d.locale); if (S.restart) S.restart(); }
  } catch (e) { toastErr(e); }
});
on('st-pw', async (form) => {
  const d = formData(form);
  if (d.password.length < 8) return toast(t('err.weak_password'), 'err');
  if (d.password !== d.password2) return toast(t('au.mismatch'), 'err');
  try { await post('/auth/password', d); form.reset(); toast(t('st.pw_done'), 'ok'); } catch (e) { toastErr(e); }
});
on('st-2fa-on', async () => {
  try {
    const r = await post('/auth/totp/setup');
    modal({
      title: t('st.2fa_enable'),
      body: html`<ol class="f13 sec" style="padding-inline-start:18px;display:flex;flex-direction:column;gap:6px;margin-bottom:16px"><li>${t('au.f2_s1')}</li><li>${t('au.f2_s2')}</li><li>${t('au.f2_s3')}</li></ol>
        ${r.qr ? html`<div class="qr"><img src="${r.qr}" width="200" height="200" alt="QR"></div>` : ''}
        <p class="f12 muted center mt2">${t('au.f2_manual')} <code class="code" style="display:inline-block;padding:2px 6px">${r.secret}</code></p>
        <form id="st-2f" data-submit="st-2fa-do" class="mt3"><input class="input code-input" name="code" inputmode="numeric" maxlength="8" required dir="ltr" placeholder="••••••" autocomplete="one-time-code"></form>`,
      foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="st-2f">${t('au.f2_enable')}</button>`
    });
  } catch (e) { toastErr(e); }
});
on('st-2fa-do', async (form) => {
  try { await post('/auth/totp/enable', formData(form)); S.me.totpEnabled = true; closeAll(); toast(t('au.f2_done'), 'ok'); konto($('#st-body')); } catch (e) { toastErr(e); }
});
on('st-2fa-off', async () => {
  const { promptDialog } = await import('../core/ui.js');
  const code = await promptDialog({ title: t('st.2fa_disable'), text: t('st.2fa_disable_t'), label: t('au.2fa_title'), required: true, dir: 'ltr' });
  if (!code) return;
  try { await post('/auth/totp/disable', { code }); S.me.totpEnabled = false; toast(t('a.saved'), 'ok'); konto($('#st-body')); } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
function firma(el) {
  const x = T.tenant;
  mount(el, card(t('st.s_firma'), t('st.firma_t'), html`<form id="st-firm" data-submit="st-firm" class="form-grid">
    ${field(t('au.company') + ' *', input('company_name', x.company_name, { required: true, dir: 'auto' }), { cls: 'span2' })}
    ${field(t('f.street'), input('street', x.street || '', { dir: 'auto' }), { cls: 'span2' })}
    ${field(t('f.postal_code'), input('postal_code', x.postal_code || '', { dir: 'ltr' }))}
    ${field(t('f.city'), input('city', x.city || '', { dir: 'auto' }))}
    ${field(t('f.phone'), input('phone', x.phone || '', { type: 'tel', dir: 'ltr' }))}
    ${field(t('f.email'), input('contact_email', x.contact_email || '', { type: 'email', dir: 'ltr' }))}
    ${field(t('st.website'), input('website', x.website || '', { dir: 'ltr', placeholder: 'https://' }), { cls: 'span2' })}
    ${field(t('st.letterhead'), textarea('letterhead', x.letterhead || '', { rows: 5, placeholder: t('st.letterhead_ph') }), { cls: 'span2', hint: t('st.letterhead_hint') })}</form>`,
    html`<button class="btn primary" type="submit" form="st-firm">${t('a.save')}</button>`));
}
on('st-firm', async (form) => { if (await saveTenant(formData(form))) { S.me.company = T.tenant.company_name; } });

function dienstleistungen(el) {
  const have = new Set(T.tenant.services || []);
  const groups = ['energy', 'telecom', 'insurance', 'other'];
  mount(el, card(t('st.s_dienstleistungen'), t('st.services_t'), html`<form id="st-svc" data-submit="st-svc"><div class="grid g2">
    ${join(groups, (g) => html`<div class="card pad"><div class="mb3">${sectorBadge(g)}</div><div class="col gap2">
      ${join(SERVICES.filter((s) => (SECTOR_OF[s] || 'other') === g), (s) => html`<label class="check"><input type="checkbox" name="svc_${s}" ${have.has(s) ? raw('checked') : ''}><span>${t('svc.' + s)}</span></label>`)}</div></div>`)}</div></form>`,
    html`<button class="btn primary" type="submit" form="st-svc">${t('a.save')}</button>`));
}
on('st-svc', async (form) => {
  const d = formData(form);
  const services = Object.keys(d).filter((k) => k.startsWith('svc_') && d[k]).map((k) => k.slice(4));
  if (!services.length) return toast(t('err.services_required'), 'err');
  if (await saveTenant({ services })) S.me.services = services;
});

// ---------------------------------------------------------------------------
async function anbieter(el) {
  mount(el, card(t('st.s_anbieter'), t('st.providers_t'), html`<div class="row gap2 mb3"><div class="input-icon grow" style="max-width:360px">${ico('search')}<input class="input" placeholder="${t('st.prov_search')}" data-input="st-prov-q" dir="auto"></div>
      ${content() ? btn(t('st.prov_add'), { icon: 'plus', act: 'st-prov-edit', cls: 'primary sm' }) : ''}</div><div id="st-prov"></div>`));
  provList();
}
let provQ = '';
async function provList() {
  load($('#st-prov'), async () => {
    const list = (await loadProviders(true)).filter((p) => !provQ || p.name.toLowerCase().includes(provQ.toLowerCase()));
    if (!list.length) return empty({ icon: 'building', title: t('st.prov_none'), compact: true });
    return html`<div class="table-wrap" style="max-height:62vh"><table class="table f13"><thead><tr><th>${t('f.provider')}</th><th>${t('f.sector')}</th><th>${t('f.notice')}</th><th>${t('st.domains')}</th><th class="w0">${t('nav.customers')}</th><th class="w0"></th></tr></thead>
      <tbody>${join(list, (p) => html`<tr><td><b>${p.name}</b>${p.global ? html` <span class="badge outline">${t('st.global')}</span>` : html` <span class="badge accent">${t('st.own')}</span>`}</td>
        <td>${p.sector ? sectorBadge(p.sector) : '—'}${p.service_type ? html` <span class="f12 muted">${t('svc.' + p.service_type)}</span>` : ''}</td>
        <td class="tnum">${p.default_notice_days === null ? '—' : t('cr.days', { n: p.default_notice_days })}</td>
        <td class="f12 muted ltr trunc" style="max-width:220px">${(p.domains || []).join(', ') || '—'}</td><td class="w0 tnum">${p.contracts}</td>
        <td class="w0">${!p.global && content() ? html`<button class="btn ghost xs icon" data-act="st-prov-edit" data-id="${p.id}" aria-label="${t('a.edit')}">${ico('edit')}</button><button class="btn ghost xs icon" data-act="st-prov-del" data-id="${p.id}" aria-label="${t('a.delete')}">${ico('trash')}</button>` : ''}</td></tr>`)}</tbody></table></div>
      <p class="f12 muted mt3">${t('st.prov_hint')}</p>`;
  }, { rows: 6 });
}
on('st-prov-q', debounce((el) => { provQ = el.value.trim(); provList(); }, 200));
on('st-prov-edit', async (el) => {
  const p = el.dataset.id ? (await loadProviders()).find((x) => x.id === el.dataset.id) : {};
  modal({
    title: p.id ? t('st.prov_edit') : t('st.prov_add'),
    body: html`<form id="st-pf" data-submit="st-prov-save" class="form-grid"><input type="hidden" name="id" value="${p.id || ''}">
      ${field(t('f.name') + ' *', input('name', p.name || '', { required: true }), { cls: 'span2' })}
      ${field(t('f.service'), select('service_type', [['', '—'], ...SERVICES.map((s) => [s, t('svc.' + s)])], p.service_type || ''))}
      ${field(t('f.notice'), input('default_notice_days', p.default_notice_days === null || p.default_notice_days === undefined ? '' : p.default_notice_days, { type: 'number', min: 0, max: 365 }), { hint: t('st.notice_hint') })}
      ${field(t('st.domains'), input('domains', (p.domains || []).join(', '), { dir: 'ltr', placeholder: 'anbieter.de' }), { cls: 'span2', hint: t('st.domains_hint') })}
      ${field(t('f.email'), input('contact_email', p.contact_email || '', { type: 'email', dir: 'ltr' }))}
      ${field('BiPRO-ID', input('bipro_id', p.bipro_id || '', { dir: 'ltr' }))}</form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="st-pf">${t('a.save')}</button>`
  });
});
on('st-prov-save', async (form) => {
  const d = formData(form);
  try { if (d.id) await patch('/settings/providers/' + d.id, d); else await post('/settings/providers', d); closeAll(); toast(t('a.saved'), 'ok'); invalidate('providers'); provList(); }
  catch (e) { toastErr(e); }
});
on('st-prov-del', async (el) => {
  if (!(await confirmDialog({ title: t('a.delete'), text: t('st.prov_del_t'), ok: t('a.delete'), danger: true }))) return;
  try { await del('/settings/providers/' + el.dataset.id); invalidate('providers'); provList(); } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
let TP = null;
async function vorlagen(el) {
  mount(el, card(t('st.s_vorlagen'), t('st.templates_t'), html`<div class="row mb3">${btn(t('st.tpl_new'), { icon: 'plus', act: 'st-tpl-edit', cls: 'primary sm' })}</div><div id="st-tpl"></div>`));
  tplList();
}
async function tplList() {
  load($('#st-tpl'), async () => {
    TP = await get('/settings/templates');
    if (!TP.templates.length) return empty({ icon: 'note', tone: 'accent', title: t('st.tpl_none'), text: t('st.tpl_none_t'), compact: true, action: { label: t('st.tpl_new'), act: 'st-tpl-edit', icon: 'plus' } });
    return html`<div class="list card">${join(TP.templates, (x) => html`<div class="li click" data-act="st-tpl-edit" data-id="${x.id}">
      <span class="sector-ico other">${ico(x.channel === 'whatsapp' ? 'wa' : x.channel === 'email' ? 'mail' : 'file')}</span>
      <span class="main-t"><b>${x.name}</b><small>${t('tp.ch_' + x.channel)} · ${x.language === 'ar' ? 'العربية' : 'Deutsch'} · ${TP.kinds.includes(x.kind) ? t('as.k_' + x.kind) : t('st.tpl_custom')}</small></span>
      ${x.is_active === false ? badge(t('st.inactive')) : badge(t('st.active'), 'success')}</div>`)}</div>`;
  }, { rows: 4 });
}
on('st-tpl-edit', (el) => {
  const x = el.dataset.id ? TP.templates.find((y) => y.id === el.dataset.id) : { channel: 'letter', language: 'de', kind: 'custom', is_active: true };
  modal({
    title: x.id ? t('st.tpl_edit') : t('st.tpl_new'), size: 'xwide',
    body: html`<div class="grid" style="grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);align-items:start">
      <form id="st-tf" data-submit="st-tpl-save" class="form-grid"><input type="hidden" name="id" value="${x.id || ''}">
        ${field(t('f.name') + ' *', input('name', x.name || '', { required: true, dir: 'auto' }), { cls: 'span2' })}
        ${field(t('st.tpl_kind'), select('kind', [['custom', t('st.tpl_custom')], ...TP.kinds.map((k) => [k, t('as.k_' + k)])], x.kind))}
        ${field(t('cp.c_channel'), select('channel', [['letter', t('tp.ch_letter')], ['email', t('tp.ch_email')], ['whatsapp', t('tp.ch_whatsapp')]], x.channel))}
        ${field(t('st.lang'), select('language', [['de', 'Deutsch'], ['ar', 'العربية']], x.language))}
        ${x.id ? toggleRow('is_active', x.is_active !== false, t('st.active'), '') : ''}
        ${field(t('ib.subject'), input('subject', x.subject || '', { dir: 'auto', input: 'st-tpl-prev' }), { cls: 'span2' })}
        ${field(t('ib.message') + ' *', textarea('body', x.body || '', { rows: 14, dir: 'auto', input: 'st-tpl-prev' }), { cls: 'span2' })}
        <div class="span2"><div class="f12 muted mb2">${t('st.vars')}</div><div class="row gap1 wrap">${join(TP.variables, (v) => html`<button type="button" class="badge outline" style="cursor:pointer" data-act="st-var" data-v="${v}">{{${v}}}</button>`)}</div></div>
      </form>
      <aside class="card" style="position:sticky;top:0"><div class="panel-head"><h3>${ico('eye')}${t('cp.preview')}</h3><span class="hint" id="st-tpl-for"></span></div><div class="panel-body"><div class="letter" id="st-tpl-out" style="min-height:240px;padding:18px;font-size:13.5px"></div></div></aside></div>`,
    foot: html`${x.id ? html`<button class="btn danger-soft" style="margin-inline-end:auto" data-act="st-tpl-del" data-id="${x.id}">${ico('trash')}${t('a.delete')}</button>` : ''}<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="st-tf">${t('a.save')}</button>`
  });
  tplPrev();
});
const tplPrev = debounce(async () => {
  const f = $('#st-tf'); if (!f) return;
  const d = formData(f);
  try {
    const r = await post('/settings/templates/preview', { subject: d.subject, body: d.body });
    const out = $('#st-tpl-out'); if (!out) return;
    out.textContent = (r.subject ? r.subject + '\n\n' : '') + r.body;
    $('#st-tpl-for').textContent = r.customer ? t('cp.preview_for', { name: r.customer.name }) : t('st.no_customer');
  } catch (_) { /* preview is best effort */ }
}, 300);
on('st-tpl-prev', () => tplPrev());
on('st-var', (el) => {
  const ta = $('#st-tf [name=body]'); const v = '{{' + el.dataset.v + '}}'; const p = ta.selectionStart || ta.value.length;
  ta.value = ta.value.slice(0, p) + v + ta.value.slice(ta.selectionEnd || p); ta.focus(); ta.setSelectionRange(p + v.length, p + v.length); tplPrev();
});
on('st-tpl-save', async (form) => {
  const d = formData(form);
  try { if (d.id) await patch('/settings/templates/' + d.id, d); else await post('/settings/templates', d); closeAll(); toast(t('a.saved'), 'ok'); tplList(); } catch (e) { toastErr(e); }
});
on('st-tpl-del', async (el) => {
  if (!(await confirmDialog({ title: t('a.delete'), text: t('st.tpl_del_t'), ok: t('a.delete'), danger: true }))) return;
  try { await del('/settings/templates/' + el.dataset.id); closeAll(); tplList(); } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
async function absender(el) {
  const members = await team().catch(() => []);
  mount(el, card(t('st.s_absender'), t('st.senders_t'), html`
    ${T.senders.length ? html`<div class="list card mb4">${join(T.senders, (s) => html`<div class="li"><span class="sector-ico" style="background:var(--accent-bg);color:var(--accent)">${ico('send')}</span>
      <span class="main-t"><b class="ltr">${s.email}</b><small>${[s.label, s.user_name ? t('st.for_user', { name: s.user_name }) : t('st.for_all'), s.signature ? t('st.has_sig') : ''].filter(Boolean).join(' · ')}</small></span>
      ${s.is_default ? badge(t('st.default'), 'accent') : html`<button class="btn xs" data-act="st-snd-def" data-id="${s.id}">${t('st.make_default')}</button>`}
      <button class="btn ghost xs icon" data-act="st-snd-edit" data-id="${s.id}" aria-label="${t('a.edit')}">${ico('edit')}</button><button class="btn ghost xs icon" data-act="st-snd-del" data-id="${s.id}" aria-label="${t('a.delete')}">${ico('trash')}</button></div>`)}</div>`
      : html`<p class="f13 muted mb3">${t('st.senders_none')}</p>`}
    ${btn(t('st.sender_add'), { icon: 'plus', act: 'st-snd-edit', cls: 'sm primary' })}
    <p class="f12 muted mt3">${ico('info', 'sm')} ${t('st.senders_hint')}</p>`));
  absender.members = members;
}
on('st-snd-edit', (el) => {
  const s = el.dataset.id ? T.senders.find((x) => x.id === el.dataset.id) : {};
  const members = (absender.members || []).filter((u) => u.status === 'active');
  modal({
    title: s.id ? t('st.sender_edit') : t('st.sender_add'),
    body: html`<form id="st-sf" data-submit="st-snd-save" class="form-grid"><input type="hidden" name="id" value="${s.id || ''}">
      ${field(t('f.email') + ' *', input('email', s.email || '', { type: 'email', required: true, dir: 'ltr', readonly: !!s.id }), { cls: 'span2' })}
      ${field(t('st.label'), input('label', s.label || '', { placeholder: t('st.label_ph') }))}
      ${field(t('st.sender_user'), select('user_id', [['', t('st.for_all')], ...members.map((u) => [u.id, u.name])], s.user_id || ''))}
      ${field(t('st.signature'), textarea('signature', s.signature || '', { rows: 5, dir: 'auto' }), { cls: 'span2' })}</form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="st-sf">${t('a.save')}</button>`
  });
});
on('st-snd-save', async (form) => {
  const d = formData(form);
  try { if (d.id) await patch('/settings/senders/' + d.id, d); else await post('/settings/senders', d); closeAll(); toast(t('a.saved'), 'ok'); T = await get('/settings'); absender($('#st-body')); }
  catch (e) { toastErr(e); }
});
on('st-snd-def', async (el) => { try { await post('/settings/senders/' + el.dataset.id + '/default'); T = await get('/settings'); absender($('#st-body')); } catch (e) { toastErr(e); } });
on('st-snd-del', async (el) => {
  if (!(await confirmDialog({ title: t('a.delete'), text: t('st.sender_del_t'), ok: t('a.delete'), danger: true }))) return;
  try { await del('/settings/senders/' + el.dataset.id); T = await get('/settings'); absender($('#st-body')); } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
function erinnerungen(el) {
  const x = T.tenant;
  const esc = (x.escalation_days || [90, 45, 14]).concat([null, null, null]).slice(0, 3);
  mount(el, card(t('st.s_erinnerungen'), t('st.reminders_t'), html`<form id="st-rem" data-submit="st-rem">
    <div class="form-grid">
      ${field(t('st.lead'), input('default_lead_days', x.default_lead_days, { type: 'number', min: 7, max: 365 }), { hint: t('st.lead_hint') })}
      <div></div>
      ${field(t('st.esc'), html`<div class="row gap2">${join(esc, (v, i) => input('esc_' + i, v === null ? '' : v, { type: 'number', min: 0, max: 365 }))}</div>`, { cls: 'span2', hint: t('st.esc_hint') })}
    </div>
    <div class="section-t">${t('st.digest')}</div>
    ${toggleRow('digest_enabled', x.digest_enabled, t('st.digest_t'), S.me.features.mail ? t('st.digest_s') : t('st.digest_nomail'))}
    ${field(t('st.digest_hour'), select('digest_hour', Array.from({ length: 24 }, (_, h) => [h, String(h).padStart(2, '0') + ':00']), x.digest_hour), { hint: t('st.digest_hour_hint') })}
    <p class="f12 muted mt3">${ico('info', 'sm')} ${t('st.job_hint')}</p></form>`,
    html`<button class="btn primary" type="submit" form="st-rem">${t('a.save')}</button>`));
}
on('st-rem', async (form) => {
  const d = formData(form);
  const steps = [d.esc_0, d.esc_1, d.esc_2].filter((v) => v !== '').map(Number);
  await saveTenant({ default_lead_days: d.default_lead_days, escalation_days: steps, digest_enabled: d.digest_enabled, digest_hour: d.digest_hour });
  S.me.defaultLeadDays = +d.default_lead_days;
});

function sicherheit(el) {
  const x = T.tenant;
  mount(el, card(t('st.s_sicherheit'), t('st.security_t'), html`<form id="st-sec" data-submit="st-sec">
    ${toggleRow('require_2fa', x.require_2fa, t('st.req2fa'), t('st.req2fa_s'))}
    ${toggleRow('restrict_agents', x.restrict_agents, t('st.restrict'), t('st.restrict_s'))}
    <div class="form-grid mt4">
      ${field(t('st.session'), select('session_hours', [[8, t('st.h', { n: 8 })], [24, t('st.h', { n: 24 })], [72, t('st.d', { n: 3 })], [168, t('st.d', { n: 7 })], [336, t('st.d', { n: 14 })], [720, t('st.d', { n: 30 })]], x.session_hours), { hint: t('st.session_hint') })}
      ${field(t('st.flag'), input('flag_threshold', x.flag_threshold, { type: 'number', min: 10, max: 1000 }), { hint: t('st.flag_hint') })}
      ${field(t('st.ips'), textarea('ip_allowlist', (x.ip_allowlist || []).join('\n'), { rows: 4, dir: 'ltr', placeholder: '203.0.113.10\n198.51.100.*' }), { cls: 'span2', hint: t('st.ips_hint') })}
    </div></form>`,
    html`<button class="btn primary" type="submit" form="st-sec">${t('a.save')}</button>`));
}
on('st-sec', async (form) => {
  const d = formData(form);
  const ips = d.ip_allowlist.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  if (d.require_2fa && !T.tenant.require_2fa && !(await confirmDialog({ title: t('st.req2fa'), text: t('st.req2fa_confirm'), ok: t('a.confirm') }))) return;
  if (await saveTenant({ require_2fa: d.require_2fa, restrict_agents: d.restrict_agents, session_hours: d.session_hours, flag_threshold: d.flag_threshold, ip_allowlist: ips })) S.me.require2fa = d.require_2fa;
});

// ---------------------------------------------------------------------------
async function datenschutz(el) {
  const x = T.tenant;
  mount(el, html`
    ${card(t('st.avv'), t('st.avv_t'), html`<div class="row gap3 wrap"><span class="sector-ico" style="width:44px;height:44px;${x.avv_accepted_at ? 'background:var(--success-bg);color:var(--success)' : 'background:var(--warning-bg);color:#d98200'}">${ico(x.avv_accepted_at ? 'shieldCheck' : 'file', 'lg')}</span>
      <div class="grow"><b>${x.avv_accepted_at ? t('st.avv_ok', { date: fmtDateTime(x.avv_accepted_at) }) : t('st.avv_open')}</b><div class="f13 sec">${t('st.avv_art28')}</div></div>
      <button class="btn sm" data-act="st-avv">${ico('eye')}${t('st.avv_show')}</button></div>`)}
    ${card(t('st.retention'), t('st.retention_t'), html`<form id="st-ret" data-submit="st-ret" class="form-grid">
      ${field(t('st.ret_inbox'), select('inbox_retention_months', [6, 12, 24, 36, 60, 120].map((m) => [m, t('st.months', { n: m })]), x.inbox_retention_months))}
      ${field(t('st.ret_log'), select('log_retention_months', [6, 12, 24, 36, 60, 120].map((m) => [m, t('st.months', { n: m })]), x.log_retention_months))}
      <p class="span2 f12 muted">${t('st.ret_hint')}</p></form>`, html`<button class="btn primary" type="submit" form="st-ret">${t('a.save')}</button>`)}
    ${card(t('st.gdpr'), t('st.gdpr_t'), html`<div class="cust-pick"><div class="input-icon">${ico('search')}<input class="input" placeholder="${t('ar.search_cust')}" data-input="st-gdpr-q" dir="auto"></div><div id="st-gdpr-res"></div></div>
      <p class="f12 muted mt3">${ico('info', 'sm')} ${t('st.gdpr_export')}</p><div class="section-t">${t('st.gdpr_log')}</div><div id="st-gdpr-log"></div>`)}`);
  load($('#st-gdpr-log'), async () => {
    const r = await get('/privacy/log');
    if (!r.length) return html`<p class="f13 muted">${t('st.gdpr_none')}</p>`;
    return html`<div class="list">${join(r, (x) => html`<div class="li"><span class="main-t"><b>${t('st.gdpr_entry', { date: fmtDateTime(x.created_at) })}</b><small>${x.user_name || '—'}${x.reason ? ' · ' + x.reason : ''} · ID <bdi class="ltr">${String(x.record_id).slice(0, 8)}</bdi></small></span></div>`)}</div>`;
  }, { rows: 2 });
}
on('st-ret', async (form) => saveTenant(formData(form)));
on('st-avv', async () => {
  const L = await import('./legal.js');
  const x = T.tenant;
  const m = modal({
    title: t('st.avv'), size: 'wide', body: L.avv(x),
    foot: html`<button class="btn" data-act="st-avv-print">${ico('printer')}${t('as.print')}</button>${x.avv_accepted_at ? '' : html`<button class="btn primary" data-act="st-avv-accept">${ico('check')}${t('st.avv_accept')}</button>`}`
  });
  return m;
});
on('st-avv-print', async () => (await import('./legal.js')).printLegal(t('st.avv'), document.getElementById('avv-text')));
on('st-avv-accept', async () => {
  try { await post('/settings/avv/accept'); closeAll(); toast(t('st.avv_done'), 'ok'); T = await get('/settings'); datenschutz($('#st-body')); } catch (e) { toastErr(e); }
});
on('st-gdpr-q', debounce(async (el) => {
  const q = el.value.trim(); const box = $('#st-gdpr-res');
  if (q.length < 2) { mount(box, ''); return; }
  const r = await get('/search?q=' + encodeURIComponent(q)).catch(() => ({ customers: [] }));
  mount(box, r.customers.length ? html`<div class="cust-results" style="position:static;margin-top:6px">${join(r.customers, (u) => html`<button data-act="st-gdpr-del" data-id="${u.id}" data-name="${fullName(u)}">${avatar(fullName(u), 'sm', u.id)}<span class="grow"><b>${fullName(u)}</b><small class="muted"> ${[u.city, u.email].filter(Boolean).join(' · ')}</small></span><span class="badge danger">${ico('trash')}${t('a.delete')}</span></button>`)}</div>` : html`<p class="f13 muted mt2">${t('ar.no_match')}</p>`);
}, 220));
on('st-gdpr-del', async (el) => {
  const name = el.dataset.name;
  if (!(await confirmDialog({ title: t('cr.gdpr'), text: t('cr.gdpr_t'), typed: name, ok: t('cr.gdpr_do'), danger: true }))) return;
  const { promptDialog } = await import('../core/ui.js');
  const reason = await promptDialog({ title: t('st.gdpr_reason'), label: t('f.reason'), placeholder: t('st.gdpr_reason_ph') });
  try { await post('/privacy/delete-customer', { customer_id: el.dataset.id, confirm_name: name, reason: reason || '' }); toast(t('cr.gdpr_done'), 'ok'); datenschutz($('#st-body')); } catch (e) { toastErr(e); }
});

// ---------------------------------------------------------------------------
// Import from spreadsheets and competitor exports
// ---------------------------------------------------------------------------
let IM = null;
async function imp(el) {
  IM = null;
  const members = canFull('customers.edit') ? await team().catch(() => []) : [];
  mount(el, card(t('st.s_import'), t('st.import_t'), html`<label class="dropzone" id="im-drop" style="margin:0;min-height:180px">
      <span class="dz-ico">${ico('database')}</span><b>${t('st.im_drop')}</b><span>${t('st.im_drop_t')}</span>
      <input type="file" hidden accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-change="im-file"></label>
    <div id="im-step"></div>`));
  imp.members = members;
}
on('im-file', async (el) => {
  const f = el.files[0]; if (!f) return;
  const fd = new FormData(); fd.append('file', f, f.name);
  mount($('#im-step'), html`<div class="mt4">${skeleton(4)}</div>`);
  try {
    IM = await api('/import/parse', { method: 'POST', body: fd });
    IM.name = f.name;
    mapping();
  } catch (e) { mount($('#im-step'), html`<div class="extract-status err mt4">${ico('alertCircle')}<span>${errMsg(e)}</span></div>`); }
});
function mapping() {
  const cols = [['', '—'], ...IM.headers.map((h, i) => [String(i), h || t('st.im_col', { n: i + 1 })])];
  const members = (imp.members || []).filter((u) => u.status === 'active');
  mount($('#im-step'), html`<div class="extract-status ok mt4">${ico('checkCircle')}<span>${t('st.im_read', { name: IM.name, n: IM.total })}</span></div>
    <div class="section-t">${t('st.im_map')}</div>
    <form id="im-form" data-submit="im-run"><div class="form-grid three">${join(IM.fields, (f) => field(t('im.' + f), select('m_' + f, cols, IM.mapping[f] === undefined ? '' : String(IM.mapping[f]))))}</div>
    ${members.length ? html`<div class="form-grid mt4">${field(t('st.im_assign'), select('assign_to', members.map((u) => [u.id, u.name]), S.me.id))}</div>` : ''}
    <div class="section-t">${t('st.im_preview')}</div>
    <div class="table-wrap card"><table class="table f12"><thead><tr>${join(IM.headers, (h) => html`<th>${h}</th>`)}</tr></thead><tbody>${join(IM.rows.slice(0, 5), (r) => html`<tr>${join(IM.headers, (_, i) => html`<td>${r[i] || ''}</td>`)}</tr>`)}</tbody></table></div>
    <p class="f12 muted mt3">${ico('info', 'sm')} ${t('st.im_rules')}</p>
    <div class="row gap2 mt4"><button class="btn primary" type="submit" id="im-go">${ico('database')}${t('st.im_run', { n: IM.total })}</button></div></form>`);
}
on('im-run', async (form) => {
  const d = formData(form);
  const map = {};
  IM.fields.forEach((f) => { if (d['m_' + f] !== '') map[f] = d['m_' + f]; });
  if (map.end_date === undefined) return toast(t('st.im_need_end'), 'err');
  if (map.last_name === undefined && map.full_name === undefined) return toast(t('st.im_need_name'), 'err');
  const b = $('#im-go'); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
  try {
    const r = await post('/import/run', { rows: IM.rows, mapping: map, assign_to: d.assign_to });
    const reasons = r.skipped.reduce((m, s) => { m[s.reason] = (m[s.reason] || 0) + 1; return m; }, {});
    mount($('#im-step'), html`<div class="grid g3 mt4" style="gap:10px">
        ${join([['userPlus', t('st.im_new'), r.customers_created, 'success'], ['users', t('st.im_matched'), r.customers_matched, 'accent'], ['file', t('st.im_contracts'), r.contracts_created, 'success']],
          ([i, l, v, tone]) => html`<div class="kpi tone-${tone}" style="min-height:0;cursor:default"><span class="k-top"><span class="k-ico">${ico(i)}</span>${l}</span><span class="k-val">${v}</span></div>`)}</div>
      ${r.skipped.length ? html`<div class="card pad mt4"><b>${t('st.im_skipped', { n: r.skipped.length })}</b>
        <ul class="f13 sec mt2" style="padding-inline-start:18px">${join(Object.entries(reasons), ([k, n]) => html`<li>${t('err.' + k)}: ${n}</li>`)}</ul>
        <details class="mt2"><summary class="f12 muted" style="cursor:pointer">${t('st.im_rows')}</summary><p class="f12 muted mt1 ltr">${r.skipped.slice(0, 200).map((s) => s.row).join(', ')}</p></details></div>` : ''}
      <div class="row gap2 mt4"><button class="btn primary" data-act="nav-to" data-to="/kunden">${ico('users')}${t('st.im_to_list')}</button><button class="btn" data-act="nav-to" data-to="/einstellungen/import">${t('st.im_again')}</button></div>`);
    toast(t('st.im_done'), 'ok');
  } catch (e) { b.disabled = false; b.textContent = t('st.im_run', { n: IM.total }); toastErr(e); }
});
