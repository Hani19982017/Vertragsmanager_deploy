/**
 * Document library (specification 5.6). Uploads are validated server-side
 * (declared type and magic bytes, 15 MB), stored encrypted (AES-256-GCM via
 * STORAGE_KEY) and served only through the authenticated API or a signed,
 * short-lived URL. Replacing a document keeps the old version.
 */
const router = require('express').Router();
const multer = require('multer');
const A = require('../auth');
const P = require('../permissions');
const S = require('../storage');
const F = require('../files');
const { logEvent } = require('../events');
const { ok, fail, asyncH, str, int, uuid, idParam } = require('../util');

const ALLOWED = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'message/rfc822'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_r, f, cb) => cb(null, ALLOWED.includes(f.mimetype))
});

router.use(A.requireAuth);
idParam(router);

const DOC_TYPES = ['contract', 'confirmation', 'rejection', 'price_increase', 'cancellation', 'invoice', 'letter', 'other'];

async function canDownload(c, req, doc) {
  if (!A.ownOnly(req, 'documents.download')) return true;
  if (doc.uploaded_by === req.user.id) return true;
  if (!doc.customer_id) return false;
  const r = await c.query('SELECT assigned_user_id FROM customers WHERE id = $1', [doc.customer_id]);
  return r.rowCount && r.rows[0].assigned_user_id === req.user.id;
}

// POST /api/documents (multipart: file, customer_id, contract_id, extracted_text, extracted_data, version_of, doc_type)
router.post('/', A.requirePerm('documents.upload'), (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return fail(res, err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'upload_failed');
    next();
  });
}, asyncH(async (req, res) => {
  if (!req.file) return fail(res, 400, 'file_required_or_type_not_allowed');
  if (!F.sniff(req.file.buffer, req.file.mimetype)) return fail(res, 400, 'file_content_mismatch');
  let extracted = null;
  if (req.body.extracted_data) {
    try { extracted = JSON.parse(req.body.extracted_data); } catch (_) { extracted = null; }
  }
  const versionOf = uuid(req.body.version_of);
  const storageKey = await S.put(req.file.originalname, req.file.buffer);
  const out = await A.scope(req, async (c) => {
    let prev = null;
    if (versionOf) {
      prev = (await c.query('SELECT * FROM documents WHERE id = $1', [versionOf])).rows[0];
      if (!prev) return { err: 'not_found' };
    }
    const customerId = uuid(req.body.customer_id) || (prev && prev.customer_id) || null;
    const contractId = uuid(req.body.contract_id) || (prev && prev.contract_id) || null;
    const row = (await c.query(
      `INSERT INTO documents
        (tenant_id, customer_id, contract_id, file_name, storage_key, mime_type, size_bytes, extraction_status,
         extracted_data, extracted_text, uploaded_by, version_of, version, doc_type, inbox_message_id)
       VALUES (current_setting('app.tenant_id')::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id, file_name, mime_type, size_bytes, created_at, version, version_of, customer_id, contract_id`,
      [customerId, contractId, (req.file.originalname || 'dokument').slice(0, 200), storageKey, req.file.mimetype,
       req.file.size, req.body.extracted_text ? 'extracted' : 'pending', extracted ? JSON.stringify(extracted) : null,
       String(req.body.extracted_text || '').slice(0, 200000), req.user.id,
       prev ? (prev.version_of || prev.id) : null, prev ? prev.version + 1 : 1,
       DOC_TYPES.includes(req.body.doc_type) ? req.body.doc_type : (prev ? prev.doc_type : null),
       uuid(req.body.inbox_message_id)])).rows[0];
    if (prev && contractId) {
      await c.query('UPDATE contracts SET source_document_id = $1 WHERE id = $2 AND source_document_id = $3',
        [row.id, contractId, prev.id]);
    }
    await logEvent(c, req, prev ? 'document.version' : 'document.uploaded',
      { customer_id: customerId, contract_id: contractId, payload: { name: row.file_name, version: row.version } });
    return { row };
  });
  if (out.err) { await S.del(storageKey).catch(() => {}); return fail(res, 404, out.err); }
  ok(res, out.row);
}));

// GET /api/documents?q=&sector=&provider=&customer_id=&year=&status=&type=&unlinked=1&all_versions=1
router.get('/', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const q = str(req.query.q, 120);
  const p = [];
  let w = 'WHERE d.archived_at IS NULL';
  if (req.query.archived === '1') w = 'WHERE d.archived_at IS NOT NULL';
  if (req.query.all_versions !== '1') {
    w += ' AND NOT EXISTS (SELECT 1 FROM documents n WHERE n.archived_at IS NULL AND n.version_of = coalesce(d.version_of, d.id) AND n.version > d.version)';
  }
  if (q) {
    p.push(q); p.push('%' + q.toLowerCase() + '%');
    w += ` AND (to_tsvector('german', coalesce(d.extracted_text,'')) @@ plainto_tsquery('german', $${p.length - 1})
               OR lower(d.file_name) LIKE $${p.length}
               OR lower(coalesce(cu.first_name,'') || ' ' || coalesce(cu.last_name,'')) LIKE $${p.length})`;
  }
  if (['energy', 'telecom', 'insurance'].includes(req.query.sector)) { p.push(req.query.sector); w += ` AND k.sector::text = $${p.length}`; }
  if (req.query.provider) { p.push(String(req.query.provider).toLowerCase()); w += ` AND lower(coalesce(k.provider_name,'')) = $${p.length}`; }
  if (uuid(req.query.customer_id)) { p.push(req.query.customer_id); w += ` AND d.customer_id = $${p.length}`; }
  if (/^\d{4}$/.test(req.query.year || '')) { p.push(parseInt(req.query.year, 10)); w += ` AND extract(year FROM d.created_at) = $${p.length}`; }
  if (['pending', 'extracted', 'verified', 'failed'].includes(req.query.status)) { p.push(req.query.status); w += ` AND d.extraction_status::text = $${p.length}`; }
  if (DOC_TYPES.includes(req.query.type)) { p.push(req.query.type); w += ` AND d.doc_type = $${p.length}`; }
  if (req.query.unlinked === '1') w += ' AND d.contract_id IS NULL';
  const limit = Math.min(int(req.query.limit, 300), 1000);
  const rows = await A.scope(req, (c) => c.query(
    `SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.created_at, d.customer_id, d.contract_id,
            d.extraction_status, d.version, d.version_of, d.doc_type,
            cu.first_name, cu.last_name, k.service_type, k.sector, k.provider_name,
            ${q ? `ts_headline('german', left(coalesce(d.extracted_text,''), 20000), plainto_tsquery('german', $1),
                     'MaxWords=18, MinWords=6, StartSel=«, StopSel=»')` : 'NULL'} AS hit
       FROM documents d
       LEFT JOIN customers cu ON cu.id = d.customer_id
       LEFT JOIN contracts k ON k.id = d.contract_id
       ${w}
      ORDER BY d.created_at DESC LIMIT ${limit}`, p));
  ok(res, rows.rows);
}));

// GET /api/documents/missing — open contracts without any document (data quality)
router.get('/missing', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const rows = await A.scope(req, (c) => c.query(
    `SELECT k.id, k.customer_id, k.service_type, k.provider_name, k.cancel_deadline,
            (k.cancel_deadline - CURRENT_DATE) AS days_remaining, cu.first_name, cu.last_name
       FROM contracts k JOIN customers cu ON cu.id = k.customer_id
      WHERE k.archived_at IS NULL AND k.status IN ('active','renewal_due','contacted')
        AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.contract_id = k.id AND d.archived_at IS NULL)
      ORDER BY k.cancel_deadline LIMIT 500`));
  ok(res, rows.rows);
}));

// GET /api/documents/:id — metadata, extracted text and all versions
router.get('/:id', A.requirePerm('customers.view.own'), asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const d = (await c.query(
      `SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.created_at, d.customer_id, d.contract_id,
              d.extraction_status, d.extracted_text, d.extracted_data, d.version, d.version_of, d.doc_type,
              d.archived_at, d.verified_at, u.name AS uploaded_by_name, v.name AS verified_by_name,
              cu.first_name, cu.last_name, k.service_type, k.provider_name
         FROM documents d
         LEFT JOIN users u ON u.id = d.uploaded_by AND u.tenant_id = d.tenant_id
         LEFT JOIN users v ON v.id = d.verified_by AND v.tenant_id = d.tenant_id
         LEFT JOIN customers cu ON cu.id = d.customer_id
         LEFT JOIN contracts k ON k.id = d.contract_id
        WHERE d.id = $1`, [req.params.id])).rows[0];
    if (!d) return null;
    const root = d.version_of || d.id;
    const versions = (await c.query(
      `SELECT d.id, d.file_name, d.version, d.created_at, d.size_bytes, u.name AS uploaded_by_name
         FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by AND u.tenant_id = d.tenant_id
        WHERE d.id = $1 OR d.version_of = $1 ORDER BY d.version DESC`, [root])).rows;
    return { document: d, versions };
  });
  if (!out) return fail(res, 404, 'not_found');
  ok(res, out);
}));

async function streamDoc(c, res, doc, disposition) {
  const buf = await S.get(doc.storage_key);
  if (!buf) return fail(res, 410, 'file_missing');
  res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', disposition + "; filename*=UTF-8''" + encodeURIComponent(doc.file_name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
}

// GET /api/documents/:id/file — authenticated stream
router.get('/:id/file', A.requirePerm('documents.download'), asyncH(async (req, res) => {
  await A.scope(req, async (c) => {
    const doc = (await c.query('SELECT * FROM documents WHERE id = $1', [req.params.id])).rows[0];
    if (!doc) return fail(res, 404, 'not_found');
    if (!(await canDownload(c, req, doc))) return fail(res, 403, 'forbidden');
    await streamDoc(c, res, doc, req.query.download === '1' ? 'attachment' : 'inline');
  });
}));

// GET /api/documents/:id/link — a signed URL valid for five minutes
router.get('/:id/link', A.requirePerm('documents.download'), asyncH(async (req, res) => {
  const out = await A.scope(req, async (c) => {
    const doc = (await c.query('SELECT id, uploaded_by, customer_id FROM documents WHERE id = $1', [req.params.id])).rows[0];
    if (!doc) return { err: 'not_found' };
    if (!(await canDownload(c, req, doc))) return { err: 'forbidden' };
    return {};
  });
  if (out.err) return fail(res, out.err === 'not_found' ? 404 : 403, out.err);
  const token = F.sign(req.user.tenant_id, req.params.id, req.user.id, 300,
    req.query.download === '1' ? 'attachment' : 'inline');
  ok(res, { url: '/files/' + token, expires_in: 300 });
}));

// PATCH /api/documents/:id — link to customer/contract, type, verification, extracted text
router.patch('/:id', A.requirePerm('documents.upload'), asyncH(async (req, res) => {
  const b = req.body || {};
  const sets = [], p = [];
  const push = (col, v) => { p.push(v); sets.push(col + ' = $' + p.length); };
  if (b.customer_id !== undefined) push('customer_id', uuid(b.customer_id));
  if (b.contract_id !== undefined) push('contract_id', uuid(b.contract_id));
  if (b.doc_type !== undefined) push('doc_type', DOC_TYPES.includes(b.doc_type) ? b.doc_type : null);
  if (b.extracted_text !== undefined) { push('extracted_text', String(b.extracted_text || '').slice(0, 200000)); sets.push(`extraction_status = CASE WHEN extraction_status = 'pending' THEN 'extracted' ELSE extraction_status END`); }
  if (b.verified === true) { sets.push(`extraction_status = 'verified'`); push('verified_by', req.user.id); sets.push('verified_at = now()'); }
  if (b.extraction_failed === true) sets.push(`extraction_status = 'failed'`);
  if (!sets.length) return fail(res, 400, 'nothing_to_update');
  p.push(req.params.id);
  const r = await A.scope(req, async (c) => {
    const x = await c.query(`UPDATE documents SET ${sets.join(', ')} WHERE id = $${p.length}
                             RETURNING id, customer_id, contract_id, extraction_status, doc_type`, p);
    if (x.rowCount && (b.customer_id !== undefined || b.contract_id !== undefined))
      await logEvent(c, req, 'document.linked', { customer_id: x.rows[0].customer_id, contract_id: x.rows[0].contract_id });
    return x;
  });
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res, r.rows[0]);
}));

async function setArchived(req, res, hide) {
  const r = await A.scope(req, async (c) => {
    const x = await c.query(`UPDATE documents SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END
                              WHERE id = $1 RETURNING id, customer_id, file_name`, [req.params.id, hide]);
    if (x.rowCount) await logEvent(c, req, hide ? 'document.hidden' : 'document.restored',
      { customer_id: x.rows[0].customer_id, payload: { name: x.rows[0].file_name } });
    return x;
  });
  if (!r.rowCount) return fail(res, 404, 'not_found');
  ok(res);
}
router.post('/:id/archive', A.requirePerm('documents.upload'), asyncH((req, res) => setArchived(req, res, true)));
router.post('/:id/restore', A.requirePerm('documents.upload'), asyncH((req, res) => setArchived(req, res, false)));

module.exports = router;
module.exports.streamDoc = streamDoc;
