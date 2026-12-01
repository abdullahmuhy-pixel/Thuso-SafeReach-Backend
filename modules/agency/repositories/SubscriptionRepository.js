// modules/agency/repositories/SubscriptionRepository.js
const { AgencyPlan, AgencySubscription } = require('../models/Subscription');
const { DEFAULT_PLANS } = require('../services/plans');

class SubscriptionRepository {
  // Plans: the defaults are written the first time they are needed, then
  // admins change them on the desk.
  async plans() {
    const list = await AgencyPlan.find().sort({ maxClients: 1 }).lean();
    if (list.length) return list;
    await AgencyPlan.insertMany(DEFAULT_PLANS.map(p => ({ ...p, active: true })), { ordered: false }).catch(() => {});
    return AgencyPlan.find().sort({ maxClients: 1 }).lean();
  }
  updatePlan(code, fields) { return AgencyPlan.findOneAndUpdate({ code }, { $set: fields }, { new: true }).lean(); }

  findByUser(userId) { return AgencySubscription.findOne({ userId }).lean(); }
  async createIfMissing(userId, fields) {
    return AgencySubscription.findOneAndUpdate({ userId }, { $setOnInsert: { userId, ...fields } }, { upsert: true, new: true }).lean();
  }
  update(userId, fields, event = null) {
    const u = { $set: fields };
    if (event) u.$push = { history: { $each: [{ at: new Date(), ...event }], $slice: -50 } };
    return AgencySubscription.findOneAndUpdate({ userId }, u, { new: true }).lean();
  }
  findByPendingQuote(quoteId) { return AgencySubscription.findOne({ 'pending.quoteId': quoteId }).lean(); }
  list() { return AgencySubscription.find().populate('userId', 'fullName agencyName phoneNumber').sort({ periodEnd: 1 }).limit(1000).lean(); }
  // Renewals and expiries to look at: everything paid, a page at a time.
  listPaid() { return AgencySubscription.find({ status: 'active' }).limit(5000).lean(); }
  deleteByUser(userId) { return AgencySubscription.deleteOne({ userId }); }
}

module.exports = new SubscriptionRepository();
