/* Sign in, sign up, password reset, invitation, two-factor — split screen with the brand story. */
import { html, raw, join, mount, on, $, formData } from '../core/dom.js';
import { t, getLang, setLang } from '../core/i18n.js';
import { post } from '../core/api.js';
import { ico, field, input, toast, errMsg, modal } from '../core/ui.js';

let onLogin = null;
export function setOnLogin(fn) { onLogin = fn; }
let mode = 'login', pending = null, token = null;

function art() {
  return html`<aside class="auth-art">
    <div class="a-brand"><img src="/logo-128.png" alt=""><b>Vertragsmanager</b></div>
    <h2>${raw(t('au.headline'))}</h2>
    <p>${t('au.lead')}</p>
    <ul>${join([['clock', 'au.b1'], ['fileSearch', 'au.b2'], ['inbox', 'au.b3'], ['shieldCheck', 'au.b4']],
      ([i, k]) => html`<li><span>${ico(i)}</span>${t(k)}</li>`)}</ul>
    <div class="a-foot"><span>© ${new Date().getFullYear()} Vertragsmanager</span>
      <a href="#" data-act="au-legal" data-p="impressum">${t('legal.imprint')}</a><a href="#" data-act="au-legal" data-p="datenschutz">${t('legal.privacy')}</a><a href="#" data-act="au-legal" data-p="agb">${t('legal.terms')}</a>
      <span>${ico('lock', 'sm')} ${t('au.eu')}</span></div>
  </aside>`;
}
function frame(box) {
  mount($('#root'), html`<div class="auth">${art()}<main class="auth-form">
    <div class="auth-lang"><button class="btn ghost sm" data-act="au-lang">${ico('globe')}${getLang() === 'de' ? 'العربية' : 'Deutsch'}</button></div>
    <div class="auth-box">${box}</div></main></div>`);
  const f = document.querySelector('.auth-box input:not([type=hidden])');
  if (f) setTimeout(() => f.focus(), 30);
}
const pw = (name, auto, ph) => html`<div class="input-icon" style="position:relative">${ico('lock')}${input(name, '', { type: 'password', required: true, autocomplete: auto, placeholder: ph || '', dir: 'ltr' })}
  <button type="button" class="btn ghost xs icon" data-act="au-eye" style="position:absolute;inset-inline-end:6px;top:50%;transform:translateY(-50%)" aria-label="${t('au.show')}">${ico('eye')}</button></div>`;
const err = () => html`<div class="extract-status err" id="au-err" hidden></div>`;
function showErr(e) { const el = $('#au-err'); if (!el) return; el.hidden = false; el.innerHTML = String(html`${ico('alertCircle')}<span>${typeof e === 'string' ? e : errMsg(e)}</span>`); }
function busy(form, on) {
  const b = form.querySelector('[type=submit]'); if (!b) return;
  b.disabled = on;
  if (on) b.innerHTML = '<span class="spin"></span>'; else b.textContent = b.dataset.label;
}

export function login(msg) {
  mode = 'login'; pending = null;
  frame(html`<h1>${t('au.welcome')}</h1><p class="lead">${t('au.login_lead')}</p>
    ${msg ? html`<div class="extract-status ok">${ico('checkCircle')}<span>${msg}</span></div>` : ''}
    <form class="stack" data-submit="au-login" novalidate>${err()}
      ${field(t('f.email'), html`<div class="input-icon">${ico('mail')}${input('email', '', { type: 'email', required: true, autocomplete: 'username', dir: 'ltr', placeholder: 'name@firma.de' })}</div>`)}
      ${field(t('au.password'), pw('password', 'current-password'), { extra: html`<a href="#" class="end f12" data-act="au-mode" data-m="forgot" style="font-weight:600">${t('au.forgot')}</a>` })}
      <button class="btn primary lg block" type="submit" data-label="${t('au.login')}">${t('au.login')}</button>
    </form>
    <div class="auth-alt">${t('au.no_account')} <button data-act="au-mode" data-m="signup">${t('au.start_trial')}</button></div>`);
}
function codeStep() {
  frame(html`<button class="btn ghost sm mb4" data-act="au-mode" data-m="login">${ico('arrowLeft')}${t('a.back')}</button>
    <h1>${t('au.2fa_title')}</h1><p class="lead">${t('au.2fa_lead')}</p>
    <form class="stack" data-submit="au-code">${err()}
      <input class="input code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required dir="ltr" placeholder="••••••">
      <button class="btn primary lg block" type="submit" data-label="${t('au.verify')}">${t('au.verify')}</button></form>`);
}
function signup() {
  frame(html`<h1>${t('au.signup_title')}</h1><p class="lead">${t('au.signup_lead')}</p>
    <form class="stack" data-submit="au-signup" novalidate>${err()}
      ${field(t('au.company'), html`<div class="input-icon">${ico('building')}${input('company', '', { required: true, autocomplete: 'organization', dir: 'auto' })}</div>`)}
      ${field(t('au.your_name'), html`<div class="input-icon">${ico('user')}${input('name', '', { required: true, autocomplete: 'name', dir: 'auto' })}</div>`)}
      ${field(t('f.email'), html`<div class="input-icon">${ico('mail')}${input('email', '', { type: 'email', required: true, autocomplete: 'email', dir: 'ltr' })}</div>`)}
      ${field(t('au.password'), pw('password', 'new-password', t('au.min8')))}
      <label class="check f13"><input type="checkbox" name="terms" required><span>${raw(t('au.terms', { agb: '<a href="#" data-act="au-legal" data-p="agb">' + t('legal.terms') + '</a>', ds: '<a href="#" data-act="au-legal" data-p="datenschutz">' + t('legal.privacy') + '</a>' }))}</span></label>
      <button class="btn primary lg block" type="submit" data-label="${t('au.create')}">${t('au.create')}</button>
      <p class="f12 muted center">${t('au.trial_note')}</p>
    </form>
    <div class="auth-alt">${t('au.have_account')} <button data-act="au-mode" data-m="login">${t('au.login')}</button></div>`);
}
function forgot() {
  frame(html`<button class="btn ghost sm mb4" data-act="au-mode" data-m="login">${ico('arrowLeft')}${t('a.back')}</button>
    <h1>${t('au.forgot_title')}</h1><p class="lead">${t('au.forgot_lead')}</p>
    <form class="stack" data-submit="au-forgot">${err()}
      ${field(t('f.email'), html`<div class="input-icon">${ico('mail')}${input('email', '', { type: 'email', required: true, dir: 'ltr' })}</div>`)}
      <button class="btn primary lg block" type="submit" data-label="${t('au.send_link')}">${t('au.send_link')}</button></form>`);
}
export function reset(tok) {
  token = tok; mode = 'reset';
  frame(html`<h1>${t('au.reset_title')}</h1><p class="lead">${t('au.reset_lead')}</p>
    <form class="stack" data-submit="au-reset">${err()}
      ${field(t('au.new_password'), pw('password', 'new-password', t('au.min8')))}
      ${field(t('au.repeat'), pw('password2', 'new-password'))}
      <button class="btn primary lg block" type="submit" data-label="${t('au.set_password')}">${t('au.set_password')}</button></form>`);
}
export function invite(tok) {
  token = tok; mode = 'invite';
  frame(html`<h1>${t('au.invite_title')}</h1><p class="lead">${t('au.invite_lead')}</p>
    <form class="stack" data-submit="au-invite">${err()}
      ${field(t('au.new_password'), pw('password', 'new-password', t('au.min8')))}
      ${field(t('au.repeat'), pw('password2', 'new-password'))}
      <button class="btn primary lg block" type="submit" data-label="${t('au.join')}">${t('au.join')}</button></form>`);
}
/** Owner enforces 2FA: set it up before anything else. */
export async function force2fa() {
  frame(html`<h1>${t('au.f2_title')}</h1><p class="lead">${t('au.f2_lead')}</p><div id="f2"><div class="skel" style="height:220px;width:220px;margin:0 auto"></div></div>`);
  try {
    const r = await post('/auth/totp/setup');
    mount($('#f2'), html`<ol class="f13 sec" style="padding-inline-start:18px;display:flex;flex-direction:column;gap:6px;margin-bottom:16px">
        <li>${t('au.f2_s1')}</li><li>${t('au.f2_s2')}</li><li>${t('au.f2_s3')}</li></ol>
      ${r.qr ? html`<div class="qr"><img src="${r.qr}" width="200" height="200" alt="QR"></div>` : ''}
      <p class="f12 muted center mt2">${t('au.f2_manual')} <code class="code" style="display:inline-block;padding:2px 6px">${r.secret}</code></p>
      <form class="stack mt4" data-submit="au-f2">${err()}
        <input class="input code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required dir="ltr" placeholder="••••••">
        <button class="btn primary lg block" type="submit" data-label="${t('au.f2_enable')}">${t('au.f2_enable')}</button></form>
      <div class="auth-alt"><button data-act="au-logout">${t('um.logout')}</button></div>`);
    const c = $('#f2 [name=code]'); if (c) c.focus();
  } catch (e) {
    mount($('#f2'), html`<div class="extract-status err">${ico('alertCircle')}<span>${errMsg(e)}</span></div><div class="auth-alt"><button data-act="au-logout">${t('um.logout')}</button></div>`);
  }
}

on('au-mode', (el) => { const m = el.dataset.m; if (m === 'signup') signup(); else if (m === 'forgot') forgot(); else login(); });
on('au-lang', () => {
  setLang(getLang() === 'de' ? 'ar' : 'de');
  if (mode === 'reset') reset(token); else if (mode === 'invite') invite(token); else login();
});
on('au-eye', (el) => { const i = el.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; });
on('au-logout', async () => { await post('/auth/logout').catch(() => {}); location.href = '/'; });
on('au-legal', async (el) => {
  const L = await import('./legal.js');
  modal({ title: L.title(el.dataset.p), size: 'wide', body: L.body(el.dataset.p) });
});

async function done(r) {
  if (r && r.needs2fa) return force2fa();
  if (onLogin) await onLogin();
}
on('au-login', async (form) => {
  const d = formData(form);
  if (!d.email || !d.password) return showErr(t('err.missing_fields'));
  busy(form, true);
  try { await done(await post('/auth/login', d)); }
  catch (e) {
    busy(form, false);
    if (e.code === 'totp_required') { pending = d; codeStep(); return; }
    showErr(e);
  }
});
on('au-code', async (form) => {
  const code = formData(form).code.replace(/\s+/g, '');
  busy(form, true);
  try { await done(await post('/auth/login', Object.assign({}, pending, { code }))); }
  catch (e) { busy(form, false); showErr(e); form.querySelector('[name=code]').select(); }
});
on('au-signup', async (form) => {
  const d = formData(form);
  if (!d.company || !d.name || !d.email || !d.password) return showErr(t('err.missing_fields'));
  if (d.password.length < 8) return showErr(t('err.weak_password'));
  if (!d.terms) return showErr(t('au.accept_terms'));
  busy(form, true);
  try { await done(await post('/auth/signup', Object.assign(d, { locale: getLang() }))); }
  catch (e) { busy(form, false); showErr(e); }
});
on('au-forgot', async (form) => {
  const d = formData(form);
  busy(form, true);
  try { await post('/auth/forgot', d); login(t('au.link_sent')); }
  catch (e) { busy(form, false); showErr(e); }
});
async function setPassword(form, path) {
  const d = formData(form);
  if (d.password.length < 8) return showErr(t('err.weak_password'));
  if (d.password !== d.password2) return showErr(t('au.mismatch'));
  busy(form, true);
  try {
    const r = await post(path, { token, password: d.password });
    history.replaceState({}, '', '/');
    if (r.login_required) { login(t('au.reset_2fa')); return; }
    toast(t('au.password_set'), 'ok');
    await done(r);
  } catch (e) { busy(form, false); showErr(e); }
}
on('au-reset', (form) => setPassword(form, '/auth/reset'));
on('au-invite', (form) => setPassword(form, '/team/accept'));
on('au-f2', async (form) => {
  const code = formData(form).code.replace(/\s+/g, '');
  busy(form, true);
  try { await post('/auth/totp/enable', { code }); toast(t('au.f2_done'), 'ok'); if (onLogin) await onLogin(); }
  catch (e) { busy(form, false); showErr(e); }
});
