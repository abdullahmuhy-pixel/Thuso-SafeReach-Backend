// modules/agency/routes/staffRoutes.js — /api/agency (agents and admins)
// Customers, trips, quotes, bookings, payments and reports. Branch-scoped:
// agents see their branch and unassigned records, admins see everything.
const express = require('express');
const { notifyLater, quoteMessage } = require('../../../core/push/notify');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { brand } = require('../../../core/config/brand');
const { scopeFor, canAccess } = require('../../safety/services/BranchScope');
const UserRepository = require('../../accounts/repositories/UserRepository');
const AgencyRepository = require('../repositories/AgencyRepository');
const rules = require('../services/rules');
const { LINE_KINDS, CURRENCIES } = require('../services/money');
const paystack = require('../services/paystack');
const { refreshStatus, todayIso } = require('../services/bookings');
const { publish } = require('../../../core/events');

const router = express.Router();
router.use(authenticate, requireRole('coordinator', 'admin'));

const vatDefault = () => { const v = Number(process.env.AGENCY_VAT_RATE || 0); return Number.isFinite(v) && v >= 0 && v <= 0.25 ? v : 0; };
const branchOf = req => scopeFor(req.user).branchId;
const idParam = validateParams({ id: 'mongoId' });

// Loads a record and hides other branches' records as "not found".
async function load(res, req, finder, id, label) {
  const rec = await finder(id);
  if (!rec || !canAccess(req.user, rec.ngoBranch)) { res.status(404).json({ error: `${label} not found` }); return null; }
  return rec;
}

router.get('/config', (req, res) => res.json({
  currency: brand().currency, currencies: CURRENCIES, lineKinds: LINE_KINDS, vatRate: vatDefault(),
  onlinePayments: paystack.configured(), tripStatuses: rules.TRIP_STATUSES, itemKinds: rules.ITEM_KINDS, manualMethods: rules.MANUAL_METHODS,
}));

// ── Customers ──────────────────────────────────────────────────────────────
router.get('/customers', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  res.json({ customers: await AgencyRepository.listCustomers({ branchId: branchOf(req), q }) });
});

// A matching traveller account is only suggested, never linked automatically:
// phone numbers are not verified at sign-up, so an agent confirms the link.
async function suggestion(c) {
  if (c.userId || !c.phoneNumber) return null;
  const u = await UserRepository.findByPhone(c.phoneNumber);
  return u && u.role === 'member' ? { userId: u._id, fullName: u.fullName, createdAt: u.createdAt } : null;
}

router.post('/customers', async (req, res) => {
  const v = rules.validateCustomer(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  const c = await AgencyRepository.createCustomer({ ...v.value, ngoBranch: req.user.ngoBranch || null, createdBy: req.user._id });
  res.status(201).json({ customer: c, suggestedAccount: await suggestion(c) });
});

router.get('/customers/:id', idParam, async (req, res) => {
  const c = await load(res, req, id => AgencyRepository.findCustomer(id), req.params.id, 'Customer');
  if (!c) return;
  const [trips, quotes, bookings] = await Promise.all([
    AgencyRepository.listTrips({ customerId: c._id }), AgencyRepository.listQuotes({ customerId: c._id }), AgencyRepository.listBookings({ customerId: c._id }),
  ]);
  res.json({ customer: c, suggestedAccount: await suggestion(c), trips, quotes,
    bookings: bookings.map(b => ({ ...(b.toObject ? b.toObject() : b), ...rules.bookingState(b) })) });
});

router.patch('/customers/:id', idParam, async (req, res) => {
  const c = await load(res, req, id => AgencyRepository.findCustomer(id), req.params.id, 'Customer');
  if (!c) return;
  const v = rules.validateCustomer(req.body, { partial: true });
  if (!v.ok) return res.status(400).json({ error: v.error });
  const fields = { ...v.value };
  if (req.body.linkAccount === true) {
    const s = await suggestion(c);
    if (!s) return res.status(409).json({ error: 'No traveller account with this phone number' });
    fields.userId = s.userId;
  }
  if (req.body.unlinkAccount === true) fields.userId = null;
  res.json({ customer: await AgencyRepository.updateCustomer(c._id, fields) });
});

// ── Trips ──────────────────────────────────────────────────────────────────
router.get('/trips', async (req, res) => {
  const status = rules.TRIP_STATUSES.includes(req.query.status) ? req.query.status : undefined;
  res.json({ trips: await AgencyRepository.listTrips({ branchId: branchOf(req), status }) });
});

router.post('/trips', async (req, res) => {
  const v = rules.validateTrip(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  if (typeof req.body.customerId !== 'string' || !/^[a-f0-9]{24}$/i.test(req.body.customerId)) return res.status(400).json({ error: 'customerId is required' });
  const c = await load(res, req, id => AgencyRepository.findCustomer(id), req.body.customerId, 'Customer');
  if (!c) return;
  const t = await AgencyRepository.createTrip({ ...v.value, customerId: c._id, ngoBranch: c.ngoBranch || null, createdBy: req.user._id });
  res.status(201).json({ trip: t });
});

router.get('/trips/:id', idParam, async (req, res) => {
  const t = await load(res, req, id => AgencyRepository.findTrip(id), req.params.id, 'Trip');
  if (t) res.json({ trip: t });
});

router.patch('/trips/:id', idParam, async (req, res) => {
  const t = await load(res, req, id => AgencyRepository.findTrip(id), req.params.id, 'Trip');
  if (!t) return;
  const v = rules.validateTrip(req.body, { partial: true });
  if (!v.ok) return res.status(400).json({ error: v.error });
  res.json({ trip: await AgencyRepository.updateTrip(t._id, v.value) });
});

router.post('/trips/:id/items', idParam, async (req, res) => {
  const t = await load(res, req, id => AgencyRepository.findTrip(id), req.params.id, 'Trip');
  if (!t) return;
  if ((t.items || []).length >= 60) return res.status(409).json({ error: 'A trip can hold up to 60 items' });
  const v = rules.validateTripItem(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  res.status(201).json({ trip: await AgencyRepository.addTripItem(t._id, v.value) });
});

router.delete('/trips/:id/items/:itemId', validateParams({ id: 'mongoId', itemId: 'mongoId' }), async (req, res) => {
  const t = await load(res, req, id => AgencyRepository.findTrip(id), req.params.id, 'Trip');
  if (t) res.json({ trip: await AgencyRepository.removeTripItem(t._id, req.params.itemId) });
});

// ── Quotes ─────────────────────────────────────────────────────────────────
router.get('/quotes', async (req, res) => {
  const status = ['draft', 'sent', 'accepted', 'declined', 'cancelled'].includes(req.query.status) ? req.query.status : undefined;
  res.json({ quotes: await AgencyRepository.listQuotes({ branchId: branchOf(req), status }) });
});

router.post('/quotes', async (req, res) => {
  const v = rules.validateQuote(req.body, { defaultVatRate: vatDefault() });
  if (!v.ok) return res.status(400).json({ error: v.error });
  if (typeof req.body.customerId !== 'string' || !/^[a-f0-9]{24}$/i.test(req.body.customerId)) return res.status(400).json({ error: 'customerId is required' });
  const c = await load(res, req, id => AgencyRepository.findCustomer(id), req.body.customerId, 'Customer');
  if (!c) return;
  let tripId = null;
  if (req.body.tripId) {
    const t = await AgencyRepository.findTrip(req.body.tripId);
    if (!t || String(t.customerId._id || t.customerId) !== String(c._id)) return res.status(400).json({ error: 'That trip belongs to another customer' });
    tripId = t._id;
  }
  const q = await AgencyRepository.createQuote({ ...v.value, number: await AgencyRepository.nextNumber('Q'), customerId: c._id, tripId,
    ngoBranch: c.ngoBranch || null, createdBy: req.user._id });
  res.status(201).json({ quote: q });
});

router.get('/quotes/:id', idParam, async (req, res) => {
  const q = await load(res, req, id => AgencyRepository.findQuote(id), req.params.id, 'Quote');
  if (q) res.json({ quote: q });
});

router.patch('/quotes/:id', idParam, async (req, res) => {
  const q = await load(res, req, id => AgencyRepository.findQuote(id), req.params.id, 'Quote');
  if (!q) return;
  if (q.status !== 'draft') return res.status(409).json({ error: 'Only draft quotes can be edited. Create a new quote instead.' });
  const v = rules.validateQuote({ currency: q.currency, vatRate: q.vatRate, ...req.body }, { defaultVatRate: vatDefault() });
  if (!v.ok) return res.status(400).json({ error: v.error });
  res.json({ quote: await AgencyRepository.updateQuote(q._id, v.value) });
});

router.post('/quotes/:id/send', idParam, async (req, res) => {
  const q = await load(res, req, id => AgencyRepository.findQuote(id), req.params.id, 'Quote');
  if (!q) return;
  if (q.status !== 'draft') return res.status(409).json({ error: `This quote is already ${q.status}` });
  const customer = await AgencyRepository.findCustomer(q.customerId._id || q.customerId);
  const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const validUntil = q.validUntil && q.validUntil >= todayIso() ? q.validUntil : in7;
  const updated = await AgencyRepository.updateQuote(q._id, { status: 'sent', sentAt: new Date(), validUntil });
  if (customer.userId) notifyLater([customer.userId], quoteMessage(updated || q));
  res.json({ quote: updated, visibleInApp: !!customer.userId });
});

router.post('/quotes/:id/cancel', idParam, async (req, res) => {
  const q = await load(res, req, id => AgencyRepository.findQuote(id), req.params.id, 'Quote');
  if (!q) return;
  if (!['draft', 'sent'].includes(q.status)) return res.status(409).json({ error: `A ${q.status} quote cannot be cancelled` });
  res.json({ quote: await AgencyRepository.updateQuote(q._id, { status: 'cancelled' }) });
});

// ── Bookings and payments ──────────────────────────────────────────────────
const withState = b => ({ ...(b.toObject ? b.toObject() : b), ...rules.bookingState(b) });

router.get('/bookings', async (req, res) => {
  const status = ['awaiting_payment', 'partially_paid', 'paid', 'cancelled'].includes(req.query.status) ? req.query.status : undefined;
  res.json({ bookings: (await AgencyRepository.listBookings({ branchId: branchOf(req), status })).map(withState) });
});

router.get('/bookings/:id', idParam, async (req, res) => {
  const b = await load(res, req, id => AgencyRepository.findBooking(id), req.params.id, 'Booking');
  if (b) res.json({ booking: withState(b) });
});

router.post('/bookings/:id/payments', idParam, async (req, res) => {
  const b = await load(res, req, id => AgencyRepository.findBooking(id), req.params.id, 'Booking');
  if (!b) return;
  if (b.status === 'cancelled') return res.status(409).json({ error: 'This booking is cancelled' });
  const v = rules.validateManualPayment(req.body, b);
  if (!v.ok) return res.status(400).json({ error: v.error });
  const updated = await AgencyRepository.addPayment(b._id, { ...v.value, status: 'success', at: new Date(), recordedBy: req.user._id });
  await refreshStatus(updated);
  publish('payment_received', { id: b._id, branchId: b.ngoBranch });
  res.status(201).json({ booking: withState(await AgencyRepository.findBooking(b._id)) });
});

router.post('/bookings/:id/cancel', idParam, async (req, res) => {
  const b = await load(res, req, id => AgencyRepository.findBooking(id), req.params.id, 'Booking');
  if (!b) return;
  if (rules.bookingState(b).paidCents > 0) return res.status(409).json({ error: 'Money has been received on this booking. Refund it first, then cancel.' });
  await AgencyRepository.setBookingStatus(b._id, 'cancelled');
  res.json({ booking: withState(await AgencyRepository.findBooking(b._id)) });
});

// ── Reports ────────────────────────────────────────────────────────────────
router.get('/reports', async (req, res) => {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const now = new Date();
  const from = iso.test(req.query.from || '') ? new Date(req.query.from + 'T00:00:00Z') : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = iso.test(req.query.to || '') ? new Date(new Date(req.query.to + 'T00:00:00Z').getTime() + 86400000) : new Date(now.getTime() + 1);
  if (!(from < to)) return res.status(400).json({ error: 'from must be before to' });
  const [quotes, bookings, passports] = await Promise.all([
    AgencyRepository.quotesBetween(from, to, branchOf(req)), AgencyRepository.bookingsBetween(from, to, branchOf(req)),
    AgencyRepository.passportsExpiringBefore(new Date(now.getTime() + 180 * 86400000).toISOString().slice(0, 10), branchOf(req)),
  ]);
  res.json({ from: from.toISOString().slice(0, 10), to: new Date(to.getTime() - 1).toISOString().slice(0, 10), ...summarise(quotes, bookings),
    passportsExpiring: passports.map(c => ({ _id: c._id, fullName: c.fullName, passportExpiry: c.passportExpiry })) });
});

// Totals per currency: rand and naira are never added together.
function summarise(quotes, bookings) {
  const sent = quotes.filter(q => ['sent', 'accepted', 'declined'].includes(q.status));
  const accepted = quotes.filter(q => q.status === 'accepted');
  const byCurrency = {};
  const bucket = c => (byCurrency[c] ||= { bookedCents: 0, paidCents: 0, outstandingCents: 0, byKind: {} });
  for (const b of bookings) {
    if (b.status === 'cancelled') continue;
    const s = rules.bookingState(b);
    const x = bucket(b.currency);
    x.bookedCents += b.totalCents; x.paidCents += s.paidCents; x.outstandingCents += s.balanceCents;
  }
  for (const q of accepted) for (const l of q.lines) { const x = bucket(q.currency); x.byKind[l.kind] = (x.byKind[l.kind] || 0) + l.totalCents; }
  return {
    quotes: { created: quotes.length, sent: sent.length, accepted: accepted.length,
      acceptanceRate: sent.length ? Math.round((accepted.length / sent.length) * 100) : null },
    bookings: { count: bookings.filter(b => b.status !== 'cancelled').length },
    byCurrency,
  };
}

module.exports = router;
module.exports.summarise = summarise;
