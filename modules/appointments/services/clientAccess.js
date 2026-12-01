// modules/appointments/services/clientAccess.js — whose folder or request a
// call is about. Individual travellers act for themselves; agency accounts
// can also act for one of their own clients.
const AgencyClientRepository = require('../repositories/AgencyClientRepository');

const isAgency = user => user && user.role === 'member' && user.accountType === 'agency';

// booking: true for new requests made for a client, which need a running plan.
async function resolveClient(user, clientId, { booking = false } = {}) {
  if (clientId === undefined || clientId === null || clientId === '') return { clientId: null };
  if (!isAgency(user)) return { status: 400, error: 'Only agency accounts can act for clients' };
  if (!/^[a-f0-9]{24}$/i.test(String(clientId))) return { status: 400, error: 'clientId is not valid' };
  const client = await AgencyClientRepository.findOwned(user._id, clientId);
  if (!client) return { status: 404, error: 'Client not found' };
  const plan = booking ? await require('../../agency/services/subscriptions').canBookForClients(user) : { ok: true };
  if (!plan.ok) return { status: 402, error: plan.error, code: plan.code, upgrade: true };
  return { clientId: String(client._id), client };
}

module.exports = { resolveClient, isAgency };
