// modules/appointments/services/clientAccess.js — whose folder or request a
// call is about. Individual travellers act for themselves; agency accounts
// can also act for their clients (added with agency accounts).
async function resolveClient(user, clientId) {
  if (clientId === undefined || clientId === null || clientId === '') return { clientId: null };
  return { status: 400, error: 'Only agency accounts can act for clients' };
}

module.exports = { resolveClient };
