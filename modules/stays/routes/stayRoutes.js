// modules/stays/routes/stayRoutes.js — hotel and car hire requests, under /api/stays.
//
// Public:     GET /options
// Signed in:  POST/GET /requests, GET /requests/:id, POST /requests/:id/cancel
// Staff desk: GET /desk/requests, GET/PATCH /desk/requests/:id,
//             POST /desk/requests/:id/quote   (creates and sends an agency quote)
const express = require('express');
const { notifyLater, notifyStaffLater, quoteMessage, statusMessage } = require('../../../core/push/notify');
const autoQuote = require('../../agency/services/autoQuote');
const checkout = require('../services/checkout');
const { priceFor } = require('../services/hotelSearch');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { publish } = require('../../../core/events');
const { brand } = require('../../../core/config/brand');
const { scopeFor, canAccess } = require('../../safety/services/BranchScope');
const StayRequestRepository = require('../repositories/StayRequestRepository');
const AgencyRepository = require('../../agency/repositories/AgencyRepository');
const agencyRules = require('../../agency/services/rules');
const { CURRENCIES } = require('../../agency/services/money');
const AgencyClientRepository = require('../../appointments/repositories/AgencyClientRepository');
const { resolveClient, isAgency } = require('../../appointments/services/clientAccess');
const rules = require('../services/rules');
const { searchHotels, getProvider } = require('../services/hotelSearch');
const rateLimit = require('express-rate-limit');

// Live price searches cost a supplier call each: keep them to a sensible pace.
const searchLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });
const NOT_CONNECTED = 'Live hotel prices are not connected yet. Send a request and an agent will find options for you.';

const router = express.Router();
const today = () => new Date().toISOString().slice(0, 10);
const idOf = v => String(v && v._id ? v._id : v);
const owns = (r, user) => r && idOf(r.userId) === String(user._id);
const idParam = validateParams({ id: 'mongoId' });
const vatDefault = () => { const v = Number(process.env.AGENCY_VAT_RATE || 0); return Number.isFinite(v) && v >= 0 && v <= 0.25 ? v : 0; };

router.get('/options', (req, res) => res.json({
  kinds: rules.KIND_LABEL, hotelWants: rules.HOTEL_WANTS, carTypes: rules.CAR_TYPES, transmissions: rules.TRANSMISSIONS,
  carExtras: rules.CAR_EXTRAS, currencies: CURRENCIES, currency: brand().currency,
  liveHotelPrices: !!getProvider(),
  maxNights: rules.MAX_NIGHTS, maxRentalDays: rules.MAX_RENTAL_DAYS,
}));

router.get('/hotels/search', searchLimiter, async (req, res) => {
  if (!getProvider()) return res.status(503).json({ error: NOT_CONNECTED, connected: false });
  const v = rules.validateSearch(req.query, today(), { currency: brand().currency, nationality: brand().country });
  if (!v.ok) return res.status(400).json({ error: v.error });
  try {
    const result = await searchHotels(v.query);
    res.json({ query: v.query, ...result });
  } catch (e) {
    console.error('[stays] hotel search failed:', e.message);
    res.status(502).json({ error: 'Hotel prices are not available right now. Try again in a moment, or send a request instead.' });
  }
});

// What a traveller may see of the quote that answers their request.
async function quoteSummary(r) {
  if (!r.quoteId) return null;
  const q = await AgencyRepository.findQuote(idOf(r.quoteId));
  if (!q || ['draft', 'cancelled'].includes(q.status)) return null;
  return { _id: q._id, number: q.number, status: q.status, totalCents: q.totalCents, currency: q.currency, validUntil: q.validUntil || null };
}
async function clientsById(requests) {
  const ids = [...new Set(requests.map(r => r.clientId && idOf(r.clientId)).filter(Boolean))];
  return new Map((await AgencyClientRepository.findByIds(ids)).map(c => [String(c._id), c]));
}
const clientOf = async r => (r.clientId ? AgencyClientRepository.findById(idOf(r.clientId)) : null);
const withClient = (view, client) => (view.clientId ? { ...view, clientName: client ? client.fullName : 'Removed client' } : view);
async function travellerOut(r, client) {
  return { ...withClient(rules.travellerView(r), client), quote: await quoteSummary(r) };
}

// ── Travellers ─────────────────────────────────────────────────────────────
router.post('/requests', authenticate, async (req, res) => {
  const v = rules.validateRequest(req.body, today());
  if (!v.ok) return res.status(400).json({ error: v.error });
  const who = await resolveClient(req.user, req.body.clientId, { booking: true });
  if (who.error) return res.status(who.status).json({ error: who.error, ...(who.upgrade ? { upgrade: true, code: who.code } : {}) });
  const max = isAgency(req.user) ? rules.MAX_OPEN_PER_AGENCY : rules.MAX_OPEN_PER_MEMBER;
  if (req.user.role === 'member' && await StayRequestRepository.countOpenByUser(req.user._id) >= max) {
    return res.status(409).json({ error: `You can have up to ${max} open hotel and car hire requests` });
  }
  const now = new Date();
  let r = await StayRequestRepository.create({
    ...v.request, userId: req.user._id, clientId: who.clientId, ngoBranch: req.user.ngoBranch || null, consentAt: now,
    history: [{ at: now, status: 'new', note: null, by: 'traveller' }],
  });
  // A hotel picked from live prices gets its quote straight away, at the
  // price the supplier gives now.
  const quote = await autoQuote.forHotel(r, req.user, priceFor, brand().country);
  if (quote) r = await StayRequestRepository.update(r._id, { quoteId: quote._id, status: 'quoted' }, { at: new Date(), status: 'quoted', note: `Quote ${quote.number} sent automatically`, by: 'app' });
  publish('stay_request', { id: r._id, branchId: r.ngoBranch });
  if (!quote) notifyStaffLater(r.ngoBranch, { title: `New ${r.kind === 'car' ? 'car hire' : 'hotel'} request needs your price`, body: r.summary || '', tag: `stay-${r._id}` });
  res.status(201).json({ request: await travellerOut(r, who.client) });
});

// ── Book and pay by card (hotels) ───────────────────────────────────────────
router.post('/checkout', authenticate, searchLimiter, async (req, res) => {
  const who = await resolveClient(req.user, req.body && req.body.clientId, { booking: true });
  if (who.error) return res.status(who.status).json({ error: who.error, ...(who.upgrade ? { upgrade: true, code: who.code } : {}) });
  try {
    const r = await checkout.start(req.user, req.body, { clientId: who.clientId, today: today() });
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.status(201).json(r);
  } catch (e) {
    console.error(`[hotel checkout] start: ${e.message}`);
    res.status(502).json({ error: 'The hotel supplier did not answer. Please try again.' });
  }
});

router.post('/checkout/:id/complete', authenticate, idParam, async (req, res) => {
  const r = await checkout.complete(req.user, req.params.id);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json({ request: await travellerOut(r.request, await clientOf(r.request)), already: !!r.already });
});

router.get('/requests', authenticate, async (req, res) => {
  const kind = rules.KINDS.includes(req.query.kind) ? req.query.kind : null;
  const list = (await StayRequestRepository.findByUser(req.user._id)).filter(r => !kind || r.kind === kind);
  const clients = await clientsById(list);
  const out = [];
  for (const r of list) out.push(await travellerOut(r, r.clientId ? clients.get(idOf(r.clientId)) : null));
  res.json({ requests: out });
});

router.get('/requests/:id', authenticate, idParam, async (req, res) => {
  const r = await StayRequestRepository.findById(req.params.id);
  if (!owns(r, req.user)) return res.status(404).json({ error: 'Request not found' });
  res.json({ request: await travellerOut(r, await clientOf(r)) });
});

router.post('/requests/:id/cancel', authenticate, idParam, async (req, res) => {
  const r = await StayRequestRepository.findById(req.params.id);
  if (!owns(r, req.user)) return res.status(404).json({ error: 'Request not found' });
  if (!rules.TRAVELLER_CANCELLABLE.includes(r.status)) {
    return res.status(409).json({ error: r.status === 'booked'
      ? 'This is already booked. Ask your agent to cancel it with the hotel or rental company.'
      : 'This request is already closed' });
  }
  if (r.quoteId) {
    const q = await AgencyRepository.findQuote(idOf(r.quoteId));
    if (q && q.status === 'accepted') return res.status(409).json({ error: 'You accepted the quote for this request. Ask your agent to cancel the booking.' });
    if (q && ['draft', 'sent'].includes(q.status)) await AgencyRepository.updateQuote(q._id, { status: 'cancelled' });
  }
  const u = await StayRequestRepository.update(r._id, { status: 'cancelled' }, { at: new Date(), status: 'cancelled', note: null, by: 'traveller' });
  publish('stay_request', { id: r._id, branchId: r.ngoBranch });
  res.json({ request: await travellerOut(u, await clientOf(u)) });
});

// ── Staff desk ─────────────────────────────────────────────────────────────
const staff = [authenticate, requireRole('coordinator', 'admin')];

function deskView(r, client = null) {
  const o = typeof r.toObject === 'function' ? r.toObject() : { ...r };
  const user = o.userId && o.userId._id ? o.userId : null;
  return {
    ...rules.travellerView(o),
    customer: user ? { _id: user._id, fullName: user.fullName, phoneNumber: user.phoneNumber } : null,
    agency: user && user.accountType === 'agency' ? { name: user.agencyName, contact: user.fullName, phoneNumber: user.phoneNumber } : null,
    client: o.clientId ? (client ? { fullName: client.fullName, phoneNumber: client.phoneNumber, email: client.email, reference: client.reference } : { fullName: 'Removed client' }) : null,
    agent: o.agentId && o.agentId._id ? { _id: o.agentId._id, fullName: o.agentId.fullName } : null,
    quoteId: o.quoteId ? idOf(o.quoteId) : null,
    ngoBranch: o.ngoBranch || null,
    transitions: rules.TRANSITIONS[o.status] || [],
    canQuote: rules.QUOTABLE.includes(o.status),
  };
}
async function loadForStaff(req, res) {
  const r = await StayRequestRepository.findById(req.params.id);
  if (!r || !canAccess(req.user, r.ngoBranch)) { res.status(404).json({ error: 'Request not found' }); return null; }
  return r;
}

router.get('/desk/requests', ...staff, async (req, res) => {
  const status = typeof req.query.status === 'string' && rules.STATUS_LABEL[req.query.status] ? req.query.status : null;
  const kind = rules.KINDS.includes(req.query.kind) ? req.query.kind : null;
  const raw = (await StayRequestRepository.listForDesk({ branchId: scopeFor(req.user).branchId, status, kind }))
    .filter(r => canAccess(req.user, r.ngoBranch));
  const clients = await clientsById(raw);
  const list = raw.map(r => deskView(r, r.clientId ? clients.get(idOf(r.clientId)) : null));
  const counts = {};
  for (const r of list) counts[r.status] = (counts[r.status] || 0) + 1;
  res.json({ requests: list, counts });
});

router.get('/desk/requests/:id', ...staff, idParam, async (req, res) => {
  const r = await loadForStaff(req, res);
  if (!r) return;
  const quote = r.quoteId ? await AgencyRepository.findQuote(idOf(r.quoteId)) : null;
  res.json({
    request: deskView(r, await clientOf(r)),
    quote: quote ? { _id: quote._id, number: quote.number, status: quote.status, totalCents: quote.totalCents, currency: quote.currency, validUntil: quote.validUntil || null } : null,
    suggestedLine: rules.suggestedLine(r), currency: (r.offer && r.offer.currency) || (r.budget && r.budget.currency) || brand().currency, vatRate: vatDefault(),
  });
});

router.patch('/desk/requests/:id', ...staff, idParam, async (req, res) => {
  const r = await loadForStaff(req, res);
  if (!r) return;
  const v = rules.validateUpdate(r, req.body);
  if (!v.ok) return res.status(v.status || 400).json({ error: v.error });
  const { status, note, reference, assignToMe } = v.update;
  const fields = {};
  if (status) fields.status = status;
  if (reference !== undefined) fields.reference = reference;
  if (assignToMe || (status && !r.agentId)) fields.agentId = req.user._id;
  const entry = status || note ? { at: new Date(), status: status || r.status, note: note || null, by: 'agent' } : null;
  const u = await StayRequestRepository.update(r._id, fields, entry);
  publish('stay_request', { id: r._id, branchId: r.ngoBranch });
  if (status && status !== r.status) notifyLater([idOf(r.userId)], statusMessage(r.kind === 'car' ? 'Car hire' : 'Hotel', rules.STATUS_LABEL[status], '/app/#/stays/requests', `stay-${r._id}`));
  res.json({ request: deskView(u, await clientOf(u)) });
});

// The customer record a quote goes to: the traveller's own record (linked to
// their account so the quote shows in their app), made if they have none.
async function customerFor(r, staffUser) {
  const user = r.userId && r.userId._id ? r.userId : null;
  if (!user) return null;
  let mine = await AgencyRepository.customersForUser(user._id);
  if (!mine.length && user.phoneNumber) {
    await AgencyRepository.linkUnlinkedByPhone(user.phoneNumber, user._id);
    mine = await AgencyRepository.customersForUser(user._id);
  }
  if (mine.length) return mine[0];
  return AgencyRepository.createCustomer({
    fullName: user.accountType === 'agency' && user.agencyName ? user.agencyName : user.fullName,
    phoneNumber: user.phoneNumber || null, userId: user._id, ngoBranch: r.ngoBranch || null, createdBy: staffUser._id,
  });
}

router.post('/desk/requests/:id/quote', ...staff, idParam, async (req, res) => {
  const r = await loadForStaff(req, res);
  if (!r) return;
  if (!rules.QUOTABLE.includes(r.status)) return res.status(409).json({ error: `A request that is ${rules.STATUS_LABEL[r.status].toLowerCase()} cannot get a new quote` });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const fallbackKind = rules.suggestedLine(r).kind;
  const lines = Array.isArray(b.lines) ? b.lines.map(l => (l && typeof l === 'object' ? { kind: fallbackKind, ...l } : l)) : b.lines;
  const v = agencyRules.validateQuote({ currency: b.currency || (r.offer && r.offer.currency) || (r.budget && r.budget.currency) || brand().currency, vatRate: b.vatRate, lines, validUntil: b.validUntil, notes: b.notes }, { defaultVatRate: vatDefault() });
  if (!v.ok) return res.status(400).json({ error: v.error });
  if (v.value.validUntil && v.value.validUntil < today()) return res.status(400).json({ error: 'validUntil cannot be in the past' });

  // A new quote replaces an earlier one that was not accepted.
  if (r.quoteId) {
    const old = await AgencyRepository.findQuote(idOf(r.quoteId));
    if (old && old.status === 'accepted') return res.status(409).json({ error: `Quote ${old.number} was already accepted for this request` });
    if (old && ['draft', 'sent'].includes(old.status)) await AgencyRepository.updateQuote(old._id, { status: 'cancelled' });
  }
  const customer = await customerFor(r, req.user);
  if (!customer) return res.status(409).json({ error: 'The traveller account for this request no longer exists' });
  const send = b.send !== false;
  const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  let quote = await AgencyRepository.createQuote({
    ...v.value, number: await AgencyRepository.nextNumber('Q'), customerId: customer._id, tripId: null,
    ngoBranch: r.ngoBranch || null, createdBy: req.user._id,
  });
  if (send) {
    quote = await AgencyRepository.updateQuote(quote._id, { status: 'sent', sentAt: new Date(), validUntil: v.value.validUntil || in7 });
    notifyLater([customer.userId || idOf(r.userId)], quoteMessage(quote));
  }

  const fields = { quoteId: quote._id };
  if (send) fields.status = 'quoted';
  else if (r.status === 'new') fields.status = 'in_progress';
  if (!r.agentId) fields.agentId = req.user._id;
  const u = await StayRequestRepository.update(r._id, fields, {
    at: new Date(), status: fields.status || r.status, by: 'agent',
    note: send ? `Quote ${quote.number} sent` : `Draft quote ${quote.number} created`,
  });
  publish('stay_request', { id: r._id, branchId: r.ngoBranch });
  res.status(201).json({ request: deskView(u, await clientOf(u)), quote: { _id: quote._id, number: quote.number, status: quote.status, totalCents: quote.totalCents, currency: quote.currency, validUntil: quote.validUntil || null } });
});

module.exports = router;
