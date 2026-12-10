/**
 * Energy tariff comparison API — enables quoting inside the product.
 * Live use needs an API contract with a comparison provider.
 */
const https = require('https');
const BaseAdapter = require('../base-adapter');
const S = require('../sandbox');

function post(url, key, body) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (_) { return reject(new Error('bad_endpoint')); }
    if (u.protocol !== 'https:') return reject(new Error('https_required'));
    const data = Buffer.from(JSON.stringify(body || {}));
    const req = https.request(u, { method: 'POST', timeout: 15000, headers: {
      'Content-Type': 'application/json', 'Content-Length': data.length, Accept: 'application/json',
      Authorization: 'Bearer ' + key } }, (res) => {
      const ch = []; res.on('data', c => ch.push(c));
      res.on('end', () => {
        if (res.statusCode === 401 || res.statusCode === 403) return reject(new Error('auth_failed'));
        if (res.statusCode >= 400) return reject(new Error('http_' + res.statusCode));
        try { resolve(JSON.parse(Buffer.concat(ch).toString('utf8') || '{}')); } catch (_) { reject(new Error('bad_response')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(new Error(e.code === 'ENOTFOUND' ? 'host_not_found' : e.message)));
    req.write(data); req.end();
  });
}

class EnergyComparisonAdapter extends BaseAdapter {
  constructor() {
    super({
      kind: 'energy-comparison', name: 'Energie-Tarifvergleich', sector: 'energy',
      description: 'Strom- und Gastarife für eine Postleitzahl und einen Verbrauch vergleichen.',
      requires: ['api_url'], secretFields: ['api_key'],
      commercial: 'API-Vertrag mit einem Vergleichsanbieter.'
    });
  }
  listCapabilities() { return ['tariff']; }

  async testConnection(config, ctx) {
    if (ctx && ctx.sandbox) return { ok: true, message: 'sandbox' };
    if (!config || !config.api_url) return { ok: false, message: 'missing:api_url' };
    if (!ctx.secrets || !ctx.secrets.api_key) return { ok: false, message: 'missing:api_key' };
    try { await post(config.api_url, ctx.secrets.api_key, { ping: true }); return { ok: true, message: 'connected' }; }
    catch (e) { return { ok: false, message: e.message }; }
  }

  async quote(request, config, ctx) {
    if (ctx.sandbox) return S.quotes(request);
    const r = await post(config.api_url, ctx.secrets.api_key, {
      plz: request.postal_code, verbrauch: request.consumption_kwh,
      sparte: request.service_type === 'gas' ? 'gas' : 'strom'
    });
    return (r.tarife || r.items || []).map(t => ({
      provider_name: t.anbieter || t.provider, tariff_name: t.tarif || t.name,
      base_eur_month: t.grundpreisMonat, ct_per_kwh: t.arbeitspreisCt,
      est_eur_year: t.jahreskosten || t.total
    }));
  }
}

module.exports = { EnergyComparisonAdapter };
