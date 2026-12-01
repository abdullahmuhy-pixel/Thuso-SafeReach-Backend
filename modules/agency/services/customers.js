// modules/agency/services/customers.js — the customer record of an app
// account, where its quotes go (made if it has none, so quotes show in the
// traveller's Trips > Quotes).
const AgencyRepository = require('../repositories/AgencyRepository');

async function customerForUser(user, { branch = null, createdBy = null } = {}) {
  let mine = await AgencyRepository.customersForUser(user._id);
  if (!mine.length && user.phoneNumber) {
    await AgencyRepository.linkUnlinkedByPhone(user.phoneNumber, user._id);
    mine = await AgencyRepository.customersForUser(user._id);
  }
  if (mine.length) return mine[0];
  return AgencyRepository.createCustomer({
    fullName: user.accountType === 'agency' && user.agencyName ? user.agencyName : user.fullName,
    phoneNumber: user.phoneNumber || null, userId: user._id, ngoBranch: branch, createdBy,
  });
}

module.exports = { customerForUser };
