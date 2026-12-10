/**
 * Normalised shapes (specification 7.2).
 * Everything a provider returns is mapped into these objects before it
 * touches the database. Invalid values become null — the system never
 * invents a date.
 */
const SERVICES = ['electricity','gas','internet','mobile','kfz','health','liability','home','legal','other'];

const day = (v) => {
  if (!v) return null;
  const s = String(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) { const d = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); if (d) m = [null, d[3], d[2].padStart(2, '0'), d[1].padStart(2, '0')]; }
  if (!m) return null;
  const iso = m[1] + '-' + m[2] + '-' + m[3];
  const t = new Date(iso + 'T00:00:00Z');
  return isNaN(t) || t.toISOString().slice(0, 10) !== iso ? null : iso;
};
const txt = (v, n) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().slice(0, n || 200));
const num = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

/**
 * @typedef NormalisedCustomer
 * @property {string|null} first_name, last_name, email, phone, street, postal_code, city, birth_date
 */
function customer(x) {
  const c = x || {};
  return {
    first_name: txt(c.first_name, 80), last_name: txt(c.last_name, 80),
    email: txt(c.email, 160), phone: txt(c.phone, 40),
    street: txt(c.street, 160), postal_code: txt(c.postal_code, 10), city: txt(c.city, 80),
    birth_date: day(c.birth_date)
  };
}

/**
 * @typedef NormalisedContract
 */
function contract(x) {
  const c = x || {};
  return {
    external_id: txt(c.external_id, 120),
    service_type: SERVICES.includes(c.service_type) ? c.service_type : 'other',
    provider_name: txt(c.provider_name, 120),
    contract_number: txt(c.contract_number, 60),
    policy_number: txt(c.policy_number, 60),
    meter_number: txt(c.meter_number, 60),
    tariff_name: txt(c.tariff_name, 120),
    tariff_code: txt(c.tariff_code, 60),
    start_date: day(c.start_date),
    end_date: day(c.end_date),
    notice_period_days: num(c.notice_period_days),
    status_text: txt(c.status_text, 60),
    customer: customer(c.customer)
  };
}

/**
 * @typedef NormalisedDocument
 */
function document(x) {
  const d = x || {};
  return {
    external_id: txt(d.external_id, 120),
    file_name: txt(d.file_name, 200) || 'dokument.pdf',
    mime_type: txt(d.mime_type, 80) || 'application/pdf',
    doc_type: txt(d.doc_type, 40) || 'other',        // contract | confirmation | rejection | price_increase | cancellation | other
    provider_name: txt(d.provider_name, 120),
    contract_number: txt(d.contract_number, 60),
    received_at: day(d.received_at),
    text: txt(d.text, 200000),
    content_base64: d.content_base64 || null,
    customer: customer(d.customer)
  };
}

module.exports = { customer, contract, document, day };
