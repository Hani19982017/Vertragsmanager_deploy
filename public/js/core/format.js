/* Formatting. Dates are shown German-style (TT.MM.JJJJ) in both languages and stay LTR. */
import { getLang, t } from './i18n.js';
import { esc } from './dom.js';

const pad = (n) => String(n).padStart(2, '0');
export function day(v) {
  if (!v) return null;
  const s = typeof v === 'string' ? v : new Date(v).toISOString();
  return s.slice(0, 10);
}
export function fmtDate(v) {
  const d = day(v);
  if (!d) return '—';
  const [y, m, dd] = d.split('-');
  return dd + '.' + m + '.' + y;
}
export function fmtDateTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
export function fmtTime(v) { const d = new Date(v); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
export const iso = (d) => { const x = new Date(d); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); };
export const today = () => iso(new Date());
export function addDays(d, n) { const x = new Date(typeof d === 'string' ? d + 'T12:00:00' : d); x.setDate(x.getDate() + n); return iso(x); }
export function addMonths(d, n) { const x = new Date(d + 'T12:00:00'); x.setMonth(x.getMonth() + n); return iso(x); }
export function daysUntil(v) {
  const d = day(v); if (!d) return null;
  return Math.round((new Date(d + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000);
}
export function monthLabel(ym, short) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 15));
  const loc = getLang() === 'ar' ? 'ar-EG' : 'de-DE';
  const s = d.toLocaleDateString(loc, { month: short ? 'short' : 'long', timeZone: 'UTC', numberingSystem: 'latn' });
  return short ? s.replace('.', '') : s + ' ' + y;
}
export function relTime(v) {
  if (!v) return '';
  const s = (Date.now() - new Date(v).getTime()) / 1000;
  if (s < 60) return t('time.now');
  if (s < 3600) return t('time.min', { n: Math.floor(s / 60) });
  if (s < 86400) return t('time.hours', { n: Math.floor(s / 3600) });
  if (s < 86400 * 7) return t('time.days', { n: Math.floor(s / 86400) });
  return fmtDate(v);
}
export function smartTime(v) {
  const d = new Date(v);
  if (iso(d) === today()) return fmtTime(v);
  if (Date.now() - d.getTime() < 6 * 86400000) {
    return d.toLocaleDateString(getLang() === 'ar' ? 'ar-EG' : 'de-DE', { weekday: 'short', numberingSystem: 'latn' });
  }
  return fmtDate(v).slice(0, 6);
}
export function fmtNum(n, dec) {
  if (n === null || n === undefined || n === '') return '—';
  return Number(n).toLocaleString('de-DE', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 });
}
export function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1).replace('.', ',') + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
  return (n / 1073741824).toFixed(2).replace('.', ',') + ' GB';
}
export const ltr = (s) => '<bdi class="ltr">' + esc(s) + '</bdi>';
export function initials(a, b) {
  const x = String(a || '').trim(), y = String(b || '').trim();
  if (!y) { const p = x.split(/\s+/); return ((p[0] || '?')[0] + ((p[1] || '')[0] || '')).toUpperCase(); }
  return ((x[0] || '?') + (y[0] || '')).toUpperCase();
}
export function avClass(seed) {
  let h = 0; const s = String(seed || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return ['', 'c1', 'c2', 'c3', 'c4'][h % 5];
}
/** red ≤ 14 days, orange ≤ 45, grey beyond (spec 5.1 d) */
export function urgency(days) {
  if (days === null || days === undefined) return 'grey';
  if (days < 0) return 'past';
  return days <= 14 ? 'red' : days <= 45 ? 'orange' : 'grey';
}
export function digits(s) { return String(s || '').replace(/[^0-9+]/g, ''); }
export function waNumber(s) {
  let d = String(s || '').replace(/[^0-9]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '49' + d.slice(1);
  return d;
}
