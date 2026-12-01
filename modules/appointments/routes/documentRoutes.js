// modules/appointments/routes/documentRoutes.js — upload documents for a
// service, see them arranged on the service's checklist, and let agents
// review them. Mounted under /api/appointments.
//
// Signed in:  GET    /documents?serviceId=&clientId=        checklist with files
//             POST   /documents?serviceId=&name=&key=&expiresOn=&clientId=
//                    (body: the file itself, up to 10 MB)
//             PATCH  /documents/:id         { key, expiresOn }  re-file or date it
//             DELETE /documents/:id
//             GET    /documents/:id/file    download
//             POST   /documents/not-applicable  { serviceId, clientId, key, value }
// Staff desk: GET    /desk/requests/:id/documents
//             PATCH  /desk/documents/:id    { status, note }
//             GET    /desk/documents/:id/file
const express = require('express');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { encryptBuffer, decryptBuffer } = require('../../../core/services/FieldCipher');
const { canAccess } = require('../../safety/services/BranchScope');
const DocumentRepository = require('../repositories/DocumentRepository');
const ServiceRequestRepository = require('../repositories/ServiceRequestRepository');
const { byId } = require('../services/serviceCatalog');
const { resolveClient } = require('../services/clientAccess');
const D = require('../services/documents');

const router = express.Router();
const today = () => new Date().toISOString().slice(0, 10);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const idOf = v => (v && v._id ? String(v._id) : v ? String(v) : null);

function publicFile(f) {
  return {
    _id: f._id, serviceId: f.serviceId, checklistKey: f.checklistKey, label: f.label, fileName: f.fileName,
    mimeType: f.mimeType, size: f.size, expiresOn: f.expiresOn, status: f.status, reviewNote: f.reviewNote,
    createdAt: f.createdAt, clientId: f.clientId || null,
  };
}

// Which folder a request is about: the signed-in user's own, or one of their
// agency clients'. Answers { key } or { status, error }.
async function folderFor(req, serviceId, clientId) {
  const service = byId(serviceId);
  if (!service) return { status: 400, error: 'Unknown service' };
  const client = await resolveClient(req.user, clientId);
  if (client.error) return client;
  return { service, key: { ownerId: req.user._id, clientId: client.clientId, serviceId: service.id } };
}

async function view(service, key) {
  const files = (await DocumentRepository.listFolder(key)).map(publicFile);
  const na = await DocumentRepository.notApplicable(key);
  return D.buildChecklist(service, files, na, today());
}

async function ownFile(req) {
  const f = await DocumentRepository.findById(req.params.id);
  return f && idOf(f.ownerId) === String(req.user._id) ? f : null;
}

function sendFile(res, f, buf, downloadName) {
  res.set({
    'Content-Type': f.mimeType,
    'Content-Length': String(buf.length),
    'Content-Disposition': `attachment; filename="${(downloadName || f.fileName).replace(/"/g, '')}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.end(buf);
}

router.get('/documents', authenticate, async (req, res) => {
  const folder = await folderFor(req, req.query.serviceId, req.query.clientId);
  if (folder.error) return res.status(folder.status).json({ error: folder.error });
  res.json({ checklist: await view(folder.service, folder.key), limits: { maxFileBytes: D.MAX_FILE_BYTES, maxFiles: D.MAX_FILES_PER_FOLDER } });
});

router.post('/documents', authenticate, express.raw({ type: () => true, limit: D.MAX_FILE_BYTES }), async (req, res) => {
  const folder = await folderFor(req, req.query.serviceId, req.query.clientId);
  if (folder.error) return res.status(folder.status).json({ error: folder.error });
  const buf = Buffer.isBuffer(req.body) ? req.body : null;
  if (!buf || !buf.length) return res.status(400).json({ error: 'Choose a file to upload' });
  const type = D.sniffType(buf);
  if (!type) return res.status(415).json({ error: 'Upload a PDF or a photo (JPEG, PNG, WebP or HEIC)' });
  if (req.query.expiresOn && !isDate(req.query.expiresOn)) return res.status(400).json({ error: 'expiresOn must be a date (YYYY-MM-DD)' });

  if (await DocumentRepository.countFolder(folder.key) >= D.MAX_FILES_PER_FOLDER) {
    return res.status(409).json({ error: `You can keep up to ${D.MAX_FILES_PER_FOLDER} files for one service. Delete some first.` });
  }
  if (await DocumentRepository.bytesForOwner(req.user._id) + buf.length > D.MAX_BYTES_PER_OWNER) {
    return res.status(409).json({ error: 'Your document storage is full (100 MB). Delete files you no longer need.' });
  }

  const checklist = D.checklistFor(folder.service);
  const fileName = D.cleanFileName(req.query.name);
  // The traveller's choice wins; otherwise suggest a line from the file name.
  let key = typeof req.query.key === 'string' && req.query.key ? req.query.key : null;
  let suggested = false;
  if (key === 'other') key = null;
  else if (key && !checklist.some(i => i.key === key)) return res.status(400).json({ error: 'Unknown checklist item' });
  else if (!key) { key = D.suggestKey(fileName, checklist); suggested = !!key; }
  const item = checklist.find(i => i.key === key);

  const doc = await DocumentRepository.create({
    ownerId: req.user._id, clientId: folder.key.clientId, ngoBranch: req.user.ngoBranch || null, serviceId: folder.service.id,
    checklistKey: key, label: item ? item.label : null, fileName, mimeType: type.mime, size: buf.length,
    expiresOn: req.query.expiresOn || null,
  }, encryptBuffer(buf));
  res.status(201).json({ document: publicFile(doc), suggested, checklist: await view(folder.service, folder.key) });
});

router.patch('/documents/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const f = await ownFile(req);
  if (!f) return res.status(404).json({ error: 'Document not found' });
  const service = byId(f.serviceId);
  const b = req.body || {};
  const fields = {};
  if (b.key !== undefined) {
    if (b.key === null || b.key === 'other') { fields.checklistKey = null; fields.label = null; }
    else {
      const item = D.checklistFor(service).find(i => i.key === b.key);
      if (!item) return res.status(400).json({ error: 'Unknown checklist item' });
      fields.checklistKey = item.key; fields.label = item.label;
    }
  }
  if (b.expiresOn !== undefined) {
    if (b.expiresOn !== null && b.expiresOn !== '' && !isDate(b.expiresOn)) return res.status(400).json({ error: 'expiresOn must be a date (YYYY-MM-DD)' });
    fields.expiresOn = b.expiresOn || null;
  }
  if (!Object.keys(fields).length) return res.status(400).json({ error: 'Nothing to update' });
  // A re-filed or re-dated document goes back to the agent for review.
  fields.status = 'uploaded'; fields.reviewNote = null;
  await DocumentRepository.update(f._id, fields);
  res.json({ checklist: await view(service, { ownerId: f.ownerId, clientId: f.clientId, serviceId: f.serviceId }) });
});

router.delete('/documents/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const f = await ownFile(req);
  if (!f) return res.status(404).json({ error: 'Document not found' });
  await DocumentRepository.remove(f._id);
  res.json({ checklist: await view(byId(f.serviceId), { ownerId: f.ownerId, clientId: f.clientId, serviceId: f.serviceId }) });
});

router.get('/documents/:id/file', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const f = await ownFile(req);
  if (!f) return res.status(404).json({ error: 'Document not found' });
  sendFile(res, f, decryptBuffer(await DocumentRepository.blob(f._id)));
});

router.post('/documents/not-applicable', authenticate, async (req, res) => {
  const b = req.body || {};
  const folder = await folderFor(req, b.serviceId, b.clientId);
  if (folder.error) return res.status(folder.status).json({ error: folder.error });
  if (!D.checklistFor(folder.service).some(i => i.key === b.key)) return res.status(400).json({ error: 'Unknown checklist item' });
  await DocumentRepository.setNotApplicable(folder.key, b.key, b.value !== false);
  res.json({ checklist: await view(folder.service, folder.key) });
});

// ── Staff desk ─────────────────────────────────────────────────────────────
const staff = [authenticate, requireRole('coordinator', 'admin')];

router.get('/desk/requests/:id/documents', ...staff, validateParams({ id: 'mongoId' }), async (req, res) => {
  const r = await ServiceRequestRepository.findById(req.params.id);
  if (!r || !canAccess(req.user, r.ngoBranch)) return res.status(404).json({ error: 'Request not found' });
  const service = byId(r.serviceId);
  const checklist = await view(service, { ownerId: idOf(r.userId), clientId: idOf(r.clientId), serviceId: r.serviceId });
  // Download names in checklist order, so the pack prints in the right order.
  for (const item of checklist.items) item.files.forEach(f => { f.packName = D.packName(item.number, item.label, f.fileName.split('.').pop() || 'pdf'); });
  res.json({ checklist });
});

async function staffFile(req) {
  const f = await DocumentRepository.findById(req.params.id);
  return f && canAccess(req.user, f.ngoBranch) ? f : null;
}

router.get('/desk/documents/:id/file', ...staff, validateParams({ id: 'mongoId' }), async (req, res) => {
  const f = await staffFile(req);
  if (!f) return res.status(404).json({ error: 'Document not found' });
  sendFile(res, f, decryptBuffer(await DocumentRepository.blob(f._id)), typeof req.query.as === 'string' ? D.cleanFileName(req.query.as) : null);
});

router.patch('/desk/documents/:id', ...staff, validateParams({ id: 'mongoId' }), async (req, res) => {
  const f = await staffFile(req);
  if (!f) return res.status(404).json({ error: 'Document not found' });
  const { status, note } = req.body || {};
  if (!['accepted', 'needs_replacement'].includes(status)) return res.status(400).json({ error: 'status must be accepted or needs_replacement' });
  const text = typeof note === 'string' ? note.trim().slice(0, 300) : '';
  if (status === 'needs_replacement' && !text) return res.status(400).json({ error: 'Say what is wrong so the traveller can fix it' });
  const u = await DocumentRepository.update(f._id, { status, reviewNote: text || null, reviewedBy: req.user._id });
  res.json({ document: publicFile(u) });
});

module.exports = router;
