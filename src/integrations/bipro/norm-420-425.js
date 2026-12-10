/**
 * BiPRO Norm 420 / 425 (TAA) — tariff, offer, application for insurance.
 * The step that turns the product into a platform. Live use needs a
 * middleware contract and a broker licence; sandbox mode answers with
 * sample offers so the flow can be built and tested.
 */
const BaseAdapter = require('../base-adapter');
const client = require('./client');

class BiproTaaAdapter extends BaseAdapter {
  constructor() {
    super({
      kind: 'bipro-taa', name: 'BiPRO 420/425 (TAA)', sector: 'insurance',
      description: 'Tarifierung, Angebot und Antrag direkt beim Versicherer.',
      requires: ['endpoint_url', 'username', 'vermittlernummer'],
      secretFields: ['password', 'certificate_pfx_base64', 'certificate_password'],
      commercial: 'Middleware-Vertrag, Courtagezusage des Versicherers und Maklererlaubnis.'
    });
  }
  listCapabilities() { return ['tariff', 'application']; }

  async testConnection(config, ctx) {
    if (ctx && ctx.sandbox) return { ok: true, message: 'sandbox' };
    const base = await super.testConnection(config, ctx);
    if (base.message.startsWith('missing:')) return base;
    try { await client.request(config, ctx.secrets, 'GET', '/taa/status'); return { ok: true, message: 'connected' }; }
    catch (e) { return { ok: false, message: e.message }; }
  }

  async quote(request, config, ctx) {
    if (ctx.sandbox) {
      return [
        { provider_name: 'Allianz', tariff_name: 'Privathaftpflicht Smart', premium_eur_year: 62.4, sandbox: true },
        { provider_name: 'HUK-COBURG', tariff_name: 'PHV Plus', premium_eur_year: 55.9, sandbox: true }
      ];
    }
    const r = await client.request(config, ctx.secrets, 'POST', '/taa/tarifierung', request);
    return r.angebote || r.items || [];
  }

  async submitApplication(payload, config, ctx) {
    if (ctx.sandbox) return { external_id: 'SBX-' + Date.now(), status: 'submitted', sandbox: true };
    const r = await client.request(config, ctx.secrets, 'POST', '/taa/antrag', payload);
    return { external_id: r.antragsId || r.id, status: r.status || 'submitted' };
  }
}

module.exports = { BiproTaaAdapter };
