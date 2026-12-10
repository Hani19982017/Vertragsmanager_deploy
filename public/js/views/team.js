/* Team — users, roles, per-user permission overrides, invitations, handover, deactivation, access log (spec 5.10). */
import { html, raw, join, mount, on, $, formData } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { S, can, isOwner, team as loadTeam, invalidate } from '../core/state.js';
import { get, post, patch, put } from '../core/api.js';
import { ico, btn, load, empty, modal, drawer, field, input, select, toast, toastErr, badge, avatar, closeAll, confirmDialog, copy, skeleton, errorBox, menu } from '../core/ui.js';
import { fmtDateTime, relTime, fmtDate } from '../core/format.js';

let tab = 'users', rows = [], matrix = null;
const ROLE_TONE = { owner: 'accent', manager: 'violet', agent: 'info', backoffice: 'success', viewer: '' };

export async function render(root, ctx) {
  tab = ctx.query.tab === 'log' && can('audit.view') ? 'log' : 'users';
  mount(root, html`<div class="page-head"><div><h1>${t('nav.team')}</h1><div class="sub" id="tm-sub">&nbsp;</div></div>
    <div class="row gap2">${btn(t('tm.handover'), { icon: 'handover', act: 'tm-handover', cls: 'sm' })}${btn(t('tm.invite'), { icon: 'userPlus', act: 'tm-invite', cls: 'primary sm' })}</div></div>
    <div class="tabs">${join([['users', 'team', t('tm.t_users')], ...(can('audit.view') ? [['log', 'history', t('tm.t_log')]] : []), ['roles', 'shield', t('tm.t_roles')]],
      ([k, i, l]) => html`<button class="${tab === k ? 'on' : ''}" data-act="tm-tab" data-k="${k}">${ico(i)}${l}</button>`)}</div>
    <div id="tm-body"></div>`);
  matrix = await get('/team/matrix').catch(() => null);
  paint();
}
on('tm-tab', (el) => { tab = el.dataset.k; document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === el)); paint(); });
function paint() { if (tab === 'log') return log(); if (tab === 'roles') return roles(); users(); }

function users() {
  load($('#tm-body'), async () => {
    rows = await loadTeam(true);
    const active = rows.filter((u) => u.status !== 'disabled').length;
    $('#tm-sub').textContent = t('tm.seats', { n: active, max: S.me.maxSeats || '∞' });
    return html`<div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>${t('tm.c_user')}</th><th>${t('tm.c_role')}</th><th>${t('tm.c_customers')}</th><th>${t('tm.c_2fa')}</th><th>${t('tm.c_login')}</th><th class="w0"></th></tr></thead>
      <tbody>${join(rows, (u) => {
        const ov = (u.overrides || []).length;
        const flag = (u.views_hour || 0) > 50;
        return html`<tr class="${u.status === 'disabled' ? 'muted' : ''}"><td><div class="row gap2">${avatar(u.name, '', u.id)}<div class="trunc"><b>${u.name}</b>${u.id === S.me.id ? html` <span class="badge">${t('tm.you')}</span>` : ''}
            <div class="f12 muted ltr">${u.email || ''}</div></div></div></td>
          <td>${badge(t('role.' + u.role), ROLE_TONE[u.role])}${ov ? html` <span class="badge warning" data-tip="${t('tm.overrides_tip')}">${ico('sliders')}${ov}</span>` : ''}
            ${u.status === 'invited' ? html` ${badge(t('tm.invited'), 'info', 'mail')}` : u.status === 'disabled' ? html` ${badge(t('tm.disabled'), 'danger', 'userX')}` : ''}</td>
          <td class="tnum">${u.customers === undefined ? '—' : u.customers}${flag ? html` <span class="badge danger" data-tip="${t('tm.flag_tip', { n: u.views_hour })}">${ico('flag')}</span>` : ''}</td>
          <td>${u.totp_enabled ? badge(t('tm.on'), 'success', 'shieldCheck') : badge(t('tm.off'), '', 'shield')}</td>
          <td class="f13 sec">${u.last_login_at ? relTime(u.last_login_at) : u.status === 'invited' ? t('tm.until', { date: fmtDate(u.invite_expires) }) : '—'}</td>
          <td class="w0">${u.role !== 'owner' && u.id !== S.me.id ? html`<button class="btn ghost sm icon" data-act="tm-menu" data-id="${u.id}" aria-label="${t('cr.more')}">${ico('more')}</button>` : ''}</td></tr>`;
      })}</tbody></table></div></div>
      <p class="f12 muted mt3">${ico('info', 'sm')} ${t('tm.flag_hint')}</p>`;
  }, { rows: 5 });
}
const uOf = (id) => rows.find((u) => u.id === id);
on('tm-menu', (el) => {
  const u = uOf(el.dataset.id);
  const items = [];
  if (u.status === 'invited') items.push({ label: t('tm.resend'), icon: 'send', act: 'tm-resend', attrs: { 'data-id': u.id } });
  if (u.status !== 'disabled') items.push({ label: t('tm.change_role'), icon: 'shield', act: 'tm-role', attrs: { 'data-id': u.id } });
  if (isOwner() && u.status !== 'disabled') items.push({ label: t('tm.permissions'), icon: 'sliders', act: 'tm-perms', attrs: { 'data-id': u.id } });
  items.push({ label: t('tm.handover_from'), icon: 'handover', act: 'tm-handover', attrs: { 'data-from': u.id } });
  items.push('hr', u.status === 'disabled' ? { label: t('tm.reactivate'), icon: 'undo', act: 'tm-reactivate', attrs: { 'data-id': u.id } }
    : { label: t('tm.deactivate'), icon: 'userX', act: 'tm-deactivate', danger: true, attrs: { 'data-id': u.id } });
  menu(el, items);
});

const assignable = () => (S.me.role === 'owner' ? ['manager', 'agent', 'backoffice', 'viewer'] : ['agent', 'backoffice', 'viewer']);
on('tm-invite', () => {
  modal({
    title: t('tm.invite'), sub: t('tm.invite_sub'),
    body: html`<form id="tm-inv" data-submit="tm-invite-do"><div class="form-grid">
      ${field(t('f.name'), input('name', '', { required: true, dir: 'auto' }))}
      ${field(t('f.email'), input('email', '', { type: 'email', required: true, dir: 'ltr' }))}
      ${field(t('tm.c_role'), select('role', assignable().map((r) => [r, t('role.' + r)]), 'agent', { change: 'tm-role-hint' }), { cls: 'span2' })}
      <p class="span2 f13 sec" id="tm-role-hint">${t('role.agent_d')}</p></div></form><div id="tm-inv-out"></div>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="tm-inv" id="tm-inv-btn">${ico('send')}${t('tm.send_invite')}</button>`
  });
});
on('tm-role-hint', (el) => { const h = $('#tm-role-hint'); if (h) h.textContent = t('role.' + el.value + '_d'); });
on('tm-invite-do', async (form) => {
  try {
    const r = await post('/team/invite', formData(form));
    form.hidden = true; $('#tm-inv-btn').hidden = true;
    mount($('#tm-inv-out'), inviteResult(r));
    users(); invalidate('team');
  } catch (e) { toastErr(e); }
});
function inviteResult(r) {
  return html`<div class="extract-status ${r.mailed ? 'ok' : 'warn'}">${ico(r.mailed ? 'checkCircle' : 'info')}<span>${r.mailed ? t('tm.mailed') : t('tm.not_mailed')}</span></div>
    <div class="field"><label>${t('tm.link')}</label><div class="row gap2"><div class="code grow">${r.invite_url}</div><button class="btn sm" data-act="tm-copy" data-v="${r.invite_url}">${ico('copy')}${t('a.copy')}</button></div>
    <span class="hint">${t('tm.link_hint')}</span></div>`;
}
on('tm-copy', (el) => copy(el.dataset.v));
on('tm-resend', async (el) => {
  try { const r = await post('/team/' + el.dataset.id + '/resend'); modal({ title: t('tm.resend'), body: inviteResult(r) }); } catch (e) { toastErr(e); }
});
on('tm-role', (el) => {
  const u = uOf(el.dataset.id);
  modal({
    title: t('tm.change_role'), sub: u.name,
    body: html`<form id="tm-rf" data-submit="tm-role-do"><input type="hidden" name="id" value="${u.id}">
      <div class="col gap2">${join(assignable(), (r) => html`<label class="choice" style="cursor:pointer"><input type="radio" name="role" value="${r}" ${u.role === r ? raw('checked') : ''}>
        <span><b>${t('role.' + r)}</b><small>${t('role.' + r + '_d')}</small></span></label>`)}</div></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="tm-rf">${t('a.save')}</button>`
  });
});
on('tm-role-do', async (form) => {
  const d = formData(form);
  try { await patch('/team/' + d.id + '/role', { role: d.role }); closeAll(); toast(t('a.saved'), 'ok'); users(); } catch (e) { toastErr(e); }
});

// per-user permission overrides (owner only): role preset → grant / deny / default
on('tm-perms', (el) => {
  const u = uOf(el.dataset.id);
  if (!matrix) return toast(t('err.generic'), 'err');
  const preset = matrix.presets[u.role] || {};
  const ov = Object.fromEntries((u.overrides || []).map((o) => [o.permission, o.granted]));
  const d = drawer({
    title: t('tm.permissions'), sub: html`${u.name} · ${t('role.' + u.role)}`,
    body: html`<p class="f13 sec mb4">${t('tm.perms_t')}</p>
      <form id="tm-pf"><input type="hidden" name="id" value="${u.id}">
      <table class="table f13"><thead><tr><th>${t('tm.perm')}</th><th class="w0">${t('tm.preset')}</th><th class="w0">${t('tm.override')}</th></tr></thead><tbody>
      ${join(matrix.permissions, (p) => {
        const owner = matrix.ownerOnly.includes(p);
        const pv = preset[p];
        const cur = ov[p] === undefined ? '' : ov[p] ? 'grant' : 'deny';
        return html`<tr><td><b>${t('perm.' + p)}</b><div class="f12 muted">${p}</div></td>
          <td class="w0">${pv === true ? badge(t('tm.yes'), 'success') : pv ? badge(t('tm.' + pv), 'info') : badge(t('tm.no'))}</td>
          <td class="w0">${owner ? html`<span class="f12 muted">${t('tm.owner_only')}</span>` : raw(String(select('p_' + p, [['', t('tm.default')], ['grant', t('tm.grant')], ['deny', t('tm.deny')]], cur)))}</td></tr>`;
      })}</tbody></table></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" data-act="tm-perms-save">${t('a.save')}</button>`
  });
  d.el.dataset.uid = u.id;
});
on('tm-perms-save', async () => {
  const f = $('#tm-pf'); const d = formData(f);
  const u = uOf(d.id);
  const before = Object.fromEntries((u.overrides || []).map((o) => [o.permission, o.granted]));
  const overrides = {};
  for (const [k, v] of Object.entries(d)) {
    if (!k.startsWith('p_')) continue;
    const p = k.slice(2);
    const nv = v === '' ? null : v === 'grant';
    const ov = before[p] === undefined ? null : before[p];
    if (nv !== ov) overrides[p] = nv;
  }
  if (!Object.keys(overrides).length) { closeAll(); return; }
  try { await put('/team/' + d.id + '/permissions', { overrides }); closeAll(); toast(t('tm.perms_saved'), 'ok'); users(); } catch (e) { toastErr(e); }
});
on('tm-deactivate', async (el) => {
  const u = uOf(el.dataset.id);
  if (!(await confirmDialog({ title: t('tm.deactivate'), text: t('tm.deactivate_t', { name: u.name }), ok: t('tm.deactivate'), danger: true }))) return;
  try { await post('/team/' + u.id + '/deactivate'); toast(t('tm.deactivated'), 'ok'); users(); } catch (e) { toastErr(e); }
});
on('tm-reactivate', async (el) => { try { await post('/team/' + el.dataset.id + '/reactivate'); toast(t('a.saved'), 'ok'); users(); } catch (e) { toastErr(e); } });
on('tm-handover', async (el) => {
  const list = rows.length ? rows : await loadTeam(true);
  const from = el.dataset.from || '';
  modal({
    title: t('tm.handover'), sub: t('tm.handover_sub'),
    body: html`<form id="tm-ho" data-submit="tm-handover-do" class="form-grid">
      ${field(t('tm.from'), select('from_user_id', list.map((u) => [u.id, u.name + (u.status === 'disabled' ? ' (' + t('tm.disabled') + ')' : '') + (u.customers !== undefined ? ' · ' + u.customers : '')]), from || (list[0] || {}).id))}
      ${field(t('tm.to'), select('to_user_id', list.filter((u) => u.status === 'active').map((u) => [u.id, u.name]), (list.find((u) => u.status === 'active' && u.id !== from) || {}).id))}
      <p class="span2 f13 sec">${t('tm.handover_t')}</p></form>`,
    foot: html`<button class="btn" data-modal-close>${t('a.cancel')}</button><button class="btn primary" type="submit" form="tm-ho">${ico('handover')}${t('tm.handover_do')}</button>`
  });
});
on('tm-handover-do', async (form) => {
  const d = formData(form);
  if (d.from_user_id === d.to_user_id) return toast(t('tm.same_user'), 'err');
  try { const r = await post('/team/handover', d); closeAll(); toast(t('tm.handed', { n: r.moved }), 'ok'); users(); } catch (e) { toastErr(e); }
});

function roles() {
  if (!matrix) { mount($('#tm-body'), errorBox({ code: 'generic' })); return; }
  mount($('#tm-body'), html`<div class="card"><div class="table-wrap"><table class="table f13"><thead><tr><th>${t('tm.perm')}</th>${join(matrix.roles, (r) => html`<th class="center">${t('role.' + r)}</th>`)}</tr></thead>
    <tbody>${join(matrix.permissions, (p) => html`<tr><td><b>${t('perm.' + p)}</b>${matrix.ownerOnly.includes(p) ? html` <span class="badge accent">${t('tm.owner_only')}</span>` : ''}</td>
      ${join(matrix.roles, (r) => { const v = matrix.presets[r][p]; return html`<td class="center">${v === true ? html`<span style="color:var(--success)">${ico('check', 'sm')}</span>` : v ? badge(t('tm.' + v), 'info') : html`<span class="muted">—</span>`}</td>`; })}</tr>`)}</tbody></table></div></div>
    <p class="f12 muted mt3">${t('tm.roles_hint')}</p>`);
}

function log() {
  load($('#tm-body'), async () => {
    const r = await get('/team/access-log');
    const A = { export: ['download', 'warning'], login_failed: ['alertCircle', 'danger'], login: ['user', ''], bulk_view: ['eye', 'warning'] };
    return html`${r.views.length ? html`<section class="panel mb4" style="margin-bottom:var(--sp4)"><div class="panel-head"><h3>${ico('flag')}${t('tm.flags')}</h3><span class="hint">${t('tm.flags_hint', { n: r.threshold })}</span></div>
        <div class="list">${join(r.views, (v) => html`<div class="li"><span class="sector-ico" style="background:${raw(v.n > r.threshold ? 'var(--danger-bg);color:var(--danger)' : 'var(--warning-bg);color:#d98200')}">${ico('eye')}</span>
          <span class="main-t"><b>${v.user_name || '—'}</b><small>${t('tm.views', { n: v.n })} · ${fmtDateTime(v.hour)}</small></span>${v.n > r.threshold ? badge(t('tm.over'), 'danger') : ''}</div>`)}</div></section>` : ''}
      <div class="grid g2">
        <section class="panel"><div class="panel-head"><h3>${ico('history')}${t('tm.access')}</h3></div>
          ${r.access.length ? html`<div class="list" style="max-height:520px;overflow:auto">${join(r.access, (a) => { const [i, tone] = A[a.action] || ['activity', '']; return html`<div class="li">
            <span class="sector-ico" style="${tone ? 'background:var(--' + tone + '-bg);color:var(--' + tone + ')' : ''}">${ico(i)}</span>
            <span class="main-t"><b>${t('al.' + a.action) !== 'al.' + a.action ? t('al.' + a.action) : a.action} · ${a.user_name || '—'}</b><small>${fmtDateTime(a.created_at)}${a.row_count ? ' · ' + t('tm.rows', { n: a.row_count }) : ''}${a.ip ? html` · <bdi class="ltr">${a.ip}</bdi>` : ''}</small></span></div>`; })}</div>`
            : html`<div class="panel-body f13 muted">${t('tm.no_log')}</div>`}</section>
        <section class="panel"><div class="panel-head"><h3>${ico('shield')}${t('tm.changes')}</h3></div>
          ${r.changes.length ? html`<div class="list" style="max-height:520px;overflow:auto">${join(r.changes, (c) => html`<div class="li"><span class="main-t"><b>${c.user_name || t('ev.system')} → ${c.target_name || '—'}</b>
            <small>${c.field_name}: <bdi class="ltr">${c.old_value || '—'}</bdi> → <bdi class="ltr">${c.new_value || '—'}</bdi> · ${fmtDateTime(c.created_at)}</small></span></div>`)}</div>`
            : html`<div class="panel-body f13 muted">${t('tm.no_log')}</div>`}</section></div>`;
  }, { rows: 6 });
}
