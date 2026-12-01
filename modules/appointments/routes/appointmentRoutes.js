// modules/appointments/routes/appointmentRoutes.js — /api/appointments
//
// Public:      GET /catalog
// Signed in:   watches (create, list, get, update, delete) and the alert inbox
// Staff desk:  GET /desk (coordinators: their branch; admins: all)
const express = require('express');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { encryptJson } = require('../../../core/services/FieldCipher');
const { scopeFor, canAccess } = require('../../safety/services/BranchScope');
const AppointmentWatchRepository = require('../repositories/AppointmentWatchRepository');
const AppointmentAlertRepository = require('../repositories/AppointmentAlertRepository');
const { publicCatalog } = require('../catalog');
const { validateWatchInput, validateFilters, identityHint, watchTitle } = require('../services/rules');
const { workerState } = require('../services/results');

const router = express.Router();

// Every watch means real checks against a public portal, so they are capped.
// Agents (coordinators) and admins run watches for customers and get more.
const MAX_ACTIVE = { member: 3, coordinator: 25, admin: 25 };
// Agency accounts watch for several clients at once.
const limitFor = user => (user.role === 'member' && user.accountType === 'agency' ? 50 : MAX_ACTIVE[user.role] || 3);

// What a traveller or agent sees: never the encrypted identity.
function view(w) {
  const o = typeof w.toObject === 'function' ? w.toObject() : { ...w };
  delete o.identityEnc;
  return { ...o, title: watchTitle(o) };
}

const owns = (w, user) => w && String(w.userId && w.userId._id ? w.userId._id : w.userId) === String(user._id);

router.get('/catalog', (req, res) => res.json(publicCatalog()));

router.post('/watches', authenticate, async (req, res) => {
  const v = validateWatchInput(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  if (await AppointmentWatchRepository.countActiveByUser(req.user._id) >= limitFor(req.user)) {
    return res.status(409).json({ error: `You can have up to ${limitFor(req.user)} active appointment watches` });
  }
  const w = await AppointmentWatchRepository.create({
    ...v.watch,
    userId: req.user._id,
    ngoBranch: req.user.ngoBranch || null,
    identityEnc: encryptJson(v.identity),
    identityHint: identityHint(v.identity),
    consentAt: new Date(),
  });
  res.status(201).json({ watch: view(w) });
});

router.get('/watches', authenticate, async (req, res) => {
  const list = await AppointmentWatchRepository.findByUser(req.user._id);
  res.json({ watches: list.map(view) });
});

router.get('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await AppointmentWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Appointment watch not found' });
  res.json({ watch: view(w) });
});

router.patch('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await AppointmentWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Appointment watch not found' });
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const fields = {};

  if (b.status !== undefined) {
    if (!['active', 'paused'].includes(b.status)) return res.status(400).json({ error: 'status must be active or paused' });
    if (b.status === 'active' && w.status !== 'active' &&
        await AppointmentWatchRepository.countActiveByUser(req.user._id) >= limitFor(req.user)) {
      return res.status(409).json({ error: `You can have up to ${limitFor(req.user)} active appointment watches` });
    }
    fields.status = b.status;
  }
  if (b.filters !== undefined) {
    const f = validateFilters(b.filters);
    if (!f.ok) return res.status(400).json({ error: f.error });
    const dateFilter = ['withinDays', 'weekdays', 'timeFrom', 'timeTo'].some(k => f.value[k] !== undefined);
    if (dateFilter && w.depth !== 'slots') return res.status(400).json({ error: 'date and time filters need depth "slots"' });
    fields.filters = f.value;
    fields.activeSlots = []; // re-evaluate open slots against the new filters
  }
  if (b.realertMinutes !== undefined) {
    if (!Number.isInteger(b.realertMinutes) || b.realertMinutes < 10 || b.realertMinutes > 720) {
      return res.status(400).json({ error: 'realertMinutes must be 10 to 720' });
    }
    fields.realertMinutes = b.realertMinutes;
  }
  if (b.notifyGone !== undefined) {
    if (typeof b.notifyGone !== 'boolean') return res.status(400).json({ error: 'notifyGone must be true or false' });
    fields.notifyGone = b.notifyGone;
  }
  if (b.label !== undefined) {
    if (b.label !== null && (typeof b.label !== 'string' || b.label.length > 80)) return res.status(400).json({ error: 'label must be up to 80 characters' });
    fields.label = b.label ? b.label.trim() : null;
  }
  if (Object.keys(fields).length === 0) return res.status(400).json({ error: 'Nothing to update' });
  res.json({ watch: view(await AppointmentWatchRepository.update(w._id, fields)) });
});

// Deleting a watch deletes the stored identity with it (right to erasure).
router.delete('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await AppointmentWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Appointment watch not found' });
  await AppointmentWatchRepository.remove(w._id);
  res.status(204).end();
});

router.get('/alerts', authenticate, async (req, res) => {
  const alerts = await AppointmentAlertRepository.findByUser(req.user._id, { unreadOnly: req.query.unread === 'true' });
  res.json({ alerts });
});

router.patch('/alerts/:id/read', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const a = await AppointmentAlertRepository.markRead(req.params.id, req.user._id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  res.json({ alert: a });
});

// ── Staff desk ─────────────────────────────────────────────────────────────
router.get('/desk', authenticate, requireRole('coordinator', 'admin'), async (req, res) => {
  const scope = scopeFor(req.user);
  const watches = (await AppointmentWatchRepository.listForDesk({ branchId: scope.branchId }))
    .filter(w => canAccess(req.user, w.ngoBranch))
    .map(view);
  const byStatus = {};
  for (const w of watches) byStatus[w.lastStatus || 'not_checked'] = (byStatus[w.lastStatus || 'not_checked'] || 0) + 1;
  res.json({
    worker: { ...workerState, connected: !!workerState.lastSeenAt && Date.now() - new Date(workerState.lastSeenAt) < 30 * 60000 },
    summary: { total: watches.length, active: watches.filter(w => w.status === 'active').length,
      withOpenSlots: watches.filter(w => (w.activeSlots || []).length > 0).length, byStatus },
    watches,
  });
});

module.exports = router;
