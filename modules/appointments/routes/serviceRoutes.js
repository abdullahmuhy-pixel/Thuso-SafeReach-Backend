// modules/appointments/routes/serviceRoutes.js — the service catalogue and
// assisted bookings, under /api/appointments.
//
// Public:     GET /services, GET /services/:id
// Signed in:  POST/GET /requests, GET /requests/:id, POST /requests/:id/cancel
// Staff desk: GET /desk/requests, GET/PATCH /desk/requests/:id
const express = require('express');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const { publish } = require('../../../core/events');
const { notifyLater, notifyStaffLater, statusMessage } = require('../../../core/push/notify');
const autoQuote = require('../../agency/services/autoQuote');
const { scopeFor, canAccess } = require('../../safety/services/BranchScope');
const ServiceRequestRepository = require('../repositories/ServiceRequestRepository');
const { COUNTRIES, CATEGORIES, publicServices, byId } = require('../services/serviceCatalog');
const { validateRequest, validateUpdate, travellerView, STATUS_LABEL, MAX_OPEN_PER_MEMBER, MAX_OPEN_PER_AGENCY } = require('../services/requests');
const { resolveClient, isAgency } = require('../services/clientAccess');
const AgencyClientRepository = require('../repositories/AgencyClientRepository');

const router = express.Router();
const today = () => new Date().toISOString().slice(0, 10);
const idOf = v => String(v && v._id ? v._id : v);
const owns = (r, user) => r && idOf(r.userId) === String(user._id);

router.get('/services', (req, res) => {
  const country = typeof req.query.country === 'string' ? req.query.country.toUpperCase() : null;
  if (country && !COUNTRIES[country]) return res.status(400).json({ error: 'Unknown country' });
  res.json({ countries: Object.values(COUNTRIES), categories: CATEGORIES, services: publicServices(country) });
});

router.get('/services/:id', (req, res) => {
  const s = byId(req.params.id);
  if (!s) return res.status(404).json({ error: 'Service not found' });
  res.json({ service: s, country: COUNTRIES[s.country] });
});

router.post('/requests', authenticate, async (req, res) => {
  const v = validateRequest(req.body, today());
  if (!v.ok) return res.status(400).json({ error: v.error });
  const who = await resolveClient(req.user, req.body.clientId, { booking: true });
  if (who.error) return res.status(who.status).json({ error: who.error, ...(who.upgrade ? { upgrade: true, code: who.code } : {}) });
  const max = isAgency(req.user) ? MAX_OPEN_PER_AGENCY : MAX_OPEN_PER_MEMBER;
  if (req.user.role === 'member' && await ServiceRequestRepository.countOpenByUser(req.user._id) >= max) {
    return res.status(409).json({ error: `You can have up to ${max} open booking requests` });
  }
  const now = new Date();
  let r = await ServiceRequestRepository.create({
    ...v.request, userId: req.user._id, clientId: who.clientId, ngoBranch: req.user.ngoBranch || null, consentAt: now,
    history: [{ at: now, status: 'new', note: null, by: 'traveller' }],
  });
  // With a fee set for this service, the quote goes out straight away.
  const quote = await autoQuote.forService(r, req.user, byId(r.serviceId));
  if (quote) r = await ServiceRequestRepository.update(r._id, { quoteId: quote._id }, { at: new Date(), status: 'new', note: `Quote ${quote.number} sent automatically`, by: 'app' });
  publish('service_request', { id: r._id, branchId: r.ngoBranch });
  if (!quote) notifyStaffLater(r.ngoBranch, { title: 'New request needs your price', body: `${byId(r.serviceId).name}. Set a fee for this service to quote it automatically.`, tag: `request-${r._id}` });
  res.status(201).json({ request: withClient(travellerView(r), who.client), quote: quote ? { _id: quote._id, number: quote.number, totalCents: quote.totalCents, currency: quote.currency, validUntil: quote.validUntil } : null });
});

// Agency requests show which client each one is for.
function withClient(view, client) {
  return view.clientId ? { ...view, clientName: client ? client.fullName : 'Removed client' } : view;
}
async function clientsById(requests) {
  const ids = [...new Set(requests.map(r => r.clientId && String(r.clientId._id || r.clientId)).filter(Boolean))];
  return new Map((await AgencyClientRepository.findByIds(ids)).map(c => [String(c._id), c]));
}

router.get('/requests', authenticate, async (req, res) => {
  const list = await ServiceRequestRepository.findByUser(req.user._id);
  const clients = await clientsById(list);
  res.json({ requests: list.map(travellerView).map(v => withClient(v, clients.get(v.clientId))) });
});

router.get('/requests/:id', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const r = await ServiceRequestRepository.findById(req.params.id);
  if (!owns(r, req.user)) return res.status(404).json({ error: 'Request not found' });
  res.json({ request: withClient(travellerView(r), await clientOf(r)) });
});

router.post('/requests/:id/cancel', authenticate, validateParams({ id: 'mongoId' }), async (req, res) => {
  const r = await ServiceRequestRepository.findById(req.params.id);
  if (!owns(r, req.user)) return res.status(404).json({ error: 'Request not found' });
  if (!['new', 'in_progress'].includes(r.status)) {
    return res.status(409).json({ error: r.status === 'booked'
      ? 'This appointment is already booked. Ask your agent to cancel it on the official system.'
      : 'This request is already closed' });
  }
  const u = await ServiceRequestRepository.update(r._id, { status: 'cancelled' }, { at: new Date(), status: 'cancelled', note: null, by: 'traveller' });
  publish('service_request', { id: r._id, branchId: r.ngoBranch });
  res.json({ request: travellerView(u) });
});

// ── Staff desk ─────────────────────────────────────────────────────────────
function deskView(r, client = null) {
  const o = typeof r.toObject === 'function' ? r.toObject() : { ...r };
  const s = byId(o.serviceId);
  return {
    ...travellerView(o),
    customer: o.userId && o.userId._id ? { _id: o.userId._id, fullName: o.userId.fullName, phoneNumber: o.userId.phoneNumber } : null,
    // Requests from agency accounts: the agency is the contact, the client is who it is for.
    agency: o.userId && o.userId.accountType === 'agency' ? { name: o.userId.agencyName, contact: o.userId.fullName, phoneNumber: o.userId.phoneNumber } : null,
    client: o.clientId ? (client ? { fullName: client.fullName, phoneNumber: client.phoneNumber, email: client.email, reference: client.reference } : { fullName: 'Removed client' }) : null,
    agent: o.agentId && o.agentId._id ? { _id: o.agentId._id, fullName: o.agentId.fullName } : null,
    ngoBranch: o.ngoBranch || null,
    service: s ? { name: s.name, authority: s.authority, officialUrl: s.officialUrl, officialFee: s.officialFee, documents: s.documents, free: !!s.free, bookWith: s.bookWith || 'agent' } : null,
  };
}

const staff = [authenticate, requireRole('coordinator', 'admin')];
const clientOf = async r => (r.clientId ? AgencyClientRepository.findById(String(r.clientId._id || r.clientId)) : null);

router.get('/desk/requests', ...staff, async (req, res) => {
  const status = typeof req.query.status === 'string' && STATUS_LABEL[req.query.status] ? req.query.status : null;
  const country = typeof req.query.country === 'string' && COUNTRIES[req.query.country] ? req.query.country : null;
  const raw = (await ServiceRequestRepository.listForDesk({ branchId: scopeFor(req.user).branchId, status, country }))
    .filter(r => canAccess(req.user, r.ngoBranch));
  const clients = await clientsById(raw);
  const list = raw.map(r => deskView(r, r.clientId ? clients.get(String(r.clientId._id || r.clientId)) : null));
  const counts = {};
  for (const r of list) counts[r.status] = (counts[r.status] || 0) + 1;
  res.json({ requests: list, counts });
});

router.get('/desk/requests/:id', ...staff, validateParams({ id: 'mongoId' }), async (req, res) => {
  const r = await ServiceRequestRepository.findById(req.params.id);
  if (!r || !canAccess(req.user, r.ngoBranch)) return res.status(404).json({ error: 'Request not found' });
  res.json({ request: deskView(r, await clientOf(r)) });
});

router.patch('/desk/requests/:id', ...staff, validateParams({ id: 'mongoId' }), async (req, res) => {
  const r = await ServiceRequestRepository.findById(req.params.id);
  if (!r || !canAccess(req.user, r.ngoBranch)) return res.status(404).json({ error: 'Request not found' });
  const v = validateUpdate(r, req.body, today());
  if (!v.ok) return res.status(v.status || 400).json({ error: v.error });
  const { status, appointment, note, quoteId, assignToMe } = v.update;
  const fields = {};
  if (status) fields.status = status;
  if (appointment) fields.appointment = appointment;
  if (quoteId !== undefined) fields.quoteId = quoteId;
  // Taking a new request, or moving it, assigns it to you if nobody has it.
  if (assignToMe || (status && !r.agentId)) fields.agentId = req.user._id;
  const entry = status || note ? { at: new Date(), status: status || r.status, note: note || null, by: 'agent' } : null;
  const u = await ServiceRequestRepository.update(r._id, fields, entry);
  publish('service_request', { id: r._id, branchId: r.ngoBranch });
  if (status && status !== r.status) notifyLater([r.userId && r.userId._id ? r.userId._id : r.userId], statusMessage('Appointment request', STATUS_LABEL[status], '/app/#/appointments/requests', `service-${r._id}`));
  res.json({ request: deskView(u, await clientOf(u)) });
});

module.exports = router;
