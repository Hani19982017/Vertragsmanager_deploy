/**
 * Shared team inbox (specification 5.5).
 *  - IMAP/SMTP with an app password, or OAuth (Google / Microsoft) when configured
 *  - connection test on save with a readable error
 *  - threads, read/unread, star, archive, assign with an internal note
 *  - reply / reply-all / forward with per-sender signature, sent folder
 *  - suggestions only: matched mail is classified and queued, never filed
 * Only mail with attachments or from known provider domains is parsed; full
 * bodies are kept for matched threads only, the rest keeps headers + snippet.
 */
const router = require('express').Router();
const jwt = require('jsonwebtoken');
const A = require('../auth');
const P = require('../permissions');
const S = require('../storage');
const IMAP = require('../integrations/mail/imap');
const { seal, open } = require('../crypto');
const { withTenant } = require('../db');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, int, uuid, bool, idParam, EMAIL } = require('../util');

const PRESETS = {
  Gmail:     ['imap.gmail.com', 993, 'smtp.gmail.com', 465],
  Outlook:   ['outlook.office365.com', 993, 'smtp.office365.com', 587],
  IONOS:     ['imap.ionos.de', 993, 'smtp.ionos.de', 465],
  Strato:    ['imap.strato.de', 993, 'smtp.strato.de', 465],
  Hostinger: ['imap.hostinger.com', 993, 'smtp.hostinger.com', 465],
  'GMX':     ['imap.gmx.net', 993, 'mail.gmx.net', 587],
  'WEB.DE':  ['imap.web.de', 993, 'smtp.web.de', 587],
  'T-Online':['secureimap.t-online.de', 993, 'securesmtp.t-online.de', 465]
};

// OAuth callback arrives without our cookie being guaranteed fresh: handled before the auth guard
router.get('/oauth/:provider/callback', asyncH(async (req, res) => {
  const provider = req.params.provider;
  let st;
  try { st = jwt.verify(String(req.query.state || ''), process.env.JWT_SECRET); } catch (_) { return res.redirect('/posteingang?mail=state_invalid'); }
  if (!IMAP.oauthAvailable(provider) || st.p !== provider || !req.query.code) return res.redirect('/posteingang?mail=oauth_failed');
  try {
    const redirect = (process.env.APP_URL || '') + '/api/inbox/oauth/' + provider + '/callback';
    const tok = await IMAP.exchangeCode(provider, String(req.query.code), redirect);
    const email = IMAP.emailFromIdToken(tok.id_token);
    if (!email || !tok.refresh_token) return res.redirect('/posteingang?mail=oauth_failed');
    const o = IMAP.OAUTH[provider];
    await withTenant(st.t, st.u, async (c) => {
      await c.query('DELETE FROM mail_accounts');
      await c.query(
        `INSERT INTO mail_accounts (tenant_id, email, imap_host, imap_port, smtp_host, smtp_port, provider,
                                    oauth_refresh_enc, oauth_access_enc, oauth_expires_at, is_default, user_id)
         VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(secs => $9::int), true, $10)`,
        [email, o.imap[0], o.imap[1], o.smtp[0], o.smtp[1], provider, seal(tok.refresh_token), seal(tok.access_token),
         Math.max(60, (tok.expires_in || 3600) - 120), st.u]);
      await c.query(`INSERT INTO sender_addresses (tenant_id, email, is_default)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, NOT EXISTS (SELECT 1 FROM sender_addresses))
                     ON CONFLICT DO NOTHING`, [email]);
    });
    res.redirect('/posteingang?mail=connected');
  } catch (_) { res.redirect('/posteingang?mail=oauth_failed'); }
}));

router.use(A.requireAuth);
idParam(router);
const inbox = A.requirePerm('inbox.access');
const manage = A.requirePerm('integrations.manage', 'settings.tenant');

router.get('/presets', inbox, (_r, res) => ok(res, PRESETS));

/** Account row → credentials for IMAP/SMTP, refreshing the OAuth token when needed. */
async function credentials(c, a) {
  const cfg = { email: a.email, imap_host: a.imap_host, imap_port: a.imap_port, smtp_host: a.smtp_host, smtp_port: a.smtp_port };
  if (a.provider === 'google' || a.provider === 'microsoft') {
    let access = a.oauth_access_enc ? open(a.oauth_access_enc) : null;
    if (!access || !a.oauth_expires_at || new Date(a.oauth_expires_at) < new Date()) {
      const t = await IMAP.refresh(a.provider, open(a.oauth_refresh_enc));
      access = t.access_token;
      await c.query(`UPDATE mail_accounts SET oauth_access_enc = $1, oauth_expires_at = now() + make_interval(secs => $2::int),
                            oauth_refresh_enc = coalesce($3, oauth_refresh_enc) WHERE id = $4`,
        [seal(access), Math.max(60, (t.expires_in || 3600) - 120), t.refresh_token ? seal(t.refresh_token) : null, a.id]);
    }
    cfg.accessToken = access;
  } else {
    cfg.password = a.secret_enc ? open(a.secret_enc) : '';
  }
  return cfg;
}

// GET /api/inbox/account
router.get('/account', inbox, asyncH(async (req, res) => {
  const a = await A.scope(req, (c) => c.query(
    `SELECT id, email, imap_host, imap_port, smtp_host, smtp_port, provider, last_sync_at, last_error
       FROM mail_accounts ORDER BY created_at LIMIT 1`));
  ok(res, { account: a.rows[0] || null,
    oauth: { google: IMAP.oauthAvailable('google'), microsoft: IMAP.oauthAvailable('microsoft') } });
}));

// GET /api/inbox/oauth/:provider/start — redirects to Google / Microsoft
router.get('/oauth/:provider/start', manage, (req, res) => {
  const p = req.params.provider;
  if (!IMAP.oauthAvailable(p)) return fail(res, 501, 'oauth_not_configured');
  const state = jwt.sign({ t: req.user.tenant_id, u: req.user.id, p }, process.env.JWT_SECRET, { expiresIn: 600 });
  const redirect = (process.env.APP_URL || '') + '/api/inbox/oauth/' + p + '/callback';
  res.redirect(IMAP.authUrl(p, state, redirect));
});

// POST /api/inbox/test — test without saving
router.post('/test', manage, asyncH(async (req, res) => {
  const b = req.body || {};
  if (!b.email || !EMAIL.test(b.email) || !b.imap_host || !b.password) return fail(res, 400, 'missing_fields');
  const r = await IMAP.test({ email: b.email, imap_host: str(b.imap_host, 120), imap_port: int(b.imap_port, 993),
    smtp_host: str(b.smtp_host, 120), smtp_port: int(b.smtp_port, 465), password: String(b.password) });
  ok(res, r);
}));

// POST /api/inbox/connect — tests first, saves only a working account
router.post('/connect', manage, asyncH(async (req, res) => {
  const b = req.body || {};
  if (!b.email || !EMAIL.test(b.email)) return fail(res, 400, 'bad_email');
  if (!b.imap_host || !b.password) return fail(res, 400, 'missing_fields');
  const cfg = { email: b.email, imap_host: str(b.imap_host, 120), imap_port: int(b.imap_port, 993),
    smtp_host: str(b.smtp_host, 120) || String(b.imap_host).replace(/^imap/, 'smtp'), smtp_port: int(b.smtp_port, 465),
    password: String(b.password) };
  if (!bool(b.skip_test)) {
    const t = await IMAP.test(cfg);
    if (!t.ok) return fail(res, 400, t.error, { stage: t.stage });
  }
  const row = await A.scope(req, async (c) => {
    await c.query('DELETE FROM mail_accounts');
    const r = await c.query(
      `INSERT INTO mail_accounts (tenant_id, email, imap_host, imap_port, smtp_host, smtp_port, secret_enc,
                                  is_default, provider, user_id)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,true,'imap',$7)
       RETURNING id, email, imap_host, imap_port, smtp_host, smtp_port, provider`,
      [cfg.email, cfg.imap_host, cfg.imap_port, cfg.smtp_host, cfg.smtp_port, seal(cfg.password), req.user.id]);
    await c.query(`INSERT INTO sender_addresses (tenant_id, email, is_default)
                   VALUES (current_setting('app.tenant_id')::uuid, $1, NOT EXISTS (SELECT 1 FROM sender_addresses))
                   ON CONFLICT DO NOTHING`, [cfg.email]);
    await logEvent(c, req, 'mail.connected', { payload: { email: cfg.email } });
    return r.rows[0];
  });
  ok(res, row);
}));

router.delete('/connect', manage, asyncH(async (req, res) => {
  await A.scope(req, (c) => c.query('DELETE FROM mail_accounts'));
  ok(res);
}));

// ---------- classification (suggestions only) ----------
const KINDS = [
  ['rejection', /ablehnung|abgelehnt|nicht annehmen|können wir (ihren|den) auftrag nicht|storniert/i],
  ['cancellation', /kündigungsbestätigung|bestätigung (ihrer|der) kündigung|kündigung bestätigt|vertragsende bestätigt/i],
  ['price_increase', /preisanpassung|preiserhöhung|preisänderung|neue preise|beitragsanpassung|beitragserhöhung/i],
  ['confirmation', /auftragsbestätigung|vertragsbestätigung|willkommen bei|lieferbeginn|versicherungsschein|police|bestätigung ihres (auftrags|wechsels|vertrags)/i],
  ['contract', /vertrag|vertragsunterlagen|kundennummer|vertragsnummer/i]
];
function classify(subject, text) {
  const s = (subject || '') + ' ' + (text || '').slice(0, 4000);
  for (const [k, rx] of KINDS) if (rx.test(s)) return k;
  return null;
}
const normSubject = (s) => String(s || '').replace(/^\s*((re|aw|wg|fw|fwd)\s*:\s*)+/i, '').trim().toLowerCase();

// POST /api/inbox/sync — pulls recent mail, never files anything
router.post('/sync', inbox, asyncH(async (req, res) => {
  const out = await A.tenantScope(req, async (c) => {
    const a = (await c.query('SELECT * FROM mail_accounts ORDER BY created_at LIMIT 1')).rows[0];
    if (!a) return { err: 'no_account' };
    let cfg;
    try { cfg = await credentials(c, a); } catch (_) { return { err: 'oauth_failed' }; }
    return { a, cfg };
  });
  if (out.err) return fail(res, 400, out.err);
  const { a, cfg } = out;
  const since = a.last_sync_at ? new Date(new Date(a.last_sync_at).getTime() - 2 * 86400000) : new Date(Date.now() - 30 * 86400000);
  let msgs;
  try { msgs = await IMAP.fetchMessages(cfg, since, 150); }
  catch (e) {
    const err = IMAP.friendly(e);
    await A.tenantScope(req, (c) => c.query('UPDATE mail_accounts SET last_error = $1 WHERE id = $2', [err, a.id]));
    return fail(res, 502, err);
  }
  const result = await A.tenantScope(req, async (c) => {
    const provs = (await c.query(`SELECT name, domains FROM providers WHERE cardinality(domains) > 0`)).rows;
    const domainOf = (email) => (email.split('@')[1] || '').toLowerCase();
    const providerFor = (email) => {
      const d = domainOf(email);
      const hit = provs.find(p => p.domains.some(x => d === x || d.endsWith('.' + x)));
      return hit ? hit.name : null;
    };
    let imported = 0, suggested = 0;
    for (const m of msgs) {
      const dup = await c.query('SELECT 1 FROM inbox_messages WHERE account_id = $1 AND uid = $2', [a.id, m.uid]);
      if (dup.rowCount) continue;
      const provider = providerFor(m.fromEmail);
      const files = m.attachments.filter(x => /pdf|image\/(png|jpe?g|webp)/.test(x.contentType || ''));
      const parse = !!(files.length || provider);
      // thread: follow In-Reply-To / References to a stored message, else start a new thread
      let thread = null;
      const refs = [m.inReplyTo].concat(m.references || []).filter(Boolean);
      if (refs.length) {
        const t = await c.query('SELECT thread_key FROM inbox_messages WHERE message_id = ANY($1) LIMIT 1', [refs]);
        if (t.rowCount) thread = t.rows[0].thread_key;
      }
      if (!thread) {
        const t = await c.query(
          `SELECT thread_key FROM inbox_messages WHERE lower(regexp_replace(coalesce(subject,''), '^\\s*((re|aw|wg|fw|fwd)\\s*:\\s*)+', '', 'i')) = $1
              AND received_at > now() - interval '60 days' AND $1 <> '' LIMIT 1`, [normSubject(m.subject)]);
        thread = t.rowCount ? t.rows[0].thread_key : (m.messageId || ('uid:' + a.id + ':' + m.uid));
      }
      // match to a customer: sender address, contract number, name
      let customer = null, contract = null;
      if (parse || true) {
        const byMail = await c.query(`SELECT id FROM customers WHERE is_active AND lower(email) = $1 LIMIT 1`, [m.fromEmail]);
        if (byMail.rowCount) customer = byMail.rows[0].id;
        if (parse && !customer) {
          const nums = (m.subject + ' ' + m.text.slice(0, 20000)).match(/\b[A-Z0-9][A-Z0-9\-\/]{4,24}\b/g) || [];
          if (nums.length) {
            const k = await c.query(
              `SELECT id, customer_id FROM contracts WHERE archived_at IS NULL
                 AND (contract_number = ANY($1) OR policy_number = ANY($1) OR meter_number = ANY($1)) LIMIT 1`, [nums.slice(0, 40)]);
            if (k.rowCount) { customer = k.rows[0].customer_id; contract = k.rows[0].id; }
          }
        }
        if (parse && !customer) {
          const g = await c.query(
            `SELECT id FROM customers WHERE is_active AND length(last_name) > 2 AND
               position(lower(first_name || ' ' || last_name) in lower($1)) > 0 LIMIT 2`, [m.subject + ' ' + m.text.slice(0, 20000)]);
          if (g.rowCount === 1) customer = g.rows[0].id;
        }
      }
      const kind = parse ? classify(m.subject, m.text) : null;
      const keepBody = !!customer;
      const attachments = [];
      for (const f of files.slice(0, 5)) {
        const key = await S.put(f.filename, f.content);
        const d = (await c.query(
          `INSERT INTO documents (tenant_id, customer_id, contract_id, file_name, storage_key, mime_type, size_bytes,
                                  extraction_status, extracted_text, uploaded_by, doc_type)
           VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,'pending',$7,$8,$9) RETURNING id`,
          [customer, contract, f.filename, key, f.contentType, f.size, keepBody ? m.text.slice(0, 100000) : null,
           req.user.id, kind && kind !== 'contract' ? kind : null])).rows[0];
        attachments.push({ name: f.filename, size: f.size, mime: f.contentType, document_id: d.id });
      }
      const row = (await c.query(
        `INSERT INTO inbox_messages (tenant_id, account_id, uid, message_id, in_reply_to, thread_key, from_email, from_name,
            to_email, cc, subject, body_text, snippet, received_at, has_attachment, attachment_name, document_id,
            customer_id, contract_id, classification, provider_name, attachments, folder)
         VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'inbox')
         ON CONFLICT DO NOTHING RETURNING id`,
        [a.id, m.uid, m.messageId, m.inReplyTo, thread, m.fromEmail, m.fromName, m.to, m.cc, m.subject,
         keepBody ? m.text : null, m.text.replace(/\s+/g, ' ').slice(0, 280), m.date,
         attachments.length > 0, attachments[0] ? attachments[0].name : null,
         attachments[0] ? attachments[0].document_id : null, customer, contract, kind, provider,
         JSON.stringify(attachments)])).rows[0];
      if (!row) continue;
      imported++;
      if (attachments.length) {
        await c.query(`UPDATE documents SET inbox_message_id = $1 WHERE id = ANY($2)`, [row.id, attachments.map(x => x.document_id)]);
      }
      if (kind && (attachments.length || provider)) {
        await c.query(
          `INSERT INTO suggestions (tenant_id, source, kind, title, payload, customer_id, contract_id, document_id, inbox_message_id)
           VALUES (current_setting('app.tenant_id')::uuid, 'email', $1, $2, $3, $4, $5, $6, $7)`,
          [kind, [provider || m.fromName || m.fromEmail, m.subject].filter(Boolean).join(' — ').slice(0, 300),
           JSON.stringify({ provider_name: provider, from: m.fromEmail, subject: m.subject }),
           customer, contract, attachments[0] ? attachments[0].document_id : null, row.id]);
        suggested++;
      }
      if (customer) await logEvent(c, req, 'email.received', { customer_id: customer, contract_id: contract,
        payload: { subject: m.subject.slice(0, 120), from: m.fromEmail } });
    }
    await c.query('UPDATE mail_accounts SET last_sync_at = now(), last_error = NULL WHERE id = $1', [a.id]);
    if (suggested) await notify(c, 'suggestion.new', { count: suggested, source: 'email' },
      { roles: ['owner', 'manager', 'backoffice'] });
    return { imported, suggested };
  });
  ok(res, result);
}));

// GET /api/inbox/threads?box=inbox|unread|starred|mine|assigned|archived|sent&q=
router.get('/threads', inbox, asyncH(async (req, res) => {
  const box = req.query.box || 'inbox';
  const p = [];
  let w = "WHERE m.state <> 'ignored'";
  if (box === 'sent') w += " AND m.folder = 'sent'";
  else if (box === 'archived') w += " AND m.state = 'archived'";
  else {
    w += " AND m.folder = 'inbox' AND m.state = 'new'";
    if (box === 'unread') w += ' AND NOT m.is_read';
    if (box === 'starred') w += ' AND m.is_starred';
    if (box === 'mine') w += " AND m.assigned_user_id = current_setting('app.user_id')::uuid";
    if (box === 'unassigned') w += ' AND m.assigned_user_id IS NULL';
  }
  if (str(req.query.q, 80)) {
    p.push('%' + str(req.query.q, 80).toLowerCase() + '%');
    w += ` AND (lower(coalesce(m.subject,'')) LIKE $1 OR lower(coalesce(m.from_email,'')) LIKE $1
              OR lower(coalesce(m.from_name,'')) LIKE $1 OR lower(coalesce(m.snippet,'')) LIKE $1)`;
  }
  const rows = await A.scope(req, (c) => c.query(
    `SELECT DISTINCT ON (coalesce(m.thread_key, m.id::text))
            coalesce(m.thread_key, m.id::text) AS thread, m.id, m.subject, m.from_email, m.from_name, m.snippet,
            m.received_at, m.is_starred, m.classification, m.provider_name, m.customer_id, m.assigned_user_id,
            m.has_attachment, m.folder, m.to_email,
            cu.first_name, cu.last_name, u.name AS assigned_name,
            (SELECT count(*)::int FROM inbox_messages t WHERE coalesce(t.thread_key, t.id::text) = coalesce(m.thread_key, m.id::text)) AS count,
            (SELECT bool_or(NOT t.is_read) FROM inbox_messages t WHERE coalesce(t.thread_key, t.id::text) = coalesce(m.thread_key, m.id::text)
               AND t.folder = 'inbox') AS unread
       FROM inbox_messages m
       LEFT JOIN customers cu ON cu.id = m.customer_id
       LEFT JOIN users u ON u.id = m.assigned_user_id AND u.tenant_id = m.tenant_id
       ${w}
      ORDER BY coalesce(m.thread_key, m.id::text), m.received_at DESC`, p));
  const list = rows.rows.sort((a, b) => new Date(b.received_at) - new Date(a.received_at)).slice(0, 300);
  ok(res, list);
}));

// GET /api/inbox/thread/:key — every message of a thread; marks them read
router.get('/thread/:key', inbox, asyncH(async (req, res) => {
  const key = String(req.params.key).slice(0, 500);
  const out = await A.scope(req, async (c) => {
    const msgs = (await c.query(
      `SELECT m.*, cu.first_name, cu.last_name, u.name AS assigned_name, s.name AS sent_by_name
         FROM inbox_messages m
         LEFT JOIN customers cu ON cu.id = m.customer_id
         LEFT JOIN users u ON u.id = m.assigned_user_id AND u.tenant_id = m.tenant_id
         LEFT JOIN users s ON s.id = m.sent_by AND s.tenant_id = m.tenant_id
        WHERE coalesce(m.thread_key, m.id::text) = $1 ORDER BY m.received_at`, [key])).rows;
    if (!msgs.length) return null;
    await c.query(`UPDATE inbox_messages SET is_read = true WHERE coalesce(thread_key, id::text) = $1 AND NOT is_read`, [key]);
    msgs.forEach(m => { if (!m.body_text) m.body_text = m.snippet; delete m.uid; });
    return msgs;
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

// PATCH /api/inbox/:id { is_read, is_starred, state, assigned_user_id, internal_note, customer_id }
router.patch('/:id', inbox, asyncH(async (req, res) => {
  const b = req.body || {};
  const sets = [], p = [];
  const push = (col, v) => { p.push(v); sets.push(col + ' = $' + p.length); };
  if (b.is_read !== undefined) push('is_read', bool(b.is_read));
  if (b.is_starred !== undefined) push('is_starred', bool(b.is_starred));
  if (b.state !== undefined) push('state', ['new', 'archived', 'ignored'].includes(b.state) ? b.state : 'new');
  if (b.internal_note !== undefined) push('internal_note', str(b.internal_note, 2000));
  if (b.customer_id !== undefined) push('customer_id', uuid(b.customer_id));
  if (b.assigned_user_id !== undefined) {
    if (!P.full(req.perms, 'inbox.access')) return fail(res, 403, 'forbidden');
    push('assigned_user_id', uuid(b.assigned_user_id));
  }
  if (!sets.length) return fail(res, 400, 'nothing_to_update');
  const thread = bool(b.whole_thread);
  p.push(req.params.id);
  const r = await A.scope(req, async (c) => {
    const where = thread
      ? `coalesce(thread_key, id::text) = (SELECT coalesce(thread_key, id::text) FROM inbox_messages WHERE id = $${p.length})`
      : `id = $${p.length}`;
    const x = await c.query(`UPDATE inbox_messages SET ${sets.join(', ')} WHERE ${where} RETURNING id, assigned_user_id, subject`, p);
    if (x.rowCount && b.assigned_user_id && b.assigned_user_id !== req.user.id) {
      await notify(c, 'inbox.assigned', { message_id: x.rows[0].id, subject: x.rows[0].subject, by: req.user.name,
        note: str(b.internal_note, 200) }, { userId: b.assigned_user_id });
    }
    return x;
  });
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res);
}));

// POST /api/inbox/:id/ignore and /archived (compatibility with v1)
router.post('/:id/ignore', inbox, asyncH(async (req, res) => {
  await A.scope(req, (c) => c.query("UPDATE inbox_messages SET state = 'ignored' WHERE id = $1", [req.params.id]));
  await A.scope(req, (c) => c.query(`UPDATE suggestions SET status = 'ignored', decided_by = $2, decided_at = now()
                                       WHERE inbox_message_id = $1 AND status = 'open'`, [req.params.id, req.user.id]));
  ok(res);
}));
router.post('/:id/archived', inbox, asyncH(async (req, res) => {
  await A.scope(req, (c) => c.query("UPDATE inbox_messages SET state = 'archived' WHERE id = $1", [req.params.id]));
  ok(res);
}));

// POST /api/inbox/:id/file { customer_id, document_id? } — files the attachment(s) to a customer in one click
router.post('/:id/file', inbox, asyncH(async (req, res) => {
  const cust = uuid(req.body.customer_id);
  if (!cust) return fail(res, 400, 'customer_required');
  const out = await A.scope(req, async (c) => {
    const m = (await c.query('SELECT * FROM inbox_messages WHERE id = $1', [req.params.id])).rows[0];
    if (!m) return null;
    const ids = (m.attachments || []).map(x => x.document_id).filter(Boolean);
    const only = uuid(req.body.document_id);
    const docs = only ? ids.filter(x => x === only) : ids;
    if (docs.length) await c.query('UPDATE documents SET customer_id = $1 WHERE id = ANY($2)', [cust, docs]);
    await c.query(`UPDATE inbox_messages SET customer_id = $1, body_text = coalesce(body_text, snippet)
                    WHERE coalesce(thread_key, id::text) = coalesce($2, $3)`, [cust, m.thread_key, m.id]);
    await logEvent(c, req, 'document.filed_from_mail', { customer_id: cust, payload: { subject: m.subject, count: docs.length } });
    return { filed: docs.length };
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

// POST /api/inbox/send { reply_to?, mode: reply|reply_all|forward|new, to, cc, subject, text, sender_id }
router.post('/send', inbox, asyncH(async (req, res) => {
  const b = req.body || {};
  const to = String(b.to || '').split(/[,;]\s*/).map(s => s.trim()).filter(Boolean);
  const cc = String(b.cc || '').split(/[,;]\s*/).map(s => s.trim()).filter(Boolean);
  if (!to.length || to.concat(cc).some(x => !EMAIL.test(x))) return fail(res, 400, 'bad_recipient');
  const text = String(b.text || '').slice(0, 50000);
  if (!text.trim()) return fail(res, 400, 'message_required');
  const prep = await A.tenantScope(req, async (c) => {
    const a = (await c.query('SELECT * FROM mail_accounts ORDER BY created_at LIMIT 1')).rows[0];
    if (!a) return { err: 'no_account' };
    const sender = uuid(b.sender_id)
      ? (await c.query('SELECT * FROM sender_addresses WHERE id = $1', [b.sender_id])).rows[0]
      : (await c.query(`SELECT * FROM sender_addresses ORDER BY (user_id = $1) DESC NULLS LAST, is_default DESC LIMIT 1`,
          [req.user.id])).rows[0];
    const me = (await c.query('SELECT signature FROM users WHERE id = $1', [req.user.id])).rows[0];
    const orig = uuid(b.reply_to) ? (await c.query('SELECT * FROM inbox_messages WHERE id = $1', [b.reply_to])).rows[0] : null;
    let cfg;
    try { cfg = await credentials(c, a); } catch (_) { return { err: 'oauth_failed' }; }
    return { a, sender, me, orig, cfg };
  });
  if (prep.err) return fail(res, 400, prep.err);
  const signature = (prep.sender && prep.sender.signature) || (prep.me && prep.me.signature) || '';
  const body = signature ? text + '\n\n-- \n' + signature : text;
  const from = prep.sender && prep.sender.email && prep.sender.email.toLowerCase() !== prep.a.email.toLowerCase()
    ? { name: req.user.company_name, address: prep.sender.email } : { name: req.user.company_name, address: prep.a.email };
  const orig = prep.orig;
  const refs = orig ? [orig.in_reply_to, orig.message_id].filter(Boolean) : [];
  let messageId;
  try {
    messageId = await IMAP.send(prep.cfg, {
      from, to, cc, subject: str(b.subject, 300) || (orig ? 'Re: ' + (orig.subject || '') : ''), text: body,
      inReplyTo: orig && b.mode !== 'forward' ? orig.message_id || undefined : undefined,
      references: orig && b.mode !== 'forward' && refs.length ? refs.join(' ') : undefined,
      replyTo: from.address
    });
  } catch (e) { return fail(res, 502, IMAP.friendly(e)); }
  await A.scope(req, async (c) => {
    const cust = (orig && orig.customer_id) || uuid(b.customer_id) ||
      ((await c.query('SELECT id FROM customers WHERE is_active AND lower(email) = lower($1) LIMIT 1', [to[0]])).rows[0] || {}).id || null;
    await c.query(
      `INSERT INTO inbox_messages (tenant_id, account_id, uid, message_id, in_reply_to, thread_key, from_email, from_name,
          to_email, cc, subject, body_text, snippet, received_at, folder, state, is_read, customer_id, sent_by, assigned_user_id)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now(), 'sent', 'new', true, $13, $14, $14)`,
      [prep.a.id, 'sent:' + Date.now() + ':' + Math.random().toString(36).slice(2, 8), messageId || null,
       orig ? orig.message_id : null, orig && b.mode !== 'forward' ? (orig.thread_key || orig.id) : (messageId || null),
       from.address, req.user.name, to.join(', '), cc.join(', '), str(b.subject, 300) || (orig ? 'Re: ' + (orig.subject || '') : ''),
       body, body.replace(/\s+/g, ' ').slice(0, 280), cust, req.user.id]);
    if (cust) {
      await c.query(`INSERT INTO activities (tenant_id, customer_id, user_id, channel, outcome, note)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, 'email', 'pending', $3)`,
        [cust, req.user.id, (str(b.subject, 200) || '') + '']);
      await logEvent(c, req, 'email.sent', { customer_id: cust, payload: { to: to[0], subject: str(b.subject, 120) } });
    }
  });
  ok(res, { sent: true });
}));

// GET /api/inbox — v1 compatibility (flat list)
router.get('/', inbox, asyncH(async (req, res) => {
  const r = await A.scope(req, (c) => c.query(
    `SELECT m.*, cu.first_name, cu.last_name FROM inbox_messages m LEFT JOIN customers cu ON cu.id = m.customer_id
      WHERE m.state <> 'ignored' ORDER BY m.received_at DESC LIMIT 100`));
  ok(res, r.rows);
}));

module.exports = router;
module.exports.classify = classify;
