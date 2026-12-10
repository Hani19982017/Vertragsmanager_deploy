/**
 * BiPRO transport (SOAP/REST, certificate handling).
 *
 * BiPRO is not implemented from scratch (specification 7.7): the product
 * talks to a German middleware vendor's REST gateway, which handles the
 * SOAP envelopes, the STS security token service and the insurers'
 * individual endpoints. This client only knows how to reach such a gateway
 * with a client certificate and credentials. Certificates are kept as
 * encrypted blobs in integrations.credentials_enc — never on disk.
 */
const https = require('https');
const { URL } = require('url');

function agentFor(secrets) {
  const opts = { keepAlive: false };
  if (secrets && secrets.certificate_pfx_base64) {
    opts.pfx = Buffer.from(secrets.certificate_pfx_base64, 'base64');
    if (secrets.certificate_password) opts.passphrase = secrets.certificate_password;
  }
  return new https.Agent(opts);
}

/** JSON request against the middleware gateway with a 20 s timeout. */
function request(config, secrets, method, path, body) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(path, config.endpoint_url); } catch (_) { return reject(new Error('bad_endpoint')); }
    if (url.protocol !== 'https:') return reject(new Error('https_required'));
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const auth = secrets && secrets.password
      ? 'Basic ' + Buffer.from((config.username || '') + ':' + secrets.password).toString('base64') : undefined;
    const req = https.request(url, {
      method, agent: agentFor(secrets), timeout: 20000,
      headers: Object.assign({ Accept: 'application/json' },
        payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {},
        auth ? { Authorization: auth } : {},
        config.vermittlernummer ? { 'X-Vermittlernummer': String(config.vermittlernummer) } : {})
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 401 || res.statusCode === 403) return reject(new Error('auth_failed'));
        if (res.statusCode >= 400) return reject(new Error('http_' + res.statusCode));
        try { resolve(text ? JSON.parse(text) : {}); } catch (_) { reject(new Error('bad_response')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(new Error(e.code === 'ENOTFOUND' ? 'host_not_found' : (e.message || 'network_error'))));
    if (payload) req.write(payload);
    req.end();
  });
}

module.exports = { request };
