// modules/appointments/routes/clientRoutes.js — an agency account's clients.
// Mounted under /api/appointments. Agency accounts only.
//   GET    /clients              list, with open request counts
//   POST   /clients              { fullName, phoneNumber, email, reference, notes, consent }
//   GET    /clients/:id          the client, their requests
//   PATCH  /clients/:id
//   DELETE /clients/:id          also deletes their documents
const express = require('express');
const { authenticate } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const AgencyClientRepository = require('../repositories/AgencyClientRepository');
const ServiceRequestRepository = require('../repositories/ServiceRequestRepository');
const DocumentRepository = require('../repositories/DocumentRepository');
const { isAgency } = require('../services/clientAccess');
const { validateClient, MAX_CLIENTS } = require('../services/clients');
const { travellerView, OPEN } = require('../services/requests');

const router = express.Router();
const agencyOnly = (req, res, next) => (isAgency(req.user) ? next()
  : res.status(403).json({ error: 'Clients are for agency accounts. Switch to an agency account in Profile.' }));

const view = c => ({ _id: c._id, fullName: c.fullName, phoneNumber: c.phoneNumber, email: c.email, reference: c.reference, notes: c.notes, createdAt: c.createdAt });

router.get('/clients', authenticate, agencyOnly, async (req, res) => {
  const [clients, requests] = await Promise.all([
    AgencyClientRepository.listByOwner(req.user._id),
    ServiceRequestRepository.findByUser(req.user._id),
  ]);
  const open = {};
  for (const r of requests) if (r.clientId && OPEN.includes(r.status)) open[String(r.clientId)] = (open[String(r.clientId)] || 0) + 1;
  res.json({ clients: clients.map(c => ({ ...view(c), openRequests: open[String(c._id)] || 0 })) });
});

router.post('/clients', authenticate, agencyOnly, async (req, res) => {
  const v = validateClient(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  if (await AgencyClientRepository.countByOwner(req.user._id) >= MAX_CLIENTS) {
    return res.status(409).json({ error: `You can keep up to ${MAX_CLIENTS} clients. Remove ones you no longer work with.` });
  }
  const c = await AgencyClientRepository.create({ ...v.client, ownerId: req.user._id, consentAt: new Date() });
  res.status(201).json({ client: view(c) });
});

async function owned(req, res) {
  const c = await AgencyClientRepository.findOwned(req.user._id, req.params.id);
  if (!c) res.status(404).json({ error: 'Client not found' });
  return c;
}

router.get('/clients/:id', authenticate, agencyOnly, validateParams({ id: 'mongoId' }), async (req, res) => {
  const c = await owned(req, res);
  if (!c) return;
  const requests = (await ServiceRequestRepository.findByUser(req.user._id)).filter(r => String(r.clientId) === String(c._id));
  res.json({ client: view(c), requests: requests.map(travellerView) });
});

router.patch('/clients/:id', authenticate, agencyOnly, validateParams({ id: 'mongoId' }), async (req, res) => {
  const c = await owned(req, res);
  if (!c) return;
  const v = validateClient(req.body, { partial: true });
  if (!v.ok) return res.status(400).json({ error: v.error });
  res.json({ client: view(await AgencyClientRepository.update(c._id, v.client)) });
});

router.delete('/clients/:id', authenticate, agencyOnly, validateParams({ id: 'mongoId' }), async (req, res) => {
  const c = await owned(req, res);
  if (!c) return;
  const open = (await ServiceRequestRepository.findByUser(req.user._id)).filter(r => String(r.clientId) === String(c._id) && OPEN.includes(r.status));
  if (open.length) return res.status(409).json({ error: 'This client has open booking requests. Cancel or finish them first.' });
  await DocumentRepository.deleteByClient(req.user._id, c._id);
  await AgencyClientRepository.remove(c._id);
  res.status(204).end();
});

module.exports = router;
