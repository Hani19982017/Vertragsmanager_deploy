/**
 * Per-provider adapter for energy suppliers that offer a partner API.
 * Template for "adding a provider is a new file, not a change to any
 * screen": copy this file, set the kind, implement fetchDocuments /
 * fetchPortfolio against the supplier's API, register it in ../index.js.
 */
const BaseAdapter = require('../base-adapter');
const S = require('../sandbox');

class ProviderDirectAdapter extends BaseAdapter {
  constructor() {
    super({
      kind: 'provider-direct', name: 'Anbieter-Direktanbindung', sector: 'energy',
      description: 'Partnerportal eines Energieversorgers: Auftragsbestätigungen und Vertragsstände.',
      requires: ['provider_name', 'api_url', 'partner_id'], secretFields: ['api_key'],
      commercial: 'Partnervertrag mit dem jeweiligen Versorger.'
    });
  }
  listCapabilities() { return ['documents', 'portfolio']; }

  async fetchDocuments(_since, _config, ctx) {
    if (ctx.sandbox) return S.documents(this.kind).slice(1);
    throw new Error('not_implemented');
  }
  async fetchPortfolio(_since, _config, ctx) {
    if (ctx.sandbox) return [];
    throw new Error('not_implemented');
  }
}

module.exports = { ProviderDirectAdapter };
