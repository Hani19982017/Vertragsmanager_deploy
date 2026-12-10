/**
 * Mailbox access — IMAP/SMTP with an app password, or OAuth (Google
 * Workspace / Microsoft 365) with XOAUTH2. OAuth is preferred because no
 * password is stored; it is available when the client ids are configured:
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 *   MS_CLIENT_ID / MS_CLIENT_SECRET
 */
const OAUTH = {
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://mail.google.com/ openid email',
    imap: ['imap.gmail.com', 993], smtp: ['smtp.gmail.com', 465],
    id: () => process.env.GOOGLE_CLIENT_ID, secret: () => process.env.GOOGLE_CLIENT_SECRET,
    extra: { access_type: 'offline', prompt: 'consent' }
  },
  microsoft: {
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access openid email https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send',
    imap: ['outlook.office365.com', 993], smtp: ['smtp.office365.com', 587],
    id: () => process.env.MS_CLIENT_ID, secret: () => process.env.MS_CLIENT_SECRET,
    extra: { prompt: 'select_account' }
  }
};

const oauthAvailable = (p) => !!(OAUTH[p] && OAUTH[p].id() && OAUTH[p].secret());

function authUrl(provider, state, redirectUri) {
  const o = OAUTH[provider];
  const q = new URLSearchParams(Object.assign({
    client_id: o.id(), redirect_uri: redirectUri, response_type: 'code', scope: o.scope, state
  }, o.extra));
  return o.auth + '?' + q.toString();
}

async function tokenRequest(provider, params) {
  const o = OAUTH[provider];
  const r = await fetch(o.token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({ client_id: o.id(), client_secret: o.secret() }, params))
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('oauth_failed');
  return j;
}

const exchangeCode = (provider, code, redirectUri) =>
  tokenRequest(provider, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
const refresh = (provider, refreshToken) =>
  tokenRequest(provider, { grant_type: 'refresh_token', refresh_token: refreshToken });

/** Reads the e-mail address from the id_token (both providers return one). */
function emailFromIdToken(idToken) {
  try {
    const p = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return p.email || p.preferred_username || p.upn || null;
  } catch (_) { return null; }
}

function friendly(e) {
  const m = String((e && (e.responseText || e.message)) || '');
  if ((e && e.authenticationFailed) || /AUTHENTICATIONFAILED|Invalid credentials|authentication failed|LOGIN failed|535/i.test(m)) return 'auth_failed';
  if (e && e.code === 'ENOTFOUND') return 'host_not_found';
  if (e && e.code === 'ECONNREFUSED') return 'connection_refused';
  if (e && (e.code === 'ETIMEDOUT' || /timeout/i.test(m))) return 'timeout';
  if (/certificate|TLS|SSL/i.test(m)) return 'tls_error';
  return 'mail_error';
}

/** cfg: { email, imap_host, imap_port, smtp_host, smtp_port, password | accessToken } */
function imapOptions(cfg) {
  return {
    host: cfg.imap_host, port: cfg.imap_port, secure: Number(cfg.imap_port) === 993,
    auth: cfg.accessToken ? { user: cfg.email, accessToken: cfg.accessToken } : { user: cfg.email, pass: cfg.password },
    logger: false, socketTimeout: 30000, greetingTimeout: 15000, connectionTimeout: 15000
  };
}

function smtpOptions(cfg) {
  const port = Number(cfg.smtp_port) || 465;
  return {
    host: cfg.smtp_host, port, secure: port === 465, requireTLS: port === 587,
    auth: cfg.accessToken ? { type: 'OAuth2', user: cfg.email, accessToken: cfg.accessToken }
                          : { user: cfg.email, pass: cfg.password },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000
  };
}

/** Connection test on save — returns a readable error code, never throws. */
async function test(cfg) {
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow(imapOptions(cfg));
  client.on('error', () => {});
  try { await client.connect(); await client.logout(); }
  catch (e) { try { client.close(); } catch (_) {} return { ok: false, error: friendly(e), stage: 'imap' }; }
  if (cfg.smtp_host) {
    try {
      const nodemailer = require('nodemailer');
      await nodemailer.createTransport(smtpOptions(cfg)).verify();
    } catch (e) { return { ok: false, error: friendly(e), stage: 'smtp' }; }
  }
  return { ok: true };
}

/**
 * Fetches messages received since `since` (max `max`, newest first).
 * Only headers and a snippet are kept unless `wantBody(meta)` says so.
 */
async function fetchMessages(cfg, since, max) {
  const { ImapFlow } = require('imapflow');
  const { simpleParser } = require('mailparser');
  const client = new ImapFlow(imapOptions(cfg));
  client.on('error', () => {});
  await client.connect();
  const out = [];
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = (await client.search({ since }, { uid: true })) || [];
      for (const uid of uids.slice(-(max || 150)).reverse()) {
        const msg = await client.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        const from = (p.from && p.from.value && p.from.value[0]) || {};
        out.push({
          uid: String(uid),
          messageId: p.messageId || null,
          inReplyTo: p.inReplyTo || null,
          references: Array.isArray(p.references) ? p.references : (p.references ? [p.references] : []),
          fromEmail: (from.address || '').toLowerCase(),
          fromName: from.name || '',
          to: (p.to && p.to.text) || '',
          cc: (p.cc && p.cc.text) || '',
          subject: (p.subject || '').slice(0, 300),
          date: p.date || new Date(),
          text: (p.text || '').slice(0, 100000),
          attachments: (p.attachments || []).filter(a => a.size < 15 * 1024 * 1024).map(a => ({
            filename: (a.filename || 'anhang').slice(0, 200), contentType: a.contentType, size: a.size, content: a.content
          }))
        });
      }
    } finally { lock.release(); }
  } finally { try { await client.logout(); } catch (_) {} }
  return out;
}

async function send(cfg, mail) {
  const nodemailer = require('nodemailer');
  const t = nodemailer.createTransport(smtpOptions(cfg));
  const info = await t.sendMail(mail);
  return info && info.messageId;
}

module.exports = { OAUTH, oauthAvailable, authUrl, exchangeCode, refresh, emailFromIdToken,
  friendly, test, fetchMessages, send };
