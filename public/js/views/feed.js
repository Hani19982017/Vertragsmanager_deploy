/* Human-readable activity: one sentence per event, used by the dashboard feed and the customer timeline. */
import { html } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { fmtDate } from '../core/format.js';

const name = (e) => [e.first_name, e.last_name].filter(Boolean).join(' ');
const svcName = (s) => (s ? t('svc.' + s) : '');

/** → { icon, tone: ''|'good'|'bad'|'acc'|'warn', text: html } */
export function eventInfo(e, withCustomer) {
  const p = e.payload || {};
  const who = e.user_name || t('ev.system');
  const cust = withCustomer && name(e) ? html` · <b>${name(e)}</b>` : '';
  const T = (key, vars) => t('ev.' + key, Object.assign({ who }, vars || {}));
  switch (e.kind) {
    case 'customer.created': return { icon: 'userPlus', tone: 'acc', text: html`${T('customer_created')}${cust}` };
    case 'customer.updated': return { icon: 'edit', tone: '', text: html`${T('customer_updated')}${cust}` };
    case 'customer.assigned': return { icon: 'handover', tone: '', text: html`${T('customer_assigned')}${cust}` };
    case 'customer.moved': return { icon: 'truck', tone: 'warn', text: html`${T('customer_moved', { date: fmtDate(p.moved_at) })}${cust}` };
    case 'customer.deactivated': return { icon: 'userX', tone: 'bad', text: html`${T('customer_deactivated')}${cust}` };
    case 'customer.reactivated': return { icon: 'undo', tone: 'good', text: html`${T('customer_reactivated')}${cust}` };
    case 'customer.merged': return { icon: 'merge', tone: '', text: html`${T('customer_merged', { name: p.source_name || '' })}${cust}` };
    case 'customer.exported': return { icon: 'download', tone: 'warn', text: html`${T('customer_exported')}${cust}` };
    case 'customers.bulk_assigned': return { icon: 'handover', tone: '', text: T('bulk_assigned', { n: p.count || 0 }) };
    case 'contract.filed': return { icon: 'filePlus', tone: 'acc', text: html`${T('contract_filed', { service: svcName(p.service), provider: p.provider || '—' })}${cust}` };
    case 'contract.updated': return { icon: 'edit', tone: '', text: html`${T('contract_updated')}${cust}` };
    case 'contract.outcome': {
      const tone = { renewed: 'good', refused: 'bad', postponed: 'acc', no_answer: 'warn' }[p.outcome] || '';
      const icon = { renewed: 'checkCircle', refused: 'x', postponed: 'calendar', no_answer: 'phone' }[p.outcome] || 'phone';
      return { icon, tone, text: html`${T('outcome_' + (p.outcome || 'postponed'), { provider: p.provider || '', competitor: p.new_provider || '' })}${cust}` };
    }
    case 'contract.hidden': return { icon: 'archive', tone: '', text: html`${T('contract_hidden')}${cust}` };
    case 'contract.restored': return { icon: 'undo', tone: '', text: html`${T('contract_restored')}${cust}` };
    case 'followup.set': return { icon: 'calendar', tone: 'acc', text: html`${T('followup_set', { date: fmtDate(p.date) })}${cust}` };
    case 'followup.done': return { icon: 'calCheck', tone: 'good', text: html`${T('followup_done')}${cust}` };
    case 'task.created': return { icon: 'calendar', tone: 'acc', text: html`${T('task_created', { title: p.title || '' })}${cust}` };
    case 'task.done': return { icon: 'calCheck', tone: 'good', text: html`${T('task_done', { title: p.title || '' })}${cust}` };
    case 'document.uploaded': return { icon: 'upload', tone: '', text: html`${T('doc_uploaded', { name: p.name || '' })}${cust}` };
    case 'document.version': return { icon: 'layers', tone: '', text: html`${T('doc_version', { name: p.name || '', v: p.version || 2 })}${cust}` };
    case 'document.linked': return { icon: 'link', tone: '', text: html`${T('doc_linked')}${cust}` };
    case 'document.hidden': return { icon: 'archive', tone: '', text: html`${T('doc_hidden')}${cust}` };
    case 'document.restored': return { icon: 'undo', tone: '', text: html`${T('doc_restored')}${cust}` };
    case 'document.filed_from_mail': return { icon: 'paperclip', tone: 'acc', text: html`${T('doc_from_mail', { n: p.count || 1 })}${cust}` };
    case 'email.received': return { icon: 'inbox', tone: '', text: html`${T('mail_received', { subject: p.subject || '' })}${cust}` };
    case 'email.sent': return { icon: 'send', tone: 'acc', text: html`${T('mail_sent', { subject: p.subject || '' })}${cust}` };
    case 'letter.generated': return { icon: 'wand', tone: '', text: html`${T('letter', { subject: p.subject || '' })}${cust}` };
    case 'suggestion.confirmed': return { icon: 'sparkles', tone: 'good', text: html`${T('sugg_confirmed', { title: p.title || '' })}${cust}` };
    case 'suggestion.ignored': return { icon: 'sparkles', tone: '', text: html`${T('sugg_ignored', { title: p.title || '' })}${cust}` };
    case 'campaign.created': return { icon: 'megaphone', tone: 'acc', text: T('campaign_created', { name: p.name || '', n: p.total || 0 }) };
    case 'campaign.sent': return { icon: 'send', tone: 'good', text: T('campaign_sent', { name: p.name || '', n: p.sent || 0 }) };
    case 'import.completed': return { icon: 'database', tone: 'good', text: T('import', { c: p.customers || 0, k: p.contracts || 0 }) };
    case 'mail.connected': return { icon: 'mail', tone: 'good', text: T('mail_connected', { email: p.email || '' }) };
    case 'user.invited': return { icon: 'userPlus', tone: 'acc', text: T('user_invited', { name: p.name || '' }) };
    case 'user.role_changed': return { icon: 'shield', tone: '', text: T('user_role', { name: p.name || '', role: t('role.' + (p.to || 'agent')) }) };
    case 'user.permissions_changed': return { icon: 'sliders', tone: 'warn', text: T('user_perms', { name: p.name || '' }) };
    case 'user.deactivated': return { icon: 'userX', tone: 'bad', text: T('user_deactivated', { name: p.name || '' }) };
    case 'user.reactivated': return { icon: 'undo', tone: 'good', text: T('user_reactivated', { name: p.name || '' }) };
    case 'team.handover': return { icon: 'handover', tone: 'warn', text: T('handover', { n: p.customers || 0 }) };
    case 'settings.changed': return { icon: 'settings', tone: '', text: T('settings') };
    case 'avv.accepted': return { icon: 'shieldCheck', tone: 'good', text: T('avv') };
    case 'integration.created': case 'integration.updated': return { icon: 'plug', tone: 'acc', text: T('integration', { kind: p.kind || '' }) };
    case 'integration.removed': return { icon: 'plug', tone: '', text: T('integration_removed', { kind: p.kind || '' }) };
    case 'privacy.customer_deleted': return { icon: 'shieldAlert', tone: 'bad', text: T('gdpr') };
    case 'tenant.created': return { icon: 'sparkles', tone: 'acc', text: T('tenant') };
    default: return { icon: 'activity', tone: '', text: html`${e.kind}${cust}` };
  }
}
