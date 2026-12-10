/**
 * BiPRO Norm 430 — documents (Maklerpost / Lieferungen) and portfolio data
 * (Bestandsdaten), fetched through a middleware gateway and mapped to the
 * product's normalised shapes.
 */
const BaseAdapter = require('../base-adapter');
const N = require('../normalize');
const S = require('../sandbox');
const client = require('./client');

// GDV "Sparte" codes → service types
const SPARTE = { '020': 'health', '040': 'liability', '050': 'kfz', '051': 'kfz', '052': 'kfz',
  '053': 'kfz', '054': 'kfz', '055': 'kfz', '070': 'legal', '130': 'home', '140': 'home' };
const KATEGORIE = { '1': 'contract', '2': 'confirmation', '3': 'rejection', '4': 'price_increase',
  '5': 'cancellation' };

function mapDocument(l) {
  const p = l.partner || {};
  return N.document({
    external_id: l.id || l.lieferungId, file_name: l.dateiname || l.fileName,
    mime_type: l.mimeType, doc_type: KATEGORIE[String(l.kategorie)] || 'other',
    provider_name: l.gesellschaft || l.versicherer, contract_number: l.vsnr || l.versicherungsscheinnummer,
    received_at: l.erstelltAm || l.datum, text: l.text || l.betreff,
    content_base64: l.inhaltBase64 || l.contentBase64,
    customer: { first_name: p.vorname, last_name: p.nachname, postal_code: p.plz, city: p.ort, birth_date: p.geburtsdatum }
  });
}

function mapContract(v) {
  const p = v.partner || {};
  return N.contract({
    external_id: v.id || v.vsnr, service_type: SPARTE[String(v.sparte).padStart(3, '0')] || 'other',
    provider_name: v.gesellschaft || v.versicherer, policy_number: v.vsnr, contract_number: v.vsnr,
    tariff_name: v.tarif, start_date: v.beginn, end_date: v.ablauf,
    notice_period_days: v.kuendigungsfristTage || (v.kuendigungsfristMonate ? v.kuendigungsfristMonate * 30 : null),
    status_text: v.status,
    customer: { first_name: p.vorname, last_name: p.nachname, email: p.email, phone: p.telefon,
      street: p.strasse, postal_code: p.plz, city: p.ort, birth_date: p.geburtsdatum }
  });
}

class Bipro430Adapter extends BaseAdapter {
  constructor() {
    super({
      kind: 'bipro-430', name: 'BiPRO 430', sector: 'insurance',
      description: 'Dokumente, Maklerpost und Bestandsdaten der Versicherer über einen BiPRO-Middleware-Dienst.',
      requires: ['endpoint_url', 'username', 'vermittlernummer'],
      secretFields: ['password', 'certificate_pfx_base64', 'certificate_password'],
      commercial: 'Vertrag mit einem BiPRO-Middleware-Anbieter und Maklererlaubnis (§ 34d GewO).'
    });
  }
  listCapabilities() { return ['documents', 'portfolio']; }

  async testConnection(config, ctx) {
    if (ctx && ctx.sandbox) return { ok: true, message: 'sandbox' };
    const base = await super.testConnection(config, ctx);
    if (base.message.startsWith('missing:')) return base;
    try { await client.request(config, ctx.secrets, 'GET', '/status'); return { ok: true, message: 'connected' }; }
    catch (e) { return { ok: false, message: e.message }; }
  }

  async fetchDocuments(since, config, ctx) {
    if (ctx.sandbox) return S.documents(this.kind);
    const r = await client.request(config, ctx.secrets, 'GET',
      '/norm430/lieferungen' + (since ? '?seit=' + encodeURIComponent(since) : ''));
    return (r.lieferungen || r.items || []).map(mapDocument);
  }

  async fetchPortfolio(since, config, ctx) {
    if (ctx.sandbox) return S.portfolio(this.kind);
    const r = await client.request(config, ctx.secrets, 'GET',
      '/norm430/bestand' + (since ? '?seit=' + encodeURIComponent(since) : ''));
    return (r.vertraege || r.items || []).map(mapContract);
  }

  async parseWebhook(payload) {
    return {
      documents: (payload.lieferungen || []).map(mapDocument),
      contracts: (payload.vertraege || []).map(mapContract)
    };
  }
}

module.exports = { Bipro430Adapter, mapDocument, mapContract };
