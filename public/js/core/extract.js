/*
 * Document text extraction (spec 5.4): PDF text layer first, OCR fallback
 * for scans and photos, then German contract patterns. Every field carries a
 * confidence; the form leaves low-confidence fields empty (outlined orange)
 * and offers the candidate as a suggestion instead of guessing.
 */
const PDFJS = '/vendor/pdfjs/pdf.min.js';
const PDFJS_WORKER = '/vendor/pdfjs/pdf.worker.min.js';
const TESS = '/vendor/tesseract/tesseract.min.js';
export const LOW = 0.7;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector('script[src="' + src + '"]')) return res();
    const s = document.createElement('script');
    s.src = src; s.async = true; if (/^https:/.test(src)) s.crossOrigin = 'anonymous';
    s.onload = () => res(); s.onerror = () => rej(new Error('script_load_failed'));
    document.head.appendChild(s);
  });
}

async function pdfText(file, onProgress) {
  await loadScript(PDFJS);
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  const n = Math.min(pdf.numPages, 8);
  for (let i = 1; i <= n; i++) {
    const p = await pdf.getPage(i);
    const tc = await p.getTextContent();
    let line = '', lastY = null, out = [];
    for (const it of tc.items) {
      const y = it.transform ? Math.round(it.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) { out.push(line); line = ''; }
      line += (line && !line.endsWith(' ') ? ' ' : '') + it.str;
      lastY = y;
    }
    out.push(line);
    pages.push(out.join('\n'));
    if (onProgress) onProgress(i / n);
  }
  return { text: pages.join('\n\n'), pdf, pages: pdf.numPages };
}

async function ocrImage(source, onProgress) {
  await loadScript(TESS);
  const T = window.Tesseract;
  // worker from this server; the OCR engine and German language data come from the library's default CDNs
  const r = await T.recognize(source, 'deu', {
    workerPath: location.origin + '/vendor/tesseract/worker.min.js',
    logger: (m) => { if (onProgress && m.status === 'recognizing text') onProgress(m.progress); }
  });
  return r.data.text || '';
}

async function ocrPdf(pdf, onProgress) {
  const out = [];
  const n = Math.min(pdf.numPages, 3);
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.push(await ocrImage(c, (p) => onProgress && onProgress((i - 1 + p) / n)));
  }
  return out.join('\n\n');
}

/** Returns { text, method: 'pdf'|'ocr'|'text', pages }. opts.ocr === false skips the OCR fallback. */
export async function extractText(file, onProgress, opts) {
  const allowOcr = !(opts && opts.ocr === false);
  const name = (file.name || '').toLowerCase();
  const type = file.type || '';
  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    const r = await pdfText(file, (p) => onProgress && onProgress('pdf', p));
    if (r.text.replace(/\s+/g, '').length >= 80 || !allowOcr) return { text: r.text, method: 'pdf', pages: r.pages };
    // a scan: no usable text layer → OCR
    const text = await ocrPdf(r.pdf, (p) => onProgress && onProgress('ocr', p));
    return { text, method: 'ocr', pages: r.pages };
  }
  if (/^image\//.test(type) || /\.(png|jpe?g|webp)$/.test(name)) {
    if (!allowOcr) return { text: '', method: 'none', pages: 1 };
    return { text: await ocrImage(file, (p) => onProgress && onProgress('ocr', p)), method: 'ocr', pages: 1 };
  }
  return { text: await file.text(), method: 'text', pages: 1 };
}

// ---------------------------------------------------------------------------
// German contract patterns
// ---------------------------------------------------------------------------
const DATE = String.raw`(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{2,4})`;
const MONTHS = { januar: 1, jan: 1, februar: 2, feb: 2, märz: 3, maerz: 3, mär: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6,
  juli: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };

function toIso(d, m, y) {
  let yy = parseInt(y, 10); if (yy < 100) yy += 2000;
  const mm = parseInt(m, 10), dd = parseInt(d, 10);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yy < 1950 || yy > 2100) return null;
  const s = yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  const t = new Date(s + 'T12:00:00Z');
  return t.toISOString().slice(0, 10) === s ? s : null;
}
function anyDate(s) {
  if (!s) return null;
  let m = s.match(new RegExp(DATE));
  if (m) return toIso(m[1], m[2], m[3]);
  m = s.match(/(\d{1,2})\.?\s+(januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+(\d{4})/i);
  if (m) return toIso(m[1], MONTHS[m[2].toLowerCase()], m[3]);
  m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? toIso(m[3], m[2], m[1]) : null;
}
/** Value following one of the labels (same line, within a short distance). */
function labeled(text, labels, valueRx, maxGap) {
  for (const l of labels) {
    const rx = new RegExp('(?:' + l + ')[^\\n:]{0,' + (maxGap || 28) + '}[:\\s]\\s*(' + valueRx + ')', 'i');
    const m = text.match(rx);
    if (m) return m[1].trim();
  }
  return null;
}
function noticeDays(s) {
  if (!s) return null;
  const t = s.toLowerCase();
  const m = t.match(/(\d{1,3})\s*(wochen|woche|monate|monat|tage|tag|werktage)/);
  if (m) { const n = parseInt(m[1], 10); return /woch/.test(m[2]) ? n * 7 : /monat/.test(m[2]) ? n * 30 : n; }
  const words = { ein: 1, einen: 1, eine: 1, zwei: 2, drei: 3, vier: 4, sechs: 6, acht: 8, zwölf: 12 };
  const w = t.match(/(ein|einen|eine|zwei|drei|vier|sechs|acht|zwölf)\s*(wochen|woche|monate|monat)/);
  if (w) { const n = words[w[1]]; return /woch/.test(w[2]) ? n * 7 : n * 30; }
  return null;
}

const SERVICE_RX = [
  ['electricity', /\b(strom|ökostrom|elektrizität|stromliefer|kwh|zählpunkt)/i],
  ['gas', /\b(erdgas|gasliefer|gastarif|gasvertrag)\b|\bgas\b/i],
  ['internet', /\b(internet|dsl|vdsl|glasfaser|breitband|festnetz|kabelanschluss|mbit)/i],
  ['mobile', /\b(mobilfunk|handyvertrag|sim-karte|smartphone-tarif|prepaid|allnet)/i],
  ['kfz', /\b(kfz|kraftfahrzeug|autoversicherung|teilkasko|vollkasko|fahrzeug)/i],
  ['health', /\b(krankenversicherung|krankenzusatz|zahnzusatz|pkv)\b/i],
  ['liability', /\b(haftpflicht|privathaftpflicht|phv)\b/i],
  ['home', /\b(hausrat|wohngebäude|gebäudeversicherung)/i],
  ['legal', /\b(rechtsschutz)/i]
];

/**
 * parse(text, providers) → { fields: { key: { value, confidence } }, services: [...] }
 * providers: [{ name, service_type, default_notice_days }]
 */
export function parse(rawText, providers, opts) {
  const ocr = opts && opts.method === 'ocr';
  const k = ocr ? 0.85 : 1;
  const text = String(rawText || '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ');
  const f = {};
  const set = (key, value, conf) => { if (value !== null && value !== undefined && value !== '' && (!f[key] || f[key].confidence < conf * k)) f[key] = { value, confidence: Math.round(conf * k * 100) / 100 }; };

  // numbers
  set('contract_number', labeled(text, ['Vertragsnummer', 'Vertrags-?Nr\\.?', 'Vertragskonto(?:nummer)?', 'Kundennummer', 'Kunden-?Nr\\.?', 'Auftragsnummer'], '[A-Z0-9][A-Z0-9\\-\\/\\. ]{3,24}[A-Z0-9]'), 0.85);
  set('policy_number', labeled(text, ['Versicherungsschein(?:-?nummer|-?Nr\\.?)?', 'Policen-?(?:nummer|Nr\\.?)', 'VS-?Nr\\.?'], '[A-Z0-9][A-Z0-9\\-\\/\\. ]{3,24}[A-Z0-9]'), 0.85);
  set('meter_number', labeled(text, ['Zählernummer', 'Zähler-?Nr\\.?', 'Zählpunkt(?:bezeichnung)?'], '[A-Z0-9][A-Z0-9\\-\\. ]{4,32}[A-Z0-9]'), 0.9);
  set('tariff_name', labeled(text, ['Tarif(?:name|bezeichnung)?', 'Produkt'], '[^\\n]{3,60}', 6), 0.75);

  // dates
  set('start_date', anyDate(labeled(text, ['Vertragsbeginn', 'Lieferbeginn', 'Versicherungsbeginn', 'Beginn der Belieferung', 'Vertragsstart', 'Beginn'], '[^\\n]{6,30}')), 0.9);
  set('end_date', anyDate(labeled(text, ['Vertragsende', 'Laufzeitende', 'Ende der Laufzeit', 'Ablauf(?:datum)?', 'Vertragsablauf', 'endet am', 'Ende'], '[^\\n]{6,30}')), 0.9);
  set('signed_date', anyDate(labeled(text, ['Datum der Unterschrift', 'unterschrieben am', 'Abschlussdatum', 'Antragsdatum'], '[^\\n]{6,30}')), 0.75);
  const dur = text.match(/(?:Mindest)?(?:vertrags)?laufzeit[^\d\n]{0,30}(\d{1,2})\s*Monat/i);
  if (dur) set('duration_months', parseInt(dur[1], 10), 0.85);
  else { const y = text.match(/(?:Mindest)?(?:vertrags)?laufzeit[^\d\n]{0,30}(\d)\s*Jahr/i); if (y) set('duration_months', parseInt(y[1], 10) * 12, 0.8); }
  if (!f.end_date && f.start_date && f.duration_months) {
    const d = new Date(f.start_date.value + 'T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + f.duration_months.value); d.setUTCDate(d.getUTCDate() - 1);
    set('end_date', d.toISOString().slice(0, 10), 0.6);           // derived — offered, not filled
  }
  const kf = labeled(text, ['Kündigungsfrist', 'Kuendigungsfrist', 'Kündigung (?:ist )?(?:mit einer Frist )?von'], '[^\\n]{2,60}', 12);
  set('notice_period_days', noticeDays(kf), 0.85);

  // service type(s)
  const services = [];
  for (const [s, rx] of SERVICE_RX) if (rx.test(text)) services.push(s);
  if (services.length) set('service_type', services[0], services.length === 1 ? 0.8 : 0.72);

  // provider from the directory
  const found = [];
  for (const p of providers || []) {
    const nm = String(p.name || '').trim();
    if (nm.length < 2) continue;
    const rx = new RegExp('(^|[^A-Za-zÄÖÜäöü])' + nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '($|[^A-Za-zÄÖÜäöü])', 'i');
    if (rx.test(text)) found.push(p);
  }
  if (found.length) {
    const best = found.sort((a, b) => b.name.length - a.name.length)[0];
    set('provider_name', best.name, found.length === 1 ? 0.88 : 0.66);
    if (!f.service_type && best.service_type) set('service_type', best.service_type, 0.68);
    if (!f.notice_period_days && best.default_notice_days) set('notice_period_days', best.default_notice_days, 0.6);
  }

  // the customer
  const nm = text.match(/\b(Herrn?|Frau)\s+(?:Dr\.\s+)?([A-ZÄÖÜ][a-zäöüß\-]+)\s+([A-ZÄÖÜ][a-zäöüß\-]+(?:-[A-ZÄÖÜ][a-zäöüß]+)?)/);
  if (nm) {
    set('salutation', nm[1].startsWith('Herr') ? 'Herr' : 'Frau', 0.8);
    set('first_name', nm[2], 0.76); set('last_name', nm[3], 0.76);
  }
  const street = text.match(/([A-ZÄÖÜ][A-Za-zäöüß\-\.]*(?:stra(?:ß|ss)e|str\.|weg|allee|platz|gasse|ring|damm|ufer|chaussee|steig|pfad))\s+(\d{1,4}\s?[a-zA-Z]?)\b/);
  if (street) set('street', (street[1] + ' ' + street[2]).replace(/\s+/g, ' ').trim(), 0.72);
  const pc = text.match(/\b(\d{5})\s+([A-ZÄÖÜ][A-Za-zäöüß\-\.]+(?:\s(?:an der|am|im|in der)?\s?[A-ZÄÖÜ][A-Za-zäöüß\-\.]+)?)/);
  if (pc) { set('postal_code', pc[1], 0.8); set('city', pc[2].trim(), 0.75); }
  const providerDomains = (providers || []).flatMap(p => p.domains || []);
  const emails = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])
    .filter(e => !providerDomains.some(d => e.toLowerCase().endsWith('@' + d) || e.toLowerCase().endsWith('.' + d)))
    .filter(e => !/^(service|kundenservice|info|kontakt|noreply|no-reply|support)@/i.test(e));
  if (emails.length === 1) set('email', emails[0], 0.72);
  const ph = labeled(text, ['Telefon(?:nummer)?', 'Tel\\.?', 'Mobil(?:nummer)?', 'Handy'], '(?:\\+49|0049|0)[\\d\\s\\/\\-()]{6,18}\\d', 10);
  if (ph) set('phone', ph.replace(/\s+/g, ' ').trim(), 0.66);
  const bd = labeled(text, ['Geburtsdatum', 'geb\\.(?: am)?'], '[^\\n]{6,20}', 6);
  if (bd) set('birth_date', anyDate(bd), 0.8);

  return { fields: f, services };
}
