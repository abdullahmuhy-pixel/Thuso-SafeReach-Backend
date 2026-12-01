// modules/appointments/routes/workerRoutes.js — /api/appointments/worker
// Used only by the slotwatch worker (workers/slotwatch), authenticated with a
// shared token (APPOINTMENTS_WORKER_TOKEN, at least 32 characters).
//
//   GET  /watches  active watches, identity decrypted, for the worker to check
//   POST /results  { watchIds: [...], status, slots: [...], message }
const crypto = require('crypto');
const express = require('express');
const { decryptJson } = require('../../../core/services/FieldCipher');
const AppointmentWatchRepository = require('../repositories/AppointmentWatchRepository');
const { processResult, workerState } = require('../services/results');
const { STATUSES } = require('../services/rules');

const router = express.Router();
const ID = /^[a-f0-9]{24}$/i;

function workerAuth(req, res, next) {
  const expected = process.env.APPOINTMENTS_WORKER_TOKEN || '';
  if (expected.length < 32) return res.status(503).json({ error: 'Appointments worker is not configured' });
  const header = req.headers.authorization || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Invalid worker token' });
  workerState.lastSeenAt = new Date();
  next();
}

router.use(workerAuth);

router.get('/watches', async (req, res) => {
  const list = await AppointmentWatchRepository.findActiveWithIdentity();
  const watches = [];
  for (const w of list) {
    try {
      watches.push({
        id: String(w._id), provider: w.provider, province: w.province, procedure: w.procedure,
        office: w.office, depth: w.depth, identity: decryptJson(w.identityEnc),
        lastCheckedAt: w.lastCheckedAt ? new Date(w.lastCheckedAt).toISOString() : null, // checker serves the longest wait first
      });
    } catch (e) {
      console.error(`[appointments] cannot decrypt identity for watch ${w._id}: ${e.message}`);
    }
  }
  res.json({ watches });
});

router.post('/results', async (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.watchIds) || b.watchIds.length === 0 || b.watchIds.length > 200 || !b.watchIds.every(id => typeof id === 'string' && ID.test(id))) {
    return res.status(400).json({ error: 'watchIds must be a list of watch ids' });
  }
  if (!STATUSES.includes(b.status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  if (b.slots !== undefined && !Array.isArray(b.slots)) return res.status(400).json({ error: 'slots must be a list' });
  const now = new Date();
  const results = [];
  for (const id of b.watchIds) results.push(await processResult(id, { status: b.status, slots: b.slots || [], message: b.message }, now));
  workerState.lastResultAt = now;
  workerState.results += 1;
  res.json({ processed: results.filter(r => !r.skipped).length, results });
});

module.exports = router;
