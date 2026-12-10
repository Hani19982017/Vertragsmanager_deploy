/**
 * Inbound webhooks (specification 7.6): a signed endpoint per tenant and
 * integration. The raw payload is stored in webhook_events BEFORE any
 * processing, so nothing is lost on a parsing bug. Processing happens in
 * the background worker. Signature: header X-VM-Signature: sha256=<hex HMAC
 * of the raw body with the integration's webhook secret>.
 * Mounted with a raw body parser in server.js.
 */
const router = require('express').Router();
const crypto = require('crypto');
const { withTenant } = require('../db');
const W = require('../jobs/worker');
const { UUID } = require('../util');

router.post('/:tenant/:integration', async (req, res) => {
  const { tenant, integration } = req.params;
  if (!UUID.test(tenant) || !UUID.test(integration)) return res.status(404).json({ error: 'not_found' });
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (raw.length > 5 * 1024 * 1024) return res.status(413).json({ error: 'too_large' });
  try {
    const out = await withTenant(tenant, null, async (c) => {
      const integ = (await c.query('SELECT id, kind, webhook_secret FROM integrations WHERE id = $1', [integration])).rows[0];
      if (!integ) return null;
      const given = String(req.get('x-vm-signature') || '').replace(/^sha256=/, '');
      const expect = crypto.createHmac('sha256', integ.webhook_secret || '').update(raw).digest('hex');
      const valid = given.length === expect.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expect));
      let payload = null;
      try { payload = JSON.parse(raw.toString('utf8')); } catch (_) { payload = null; }
      const ev = (await c.query(
        `INSERT INTO webhook_events (tenant_id, integration_id, source, headers, payload, raw_body, signature_ok, error)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [integ.id, integ.kind, JSON.stringify({ 'content-type': req.get('content-type') || '', 'user-agent': req.get('user-agent') || '' }),
         payload ? JSON.stringify(payload) : null, raw.toString('utf8').slice(0, 1000000), valid,
         valid ? (payload ? null : 'invalid_json') : 'bad_signature'])).rows[0];
      if (valid && payload) await W.enqueue(c, tenant, 'webhook', ev.id, 0);
      return { valid, id: ev.id };
    });
    if (!out) return res.status(404).json({ error: 'not_found' });
    if (!out.valid) return res.status(401).json({ error: 'bad_signature' });
    res.status(202).json({ received: true, id: out.id });
  } catch (_) {
    res.status(404).json({ error: 'not_found' });
  }
});

module.exports = router;
