/**
 * The interface every provider adapter implements (specification 7.1).
 *
 * The application never calls a provider directly. It asks the registry
 * (./index.js) for an adapter and calls these methods. Everything an
 * adapter returns is already in the product's normalised shape
 * (./normalize.js) — a BiPRO document and an energy portal PDF become the
 * same `document` object before they touch the database.
 *
 * Sandbox mode: when ctx.sandbox is true an adapter must not write to any
 * live provider system. The default implementations below serve sample
 * data in sandbox mode so the whole pipeline can be exercised end to end.
 */
class BaseAdapter {
  constructor(meta) {
    this.kind = meta.kind;
    this.name = meta.name;
    this.description = meta.description || '';
    this.sector = meta.sector || null;
    this.requires = meta.requires || [];          // config fields a live connection needs
    this.secretFields = meta.secretFields || [];  // stored encrypted, never returned
    this.commercial = meta.commercial || null;    // what has to be agreed before going live
  }

  /** ['documents','portfolio','tariff','application'] */
  listCapabilities() { return []; }

  /** @returns {Promise<{ok:boolean, message:string}>} */
  async testConnection(config, ctx) {
    if (ctx && ctx.sandbox) return { ok: true, message: 'sandbox' };
    const missing = this.requires.filter(k => !config || !config[k]);
    if (missing.length) return { ok: false, message: 'missing:' + missing.join(',') };
    return { ok: false, message: 'not_implemented' };
  }

  /** @returns {Promise<NormalisedDocument[]>} */
  async fetchDocuments(_since, _config, _ctx) { return []; }

  /** @returns {Promise<NormalisedContract[]>} */
  async fetchPortfolio(_since, _config, _ctx) { return []; }

  /** @returns {Promise<TariffOffer[]>} */
  async quote(_request, _config, _ctx) { throw new Error('not_supported'); }

  /** @returns {Promise<{external_id:string, status:string}>} */
  async submitApplication(_payload, _config, _ctx) { throw new Error('not_supported'); }

  /** Webhook payloads pushed by the provider, mapped like a pull. */
  async parseWebhook(_payload, _config, _ctx) { return { documents: [], contracts: [] }; }

  describe() {
    return {
      kind: this.kind, name: this.name, description: this.description, sector: this.sector,
      capabilities: this.listCapabilities(), requires: this.requires,
      secretFields: this.secretFields, commercial: this.commercial
    };
  }
}

module.exports = BaseAdapter;
