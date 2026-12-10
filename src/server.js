require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const A = require('./auth');
const F = require('./files');
const { pool, withTenant } = require('./db');
const scheduler = require('./jobs/scheduler');
const { HttpError } = require('./util');

const app = express();
app.set('trust proxy', 1);
const BUILD = process.env.RENDER_GIT_COMMIT ? process.env.RENDER_GIT_COMMIT.slice(0, 8) : String(Date.now());

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // No inline scripts or inline event handlers: the interface uses event delegation.
      scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://tessdata.projectnaptha.com'],
      workerSrc: ["'self'", 'blob:', 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'],
      frameSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// Request id + structured, PII-free access log
app.use((req, res, next) => {
  req.id = crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', req.id);
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/healthz' || !req.path.startsWith('/api')) return;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(JSON.stringify({ level: res.statusCode >= 500 ? 'error' : 'info', at: new Date().toISOString(), rid: req.id,
      method: req.method, path: req.route ? req.baseUrl + req.route.path : req.path.replace(/[0-9a-f-]{36}/g, ':id'),
      status: res.statusCode, ms: Math.round(ms), tenant: req.user ? req.user.tenant_id : undefined }));
  });
  next();
});

// Raw bodies: Stripe and provider webhooks verify signatures over the exact bytes
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), require('./routes/billing.routes'));
app.use('/api/hooks', express.raw({ type: '*/*', limit: '5mb' }), require('./routes/hooks.routes'));

app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(A.attach);

app.get('/healthz', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    if (req.query.verbose === '1') return res.json(Object.assign({ ok: true, build: BUILD }, await scheduler.health()));
    res.type('text').send('ok');
  } catch (_) { res.status(503).type('text').send('database unavailable'); }
});

const limiter = (max, minutes) => rateLimit({
  windowMs: (minutes || 15) * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_attempts' }
});
const authLimiter = limiter(20);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot', limiter(8));
app.use('/api/auth/reset', authLimiter);
app.use('/api/auth/signup', limiter(10));
app.use('/api/auth/password', authLimiter);
app.use('/api/team/accept', authLimiter);
app.use('/api/team/invite', limiter(30, 60));
app.use(['/api/export.csv', '/api/reports/export', '/api/customers/bulk'], limiter(30, 60));
app.use('/api/inbox/send', limiter(120, 60));

app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/dashboard', require('./routes/dashboard.routes'));
app.use('/api/customers', require('./routes/customers.routes'));
app.use('/api/contracts', require('./routes/contracts.routes'));
app.use('/api/documents', require('./routes/documents.routes'));
app.use('/api/opportunities', require('./routes/opportunities.routes'));
app.use('/api/inbox', require('./routes/inbox.routes'));
app.use('/api/suggestions', require('./routes/suggestions.routes'));
app.use('/api/team', require('./routes/team.routes'));
app.use('/api/settings', require('./routes/settings.routes'));
app.use('/api/reports', require('./routes/reports.routes'));
app.use('/api/integrations', require('./routes/integrations.routes'));
app.use('/api/notifications', require('./routes/notifications.routes'));
app.use('/api/tasks', require('./routes/tasks.routes'));
app.use('/api/tags', require('./routes/tags.routes'));
app.use('/api/search', require('./routes/search.routes'));
app.use('/api/campaigns', require('./routes/campaigns.routes'));
app.use('/api/assistant', require('./routes/assistant.routes'));
app.use('/api/billing', require('./routes/billing.routes'));
app.use('/api/import', require('./routes/imports.routes'));
app.use('/api/privacy', require('./routes/privacy.routes'));
app.use('/api/cron', require('./routes/cron.routes'));
app.use('/api', require('./routes/misc.routes'));
app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

// Signed, short-lived document URLs
app.get('/files/:token', async (req, res) => {
  const t = F.verify(req.params.token);
  if (!t) return res.status(403).type('text').send('Link abgelaufen');
  // documents may be shown inside the app's own viewer (same origin), never framed elsewhere;
  // only sniffed PDFs and images are stored, served with nosniff
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  try {
    await withTenant(t.tenantId, t.userId, async (c) => {
      const doc = (await c.query('SELECT * FROM documents WHERE id = $1', [t.docId])).rows[0];
      if (!doc) return res.status(404).type('text').send('Nicht gefunden');
      await require('./routes/documents.routes').streamDoc(c, res, doc, t.disposition);
    });
  } catch (_) { if (!res.headersSent) res.status(500).type('text').send('Fehler'); }
});

// The interface: hashed asset URLs are cached, the shell never is
const pub = path.join(__dirname, '..', 'public');
const fs = require('fs');
let shell = null;
function indexHtml() {
  if (!shell || process.env.NODE_ENV !== 'production') {
    shell = fs.readFileSync(path.join(pub, 'index.html'), 'utf8').replace(/__BUILD__/g, BUILD);
  }
  return shell;
}
app.use(express.static(pub, {
  index: false,
  setHeaders: (res, file) => {
    // fonts and images are long-lived; code is revalidated on every load so a deploy never mixes versions
    if (/\.(woff2|png|svg|ico)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=2592000');
    else res.setHeader('Cache-Control', 'no-cache');
  }
}));
app.get('*', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml());
});

app.use((err, req, res, _next) => {
  const status = err instanceof HttpError ? err.status : (err.status || err.statusCode || 500);
  if (status >= 500) console.error(JSON.stringify({ level: 'error', at: new Date().toISOString(), rid: req.id, msg: err.message,
    stack: (err.stack || '').split('\n').slice(0, 4).join(' | ') }));
  if (res.headersSent) return;
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
  res.status(status).json(Object.assign({ error: status >= 500 ? 'server_error' : err.message, request_id: req.id },
    err instanceof HttpError ? err.extra || {} : {}));
});

const port = process.env.PORT || 3000;
const server = app.listen(port, () => {
  console.log('vertragsmanager listening on ' + port);
  scheduler.start();
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    scheduler.stop();
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}

module.exports = app;
