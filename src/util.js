function ok(res, data) { res.json(data === undefined ? { ok: true } : data); }
function fail(res, code, msg, extra) { res.status(code).json(Object.assign({ error: msg }, extra || {})); }

function asyncH(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.extra = extra; }
}
const bad = (code, extra) => new HttpError(400, code, extra);
const notFound = () => new HttpError(404, 'not_found');
const forbidden = (code) => new HttpError(403, code || 'forbidden');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERVICES = ['electricity','gas','internet','mobile','kfz','health','liability','home','legal','other'];
const SECTOR_OF = { electricity: 'energy', gas: 'energy', internet: 'telecom', mobile: 'telecom',
  kfz: 'insurance', health: 'insurance', liability: 'insurance', home: 'insurance', legal: 'insurance', other: null };
const SECTORS = ['energy', 'telecom', 'insurance'];
const SUBMISSION = ['submitted','review','confirmed','rejected'];
const OUTCOMES = ['renewed','refused','postponed','no_answer'];
const CHANNELS = ['whatsapp','email','phone','letter'];
const OPEN_STATUSES = ['active','renewal_due','contacted'];

function str(v, max) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return max ? s.slice(0, max) : s;
}
function int(v, def) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : (def === undefined ? null : def);
}
function date(v) {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  return isNaN(d) || d.toISOString().slice(0, 10) !== s ? null : s;
}
function bool(v) { return v === true || v === 'true' || v === 1 || v === '1' || v === 'on'; }
function uuid(v) { return typeof v === 'string' && UUID.test(v) ? v : null; }
function uuids(v) { return (Array.isArray(v) ? v : []).filter(x => UUID.test(String(x))).slice(0, 10000); }
function clamp(n, lo, hi) { return Math.min(Math.max(n, lo), hi); }
function csvCell(v) {
  let s = String(v === null || v === undefined ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;           // spreadsheet formula injection
  return '"' + s.replace(/"/g, '""') + '"';
}
function toCsv(head, rows) {
  return '﻿' + [head.map(csvCell).join(';'), ...rows.map(r => r.map(csvCell).join(';'))].join('\r\n');
}
function isoDay(d) { return new Date(d).toISOString().slice(0, 10); }

/** Validates :id route params so a malformed id becomes a 404, not a database error. */
function idParam(router) {
  router.param('id', (req, res, next, id) => (UUID.test(id) ? next() : res.status(404).json({ error: 'not_found' })));
}

module.exports = {
  ok, fail, asyncH, HttpError, bad, notFound, forbidden,
  EMAIL, UUID, SERVICES, SECTOR_OF, SECTORS, SUBMISSION, OUTCOMES, CHANNELS, OPEN_STATUSES,
  str, int, date, bool, uuid, uuids, clamp, csvCell, toCsv, isoDay, idParam
};
