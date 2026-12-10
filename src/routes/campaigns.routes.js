/**
 * Campaigns (specification 5.8) — the safety model, extended.
 *  - segments: missing service/sector, provider, deadline window, city/postcode,
 *    agent, dormant, tag, saved selection from the customer list
 *  - marketing requires consent; non-consenting customers are excluded and counted
 *  - the opt-out line is appended when missing
 *  - WhatsApp is PREPARED only (wa.me links for the operator) until an official
 *    provider is connected — never an unofficial channel; 250 new contacts/day cap
 *  - auto-pause when failures or opt-outs exceed 5 %
 *  - template variables with a live preview against a real customer
 */
const router = require('express').Router();
const A = require('../auth');
const L = require('../letters');
const IMAP = require('../integrations/mail/imap');
const { open } = require('../crypto');
const { logEvent, notify } = require('../events');
const { ok, fail, asyncH, str, int, uuid, uuids, idParam, SERVICES, SECTORS } = require('../util');

router.use(A.requireAuth);
idParam(router);

const WA_DAILY_CAP = 250;
const EMAIL_DAILY_CAP = 2000;
const OPT_OUT_DE = 'Antworten Sie STOP, um keine weiteren Nachrichten zu erhalten.';
const OPEN = `x.status IN ('active','renewal_due','contacted') AND x.archived_at IS NULL`;

/** Resolves a segment definition into reachable and eligible customers. */
async function resolveSegment(c, seg, category, channel) {
  const s = seg || {};
  const p = [];
  let w = 'cu.is_active';
  const add = (sql, v) => { p.push(v); w += ' AND ' + sql.replace(/\?/g, '$' + p.length); };
  switch (s.type) {
    case 'missing_service':
      if (!SERVICES.includes(s.service)) throw new Error('bad_segment');
      add(`EXISTS (SELECT 1 FROM v_cross_sell v WHERE v.customer_id = cu.id AND v.service::text = ?)`, s.service);
      w += ` AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN})`;
      break;
    case 'missing_sector':
      if (!SECTORS.includes(s.sector)) throw new Error('bad_segment');
      add(`NOT EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND x.sector::text = ?)`, s.sector);
      w += ` AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN})`;
      break;
    case 'provider':
      add(`EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN} AND lower(coalesce(x.provider_name,'')) = lower(?))`,
        String(s.provider || ''));
      break;
    case 'expiring': {
      const days = Math.min(Math.max(int(s.days, 90), 7), 365);
      add(`EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}
                  AND x.cancel_deadline - CURRENT_DATE BETWEEN 0 AND ?::int)`, days);
      break;
    }
    case 'location':
      if (s.postal_prefix) add(`coalesce(cu.postal_code,'') LIKE ?`, String(s.postal_prefix).replace(/[^0-9]/g, '').slice(0, 5) + '%');
      if (s.city) add(`lower(coalesce(cu.city,'')) = lower(?)`, String(s.city).slice(0, 80));
      if (!s.postal_prefix && !s.city) throw new Error('bad_segment');
      break;
    case 'agent':
      if (!uuid(s.user_id)) throw new Error('bad_segment');
      add(`cu.assigned_user_id = ?`, s.user_id);
      break;
    case 'dormant':
      w += ` AND (cu.dormant_since IS NOT NULL OR coalesce(cu.last_contact_at, cu.created_at) < now() - interval '12 months')
             AND EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN})`;
      break;
    case 'tag':
      if (!uuid(s.tag_id)) throw new Error('bad_segment');
      add(`EXISTS (SELECT 1 FROM customer_tags ct WHERE ct.customer_id = cu.id AND ct.tag_id = ?)`, s.tag_id);
      break;
    case 'customers': {
      const ids = uuids(s.ids);
      if (!ids.length) throw new Error('bad_segment');
      add(`cu.id = ANY(?)`, ids);
      break;
    }
    default:
      add(`EXISTS (SELECT 1 FROM contracts x WHERE x.customer_id = cu.id AND ${OPEN}
                  AND x.cancel_deadline - CURRENT_DATE BETWEEN 0 AND ?::int)`, 90);
  }
  const rows = (await c.query(`SELECT cu.* FROM customers cu WHERE ${w} ORDER BY cu.last_name, cu.first_name`, p)).rows;
  const reachable = rows.filter(u => channel === 'email' ? !!u.email : !!(u.whatsapp || u.phone));
  const eligible = category === 'marketing' ? reachable.filter(u => u.marketing_consent) : reachable;
  return { reachable, eligible, excluded: reachable.length - eligible.length, unreachable: rows.length - reachable.length };
}

const withOptOut = (body) => (/\bSTOP\b/.test(body) ? body : body + '\n\n' + OPT_OUT_DE);

async function contextFor(c, cu, req) {
  const k = (await c.query(
    `SELECT * FROM contracts WHERE customer_id = $1 AND archived_at IS NULL
      ORDER BY (status IN ('active','renewal_due','contacted')) DESC, cancel_deadline LIMIT 1`, [cu.id])).rows[0];
  const t = (await c.query(`SELECT * FROM tenants WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0];
  const missing = (await c.query('SELECT service FROM v_cross_sell WHERE customer_id = $1', [cu.id])).rows.map(r => r.service);
  return L.context(cu, k, t, req.user, { missing });
}
// v1 placeholder {name} keeps working
const personalise = (text, ctx) => L.render(String(text || '').replace(/\{name\}/gi, '{{kunde.vorname}}'), ctx);

// POST /api/campaigns/preview
router.post('/preview', A.requirePerm('campaigns.create'), asyncH(async (req, res) => {
  const b = req.body || {};
  const channel = b.channel === 'email' ? 'email' : 'whatsapp';
  const category = b.category === 'marketing' ? 'marketing' : 'utility';
  const cap = channel === 'whatsapp' ? WA_DAILY_CAP : EMAIL_DAILY_CAP;
  const limit = Math.min(int(b.daily_limit, 50) || 50, cap);
  try {
    const out = await A.scope(req, async (c) => {
      const r = await resolveSegment(c, b.segment, category, channel);
      const first = r.eligible[0];
      const ctx = first ? await contextFor(c, first, req) : null;
      return {
        total: r.eligible.length, excluded: r.excluded, unreachable: r.unreachable,
        daily_limit: limit, daily_cap: cap, days: r.eligible.length ? Math.ceil(r.eligible.length / limit) : 0,
        sample: r.eligible.slice(0, 8).map(u => ({ id: u.id, name: u.first_name + ' ' + u.last_name,
          target: channel === 'email' ? u.email : (u.whatsapp || u.phone) })),
        rendered: ctx ? { customer: first.first_name + ' ' + first.last_name,
          subject: personalise(b.subject, ctx), body: withOptOut(personalise(b.message_body, ctx)) } : null
      };
    });
    ok(res, out);
  } catch (e) { if (e.message === 'bad_segment') return fail(res, 400, 'bad_segment'); throw e; }
}));

// POST /api/campaigns — create and enqueue
router.post('/', A.requirePerm('campaigns.create'), asyncH(async (req, res) => {
  const b = req.body || {};
  const channel = b.channel === 'email' ? 'email' : 'whatsapp';
  const category = b.category === 'marketing' ? 'marketing' : 'utility';
  const body = str(b.message_body, 4000);
  if (!body) return fail(res, 400, 'message_required');
  if (channel === 'email' && !str(b.subject, 300)) return fail(res, 400, 'subject_required');
  const cap = channel === 'whatsapp' ? WA_DAILY_CAP : EMAIL_DAILY_CAP;
  const limit = Math.min(int(b.daily_limit, 50) || 50, cap);
  try {
    const out = await A.scope(req, async (c) => {
      const r = await resolveSegment(c, b.segment, category, channel);
      if (!r.eligible.length) return 'empty';
      const camp = (await c.query(
        `INSERT INTO campaigns (tenant_id, name, channel, category, message_body, subject, segment_filter,
                                daily_limit, status, total_count, excluded_count, created_by)
         VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,'running',$8,$9,$10) RETURNING *`,
        [str(b.name, 120) || 'Kampagne', channel, category, withOptOut(body), str(b.subject, 300),
         JSON.stringify(b.segment || {}), limit, r.eligible.length, r.excluded, req.user.id])).rows[0];
      for (const u of r.eligible) {
        await c.query(`INSERT INTO campaign_recipients (tenant_id, campaign_id, customer_id)
                       VALUES (current_setting('app.tenant_id')::uuid,$1,$2) ON CONFLICT DO NOTHING`, [camp.id, u.id]);
      }
      await logEvent(c, req, 'campaign.created', { payload: { name: camp.name, channel, total: r.eligible.length, excluded: r.excluded } });
      return camp;
    });
    if (out === 'empty') return fail(res, 400, 'no_recipients');
    ok(res, out);
  } catch (e) { if (e.message === 'bad_segment') return fail(res, 400, 'bad_segment'); throw e; }
}));

router.get('/', A.requirePerm('campaigns.create'), asyncH(async (req, res) => {
  const r = await A.scope(req, (c) => c.query(
    `SELECT k.*, u.name AS created_by_name,
            (SELECT count(*)::int FROM campaign_recipients r WHERE r.campaign_id = k.id AND r.status = 'pending') AS pending,
            (SELECT count(*)::int FROM campaign_recipients r WHERE r.campaign_id = k.id AND r.status = 'failed') AS failed,
            (SELECT count(*)::int FROM campaign_recipients r WHERE r.campaign_id = k.id AND r.status = 'opted_out') AS opted_out
       FROM campaigns k LEFT JOIN users u ON u.id = k.created_by AND u.tenant_id = k.tenant_id
      ORDER BY k.created_at DESC LIMIT 100`));
  ok(res, r.rows);
}));

// GET /api/campaigns/:id — report with per-recipient status
router.get('/:id', A.requirePerm('campaigns.create'), asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const k = (await c.query('SELECT * FROM campaigns WHERE id = $1', [req.params.id])).rows[0];
    if (!k) return null;
    const recipients = (await c.query(
      `SELECT r.id, r.status, r.sent_at, r.error_reason, r.customer_id, cu.first_name, cu.last_name, cu.email, cu.whatsapp, cu.phone
         FROM campaign_recipients r JOIN customers cu ON cu.id = r.customer_id
        WHERE r.campaign_id = $1 ORDER BY array_position(ARRAY['pending','failed','opted_out','sent','delivered','read'], r.status::text), cu.last_name
        LIMIT 2000`, [k.id])).rows;
    const stats = recipients.reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {});
    return { campaign: k, recipients, stats };
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

/** Sender for e-mail campaigns: the office's connected mailbox. */
async function mailbox(c) {
  const a = (await c.query('SELECT * FROM mail_accounts ORDER BY created_at LIMIT 1')).rows[0];
  if (!a) return null;
  if (a.provider === 'google' || a.provider === 'microsoft') {
    const t = await IMAP.refresh(a.provider, open(a.oauth_refresh_enc));
    return { email: a.email, smtp_host: a.smtp_host, smtp_port: a.smtp_port, accessToken: t.access_token };
  }
  return { email: a.email, smtp_host: a.smtp_host, smtp_port: a.smtp_port, password: open(a.secret_enc) };
}

async function settle(c, camp) {
  const left = (await c.query(`SELECT count(*)::int n FROM campaign_recipients WHERE campaign_id = $1 AND status = 'pending'`, [camp.id])).rows[0].n;
  const bad = (await c.query(`SELECT count(*) FILTER (WHERE status = 'failed')::int AS failed,
                                     count(*) FILTER (WHERE status = 'opted_out')::int AS opted
                                FROM campaign_recipients WHERE campaign_id = $1`, [camp.id])).rows[0];
  const sent = (await c.query(`SELECT count(*)::int n FROM campaign_recipients WHERE campaign_id = $1
                                 AND status IN ('sent','delivered','read')`, [camp.id])).rows[0].n;
  const failRate = camp.total_count ? bad.failed / camp.total_count : 0;
  const optRate = camp.total_count ? bad.opted / camp.total_count : 0;
  const auto = failRate > 0.05 || optRate > 0.05;
  const status = camp.status === 'paused' ? 'paused' : auto ? 'paused' : (left ? 'running' : 'completed');
  await c.query(`UPDATE campaigns SET sent_count = $2, blocked_count = $3, opt_out_count = $4, status = $5,
                        paused_reason = CASE WHEN $6 THEN $7 ELSE paused_reason END WHERE id = $1`,
    [camp.id, sent, bad.failed, bad.opted, status, auto && camp.status !== 'paused',
     failRate > 0.05 ? 'failures' : 'opt_outs']);
  if (auto && camp.status !== 'paused') {
    await notify(c, 'campaign.paused', { campaign_id: camp.id, name: camp.name, reason: failRate > 0.05 ? 'failures' : 'opt_outs' },
      { roles: ['owner', 'manager'], dedupe: 'campaignpause:' + camp.id });
  }
  return { remaining: left, status, auto_paused: auto };
}

/**
 * POST /api/campaigns/:id/run — the next daily batch.
 * E-mail goes out through the office's mailbox. WhatsApp returns the prepared
 * batch (text + wa.me link per recipient); the operator sends each one and
 * marks it sent — nothing leaves through an unofficial channel.
 */
router.post('/:id/run', A.requirePerm('campaigns.send'), asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const camp = (await c.query('SELECT * FROM campaigns WHERE id = $1', [req.params.id])).rows[0];
    if (!camp) return null;
    if (camp.status !== 'running') return { skipped: camp.status };
    const sentToday = (await c.query(
      `SELECT count(*)::int n FROM campaign_recipients r JOIN campaigns k ON k.id = r.campaign_id
        WHERE k.channel = $1 AND r.sent_at > now() - interval '24 hours'`, [camp.channel])).rows[0].n;
    const cap = camp.channel === 'whatsapp' ? WA_DAILY_CAP : EMAIL_DAILY_CAP;
    const room = Math.max(0, Math.min(camp.daily_limit, cap - sentToday));
    if (!room) return { sent: 0, prepared: [], remaining: null, status: camp.status, cap_reached: true };
    const batch = (await c.query(
      `SELECT r.id, r.customer_id, cu.* FROM campaign_recipients r JOIN customers cu ON cu.id = r.customer_id
        WHERE r.campaign_id = $1 AND r.status = 'pending' ORDER BY cu.last_name LIMIT $2`, [camp.id, room])).rows;
    if (camp.channel === 'whatsapp') {
      const prepared = [];
      for (const r of batch) {
        const ctx = await contextFor(c, r, req);
        const text = personalise(camp.message_body, ctx);
        const num = String(r.whatsapp || r.phone || '').replace(/[^0-9]/g, '').replace(/^00/, '').replace(/^0/, '49');
        prepared.push({ recipient_id: r.id, name: r.first_name + ' ' + r.last_name, number: num, text,
          link: 'https://wa.me/' + num + '?text=' + encodeURIComponent(text) });
      }
      return { prepared, remaining: null, status: camp.status };
    }
    const mb = await mailbox(c);
    if (!mb) return { err: 'no_mail_account' };
    let sent = 0, failed = 0;
    for (const r of batch) {
      const ctx = await contextFor(c, r, req);
      try {
        await IMAP.send(mb, { from: { name: req.user.company_name, address: mb.email }, to: r.email,
          subject: personalise(camp.subject || camp.name, ctx), text: personalise(camp.message_body, ctx) });
        sent++;
        await c.query(`UPDATE campaign_recipients SET status = 'sent', sent_at = now() WHERE id = $1`, [r.id]);
        await c.query(`INSERT INTO activities (tenant_id, customer_id, user_id, channel, outcome, note)
                       VALUES (current_setting('app.tenant_id')::uuid, $1, $2, 'email', 'pending', $3)`,
          [r.customer_id, req.user.id, 'Kampagne: ' + camp.name]);
      } catch (e) {
        failed++;
        await c.query(`UPDATE campaign_recipients SET status = 'failed', error_reason = $2 WHERE id = $1`,
          [r.id, IMAP.friendly(e)]);
      }
    }
    const s = await settle(c, camp);
    await logEvent(c, req, 'campaign.sent', { payload: { name: camp.name, sent, failed } });
    return Object.assign({ sent, failed }, s);
  });
  if (!out) return fail(res, 404, 'not_found');
  if (out.err) return fail(res, 400, out.err);
  ok(res, out);
}));

// POST /api/campaigns/:id/recipients/:rid { status: sent | failed | opted_out } — manual WhatsApp flow and opt-outs
router.post('/:id/recipients/:rid', A.requirePerm('campaigns.send'), asyncH(async (req, res) => {
  const rid = uuid(req.params.rid);
  const status = ['sent', 'failed', 'opted_out'].includes(req.body.status) ? req.body.status : null;
  if (!rid || !status) return fail(res, 400, 'bad_request');
  const out = await A.scope(req, async (c) => {
    const camp = (await c.query('SELECT * FROM campaigns WHERE id = $1', [req.params.id])).rows[0];
    if (!camp) return null;
    const r = (await c.query(
      `UPDATE campaign_recipients SET status = $2, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END,
              error_reason = CASE WHEN $2 = 'failed' THEN coalesce($3, 'manual') ELSE error_reason END
        WHERE id = $1 AND campaign_id = $4 RETURNING customer_id`, [rid, status, str(req.body.reason, 200), camp.id])).rows[0];
    if (!r) return null;
    if (status === 'opted_out') {
      await c.query(`UPDATE customers SET marketing_consent = false WHERE id = $1`, [r.customer_id]);
      await c.query(`INSERT INTO consent_log (tenant_id, customer_id, consent, source, user_id)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, false, $2, $3)`,
        [r.customer_id, 'Abmeldung Kampagne: ' + camp.name, req.user.id]);
    }
    if (status === 'sent' && camp.channel === 'whatsapp') {
      await c.query(`INSERT INTO activities (tenant_id, customer_id, user_id, channel, outcome, note)
                     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, 'whatsapp', 'pending', $3)`,
        [r.customer_id, req.user.id, 'Kampagne: ' + camp.name]);
    }
    return settle(c, camp);
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

router.post('/:id/pause', A.requirePerm('campaigns.send'), asyncH(async (req, res) => {
  await A.scope(req, (c) => c.query(
    "UPDATE campaigns SET status = 'paused', paused_reason = 'manual' WHERE id = $1 AND status = 'running'", [req.params.id]));
  ok(res);
}));
router.post('/:id/resume', A.requirePerm('campaigns.send'), asyncH(async (req, res) => {
  await A.scope(req, (c) => c.query(
    "UPDATE campaigns SET status = 'running', paused_reason = NULL WHERE id = $1 AND status = 'paused'", [req.params.id]));
  ok(res);
}));

// GET /api/campaigns/:id/recipients — v1 compatibility
router.get('/:id/recipients', A.requirePerm('campaigns.create'), asyncH(async (req, res) => {
  const r = await A.scope(req, (c) => c.query(
    `SELECT r.*, cu.first_name, cu.last_name, cu.email, cu.whatsapp, cu.phone
       FROM campaign_recipients r JOIN customers cu ON cu.id = r.customer_id
      WHERE r.campaign_id = $1 ORDER BY r.status, cu.last_name LIMIT 500`, [req.params.id]));
  ok(res, r.rows);
}));

module.exports = router;
