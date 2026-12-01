// modules/flights/routes/flightRoutes.js — /api/flights
//
// Public:   GET /sources · GET /places · GET /search · GET /calendar
// Signed in: price watches (the robot) and the price-alert inbox
const express = require('express');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { brand } = require('../../../core/config/brand');
const PriceWatchRepository = require('../repositories/PriceWatchRepository');
const PriceAlertRepository = require('../repositories/PriceAlertRepository');
const { getSearch, samplesBlocked, NOT_CONNECTED } = require('../services/context');
const { parseSearchQuery } = require('../services/query');
const { todayIso, daysBetween } = require('../services/time');
const { checkWatch } = require('../services/PriceWatchSweeper');
const { getPlaces } = require('../services/places');

const router = express.Router();
const MAX_ACTIVE_WATCHES = 10;
const SORTS = ['best', 'cheapest', 'fastest'];

// Searches cost supplier quota, so they get their own, tighter limit.
const searchLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });

const parse = input => parseSearchQuery(input, { defaultCurrency: brand().currency });
const live = (req, res, next) => (samplesBlocked() ? res.status(503).json({ error: NOT_CONNECTED }) : next());

router.get('/sources', (req, res) => {
  const s = getSearch();
  res.json({ demo: s.demo, sources: s.sources() });
});

// Suggestions while typing in From / To. One request per keystroke pause, so
// a looser limit than search; answers are cached.
const placesLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });

router.get('/places', placesLimiter, async (req, res) => {
  const { places, source } = await getPlaces().search(req.query.q);
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ places, source });
});

router.get('/search', searchLimiter, live, async (req, res) => {
  const parsed = parse(req.query);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const sort = SORTS.includes(req.query.sort) ? req.query.sort : 'best';
  const result = await getSearch().search(parsed.query, { sort });
  res.json(result);
});

router.get('/calendar', searchLimiter, live, async (req, res) => {
  const { origin, destination, month } = req.query;
  const currency = typeof req.query.currency === 'string' ? req.query.currency.toUpperCase() : brand().currency;
  if (![origin, destination].every(v => typeof v === 'string' && /^[A-Za-z]{3}$/.test(v))) {
    return res.status(400).json({ error: 'origin and destination must be 3-letter codes' });
  }
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return res.status(400).json({ error: 'month must be YYYY-MM' });
  }
  const thisMonth = todayIso().slice(0, 7);
  if (month < thisMonth || daysBetween(todayIso(), `${month}-01`) > 360) {
    return res.status(400).json({ error: 'month must be within the next 12 months' });
  }
  if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'currency must be a 3-letter code' });
  const result = await getSearch().calendar({
    origin: origin.toUpperCase(), destination: destination.toUpperCase(), month, currency,
  });
  res.json({ origin: origin.toUpperCase(), destination: destination.toUpperCase(), month, currency, ...result });
});

// ── Price watches ──────────────────────────────────────────────────────
const owns = (w, user) => w && String(w.userId) === String(user._id);

function parseTarget(v) {
  if (v === undefined) return { ok: true, value: undefined };
  if (v === null) return { ok: true, value: null };
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 10_000_000) {
    return { ok: false, error: 'targetPrice must be a positive number or null' };
  }
  return { ok: true, value: Math.round(v) };
}

router.post('/watches', authenticate, live, async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
  if (!body) return res.status(400).json({ error: 'Request body must be a JSON object' });
  const parsed = parse(body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const target = parseTarget(body.targetPrice);
  if (!target.ok) return res.status(400).json({ error: target.error });

  if (await PriceWatchRepository.countActiveByUser(req.user._id) >= MAX_ACTIVE_WATCHES) {
    return res.status(409).json({ error: `You can have up to ${MAX_ACTIVE_WATCHES} active price watches` });
  }
  const q = parsed.query;
  const watch = await PriceWatchRepository.create({
    userId: req.user._id, origin: q.origin, destination: q.destination, depart: q.depart, return: q.return,
    flex: q.flex, adults: q.adults, children: q.children, infants: q.infants, cabin: q.cabin,
    maxStops: q.maxStops, currency: q.currency, targetPrice: target.value ?? null, nextCheckAt: new Date(),
  });
  // First check straight away so the traveller sees today's price immediately.
  let firstCheck = null;
  try { firstCheck = await checkWatch(watch); } catch (e) { /* the sweeper will retry */ }
  res.status(201).json({ watch: await PriceWatchRepository.findById(watch._id), firstCheck: firstCheck && { price: firstCheck.price } });
});

router.get('/watches', authenticate, async (req, res) => {
  res.json({ watches: await PriceWatchRepository.findByUser(req.user._id) });
});

router.get('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await PriceWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Price watch not found' });
  res.json({ watch: w });
});

router.patch('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await PriceWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Price watch not found' });
  const body = req.body || {};
  const fields = {};
  if (body.status !== undefined) {
    if (!['active', 'paused'].includes(body.status)) return res.status(400).json({ error: 'status must be active or paused' });
    if (w.status === 'expired') return res.status(409).json({ error: 'This watch has expired; create a new one' });
    if (body.status === 'active' && w.status !== 'active' &&
        await PriceWatchRepository.countActiveByUser(req.user._id) >= MAX_ACTIVE_WATCHES) {
      return res.status(409).json({ error: `You can have up to ${MAX_ACTIVE_WATCHES} active price watches` });
    }
    fields.status = body.status;
    if (body.status === 'active') fields.nextCheckAt = new Date();
  }
  const target = parseTarget(body.targetPrice);
  if (!target.ok) return res.status(400).json({ error: target.error });
  if (target.value !== undefined) { fields.targetPrice = target.value; fields.lastAlertPrice = null; }
  if (Object.keys(fields).length === 0) return res.status(400).json({ error: 'Nothing to update' });
  res.json({ watch: await PriceWatchRepository.update(w._id, fields) });
});

router.delete('/watches/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const w = await PriceWatchRepository.findById(req.params.id);
  if (!owns(w, req.user)) return res.status(404).json({ error: 'Price watch not found' });
  await PriceWatchRepository.remove(w._id);
  res.status(204).end();
});

// ── Alert inbox ─────────────────────────────────────────────────────────
router.get('/alerts', authenticate, async (req, res) => {
  const alerts = await PriceAlertRepository.findByUser(req.user._id, { unreadOnly: req.query.unread === 'true' });
  res.json({ alerts });
});

router.patch('/alerts/:id/read', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const a = await PriceAlertRepository.markRead(req.params.id, req.user._id);
  if (!a) return res.status(404).json({ error: 'Alert not found' });
  res.json({ alert: a });
});

module.exports = router;
