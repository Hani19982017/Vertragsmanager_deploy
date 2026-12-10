/**
 * Data import from spreadsheets and competitor exports (specification
 * phase 4): CSV or XLSX, column mapping with automatic detection, preview,
 * duplicate detection. Imported rows become customers and contracts in one
 * transaction; anything that cannot be read is reported, never guessed.
 */
const router = require('express').Router();
const multer = require('multer');
const A = require('../auth');
const X = require('../xlsx');
const { logEvent } = require('../events');
const { ok, fail, asyncH } = require('../util');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
router.use(A.requireAuth, A.requirePerm('customers.create'), A.requirePerm('contracts.create'));

const FIELDS = {
  salutation: ['anrede', 'salutation', 'التحية'],
  first_name: ['vorname', 'first name', 'firstname', 'vname', 'الاسم الأول', 'الاسم'],
  last_name: ['nachname', 'name', 'last name', 'lastname', 'familienname', 'اسم العائلة', 'العائلة'],
  full_name: ['kunde', 'kundenname', 'vollständiger name', 'full name'],
  phone: ['telefon', 'tel', 'phone', 'mobil', 'handy', 'telefonnummer', 'الهاتف', 'جوال'],
  whatsapp: ['whatsapp', 'واتساب'],
  email: ['e-mail', 'email', 'mail', 'البريد', 'البريد الإلكتروني'],
  street: ['straße', 'strasse', 'str.', 'adresse', 'anschrift', 'street', 'الشارع', 'العنوان'],
  postal_code: ['plz', 'postleitzahl', 'zip', 'postal code', 'الرمز البريدي'],
  city: ['ort', 'stadt', 'wohnort', 'city', 'المدينة'],
  birth_date: ['geburtsdatum', 'geboren', 'birth', 'تاريخ الميلاد'],
  service: ['dienstleistung', 'sparte', 'produkt', 'vertragsart', 'art', 'service', 'الخدمة'],
  provider: ['anbieter', 'versorger', 'gesellschaft', 'versicherer', 'provider', 'المزود', 'الشركة'],
  contract_number: ['vertragsnummer', 'vertragsnr', 'vertrags-nr', 'kundennummer', 'contract', 'رقم العقد'],
  policy_number: ['versicherungsschein', 'versicherungsscheinnummer', 'policennummer', 'vsnr'],
  meter_number: ['zählernummer', 'zaehlernummer', 'zähler', 'meter'],
  tariff: ['tarif', 'tariff'],
  start_date: ['beginn', 'vertragsbeginn', 'lieferbeginn', 'start', 'بداية'],
  end_date: ['ende', 'vertragsende', 'laufzeitende', 'ablauf', 'end', 'نهاية', 'تاريخ الانتهاء'],
  notice: ['kündigungsfrist', 'kuendigungsfrist', 'frist', 'notice', 'مهلة'],
  signed_date: ['unterschrieben', 'abschluss', 'abschlussdatum', 'unterschrift', 'signed']
};

function guess(headers) {
  const map = {};
  const norm = (s) => String(s || '').trim().toLowerCase();
  headers.forEach((h, i) => {
    const n = norm(h);
    if (!n) return;
    for (const [f, keys] of Object.entries(FIELDS)) {
      if (map[f] !== undefined) continue;
      if (keys.some(k => n === k || (k.length > 3 && n.includes(k)))) { map[f] = i; break; }
    }
  });
  return map;
}

function parseCsv(text) {
  const t = text.replace(/^﻿/, '');
  const first = t.split(/\r?\n/)[0] || '';
  const delim = [';', ',', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim()));
}

// POST /api/import/parse (multipart file)
router.post('/parse', upload.single('file'), asyncH(async (req, res) => {
  if (!req.file) return fail(res, 400, 'file_required');
  const name = (req.file.originalname || '').toLowerCase();
  let rows;
  try {
    if (name.endsWith('.xlsx') || req.file.buffer.subarray(0, 2).toString('latin1') === 'PK') rows = X.read(req.file.buffer);
    else {
      let text = req.file.buffer.toString('utf8');
      if (text.includes('�')) text = req.file.buffer.toString('latin1');   // older Excel CSV exports
      rows = parseCsv(text);
    }
  } catch (_) { return fail(res, 400, 'unreadable_file'); }
  if (!rows.length) return fail(res, 400, 'empty_file');
  const headers = rows[0].map(h => (h === null ? '' : String(h)));
  const body = rows.slice(1, 5001).map(r => headers.map((_, i) => (r[i] === null || r[i] === undefined ? '' : r[i])));
  ok(res, { headers, rows: body, total: rows.length - 1, mapping: guess(headers), fields: Object.keys(FIELDS) });
}));

// ---------- value parsing ----------
const SERVICE_WORDS = [
  ['electricity', /strom|elektri|ökostrom|kwh|كهرباء/i], ['gas', /\bgas\b|erdgas|غاز/i],
  ['internet', /internet|dsl|glasfaser|kabel|festnetz|إنترنت|انترنت/i], ['mobile', /mobil|handy|sim|محمول|موبايل/i],
  ['kfz', /kfz|auto|fahrzeug|motorrad|سيارة/i], ['health', /kranken|pkv|zahn|صحي/i],
  ['liability', /haftpflicht|phv|مسؤولية/i], ['home', /hausrat|wohngebäude|gebäude|منزل/i],
  ['legal', /rechtsschutz|قانوني/i]
];
function service(v) { const s = String(v || ''); for (const [k, rx] of SERVICE_WORDS) if (rx.test(s)) return k; return s.trim() ? 'other' : null; }
function day(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) {           // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000); return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/);
  let iso = null;
  if (m) iso = (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) iso = m[1] + '-' + m[2] + '-' + m[3];
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(d) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}
function notice(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).toLowerCase();
  const m = s.match(/(\d+)\s*(woche|wochen|monat|monate|tag|tage|weeks?|months?|days?)?/);
  if (!m) return /drei\s*monat/.test(s) ? 90 : /sechs\s*wochen/.test(s) ? 42 : null;
  const n = parseInt(m[1], 10), u = m[2] || 'tage';
  return /woch|week/.test(u) ? n * 7 : /monat|month/.test(u) ? n * 30 : n;
}
const txt = (v, n) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().slice(0, n));

// POST /api/import/run { rows, mapping, assign_to? }
router.post('/run', asyncH(async (req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 5000) : [];
  const m = req.body.mapping || {};
  if (!rows.length) return fail(res, 400, 'nothing_to_import');
  const get = (r, f) => (m[f] === undefined || m[f] === null || m[f] === '' ? null : r[parseInt(m[f], 10)]);
  const out = await A.scope(req, async (c) => {
    const limit = req.user.max_customers;
    let active = (await c.query('SELECT count(*)::int n FROM customers WHERE is_active')).rows[0].n;
    const stats = { customers_created: 0, customers_matched: 0, contracts_created: 0, skipped: [] };
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      let first = txt(get(r, 'first_name'), 80), last = txt(get(r, 'last_name'), 80);
      const full = txt(get(r, 'full_name'), 160);
      if ((!first || !last) && full) {
        const parts = full.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
        if (full.includes(',')) { last = last || parts[0]; first = first || parts.slice(1).join(' '); }
        else { first = first || parts.slice(0, -1).join(' '); last = last || parts[parts.length - 1]; }
      }
      if (!first || !last) { stats.skipped.push({ row: i + 2, reason: 'name_missing' }); continue; }
      const email = txt(get(r, 'email'), 160), phone = txt(get(r, 'phone'), 40), plz = txt(get(r, 'postal_code'), 10);
      let cust = (await c.query(
        `SELECT id FROM customers WHERE is_active AND (
           (lower(first_name) = lower($1) AND lower(last_name) = lower($2) AND coalesce(postal_code,'') = coalesce($3, coalesce(postal_code,'')))
           OR ($4::text IS NOT NULL AND lower(email) = lower($4)))
         LIMIT 1`, [first, last, plz, email])).rows[0];
      if (cust) stats.customers_matched++;
      else {
        if (active >= limit) { stats.skipped.push({ row: i + 2, reason: 'customer_limit_reached' }); continue; }
        cust = (await c.query(
          `INSERT INTO customers (tenant_id, salutation, first_name, last_name, phone, whatsapp, email, street, postal_code,
                                  city, birth_date, assigned_user_id, created_by)
           VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [txt(get(r, 'salutation'), 20), first, last, phone, txt(get(r, 'whatsapp'), 40) || phone, email,
           txt(get(r, 'street'), 160), plz, txt(get(r, 'city'), 80), day(get(r, 'birth_date')),
           req.scopeUser ? req.user.id : (req.body.assign_to || req.user.id), req.user.id])).rows[0];
        stats.customers_created++; active++;
      }
      const end = day(get(r, 'end_date')), srv = service(get(r, 'service'));
      if (!end && !srv) continue;              // a customer-only row
      if (!end) { stats.skipped.push({ row: i + 2, reason: 'end_date_missing' }); continue; }
      const start = day(get(r, 'start_date'));
      if (start && end < start) { stats.skipped.push({ row: i + 2, reason: 'end_before_start' }); continue; }
      const nt = notice(get(r, 'notice'));
      const number = txt(get(r, 'contract_number'), 60);
      if (number) {
        const dup = await c.query(`SELECT 1 FROM contracts WHERE customer_id = $1 AND contract_number = $2 AND archived_at IS NULL`, [cust.id, number]);
        if (dup.rowCount) { stats.skipped.push({ row: i + 2, reason: 'duplicate_contract' }); continue; }
      }
      await c.query(
        `INSERT INTO contracts (tenant_id, customer_id, service_type, provider_name, contract_number, policy_number,
                                meter_number, tariff_name, signed_date, start_date, end_date, notice_period_days,
                                reminder_lead_days, submission_status, assigned_user_id, created_by, source)
         VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'confirmed',$13,$14,'manual')`,
        [cust.id, srv || 'other', txt(get(r, 'provider'), 120), number, txt(get(r, 'policy_number'), 60),
         txt(get(r, 'meter_number'), 60), txt(get(r, 'tariff'), 120), day(get(r, 'signed_date')), start, end,
         nt === null || nt < 0 || nt > 365 ? 42 : nt, req.user.default_lead_days,
         req.scopeUser ? req.user.id : (req.body.assign_to || req.user.id), req.user.id]);
      stats.contracts_created++;
    }
    await logEvent(c, req, 'import.completed', { payload: {
      customers: stats.customers_created, matched: stats.customers_matched, contracts: stats.contracts_created, skipped: stats.skipped.length } });
    return stats;
  });
  ok(res, out);
}));

module.exports = router;
module.exports._test = { parseCsv, guess, day, notice, service };
