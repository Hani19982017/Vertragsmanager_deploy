/**
 * Signed, short-lived download URLs for stored documents.
 * A token names the tenant, the document, the requesting user and an
 * expiry, and is signed with a key derived from JWT_SECRET. Files are only
 * ever served through such a token or through the authenticated API.
 */
const crypto = require('crypto');

function key() {
  return crypto.createHash('sha256').update('vm-files:' + (process.env.JWT_SECRET || '')).digest();
}

function sign(tenantId, docId, userId, ttlSeconds, disposition) {
  const exp = Math.floor(Date.now() / 1000) + (ttlSeconds || 300);
  const body = [tenantId, docId, userId || '', exp, disposition === 'attachment' ? 'a' : 'i'].join('|');
  const sig = crypto.createHmac('sha256', key()).update(body).digest('base64url');
  return Buffer.from(body).toString('base64url') + '.' + sig;
}

function verify(token) {
  const [b64, sig] = String(token || '').split('.');
  if (!b64 || !sig) return null;
  let body;
  try { body = Buffer.from(b64, 'base64url').toString('utf8'); } catch (_) { return null; }
  const expect = crypto.createHmac('sha256', key()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [tenantId, docId, userId, exp, d] = body.split('|');
  if (!exp || Number(exp) < Math.floor(Date.now() / 1000)) return null;
  return { tenantId, docId, userId: userId || null, disposition: d === 'a' ? 'attachment' : 'inline' };
}

/** Checks the first bytes of an upload against its declared type. */
function sniff(buf, mime) {
  if (!buf || buf.length < 4) return false;
  const hex = buf.subarray(0, 12).toString('hex');
  switch (mime) {
    case 'application/pdf': return buf.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'image/png': return hex.startsWith('89504e470d0a1a0a');
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/webp': return buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
                              buf.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'text/plain': return !buf.subarray(0, 4096).includes(0);
    case 'message/rfc822': return !buf.subarray(0, 4096).includes(0);
    default: return false;
  }
}

module.exports = { sign, verify, sniff };
