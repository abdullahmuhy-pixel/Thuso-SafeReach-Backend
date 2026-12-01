// modules/flights/repositories/PriceWatchRepository.js
const PriceWatch = require('../models/PriceWatch');

class PriceWatchRepository {
  async create(data) { return PriceWatch.create(data); }
  async findById(id) { return PriceWatch.findById(id); }
  async findByUser(userId) { return PriceWatch.find({ userId }).sort({ createdAt: -1 }).select('-history'); }
  async countActiveByUser(userId) { return PriceWatch.countDocuments({ userId, status: 'active' }); }

  async findDue(limit = 20, now = new Date()) {
    return PriceWatch.find({ status: 'active', nextCheckAt: { $lte: now } }).sort({ nextCheckAt: 1 }).limit(limit);
  }

  async update(id, fields) { return PriceWatch.findByIdAndUpdate(id, fields, { new: true }); }

  // Store a check result: price point (history capped), lowest, next check.
  async recordCheck(id, { price, at, nextCheckAt, lowestPrice, lowestAt }) {
    const update = { lastCheckedAt: at, nextCheckAt, lastPrice: price };
    if (lowestPrice !== undefined) { update.lowestPrice = lowestPrice; update.lowestAt = lowestAt; }
    const push = price === null ? {} : { $push: { history: { $each: [{ at, price }], $slice: -PriceWatch.HISTORY_MAX } } };
    return PriceWatch.findByIdAndUpdate(id, { ...update, ...push }, { new: true });
  }

  async remove(id) { return PriceWatch.findByIdAndDelete(id); }

  // Account deletion: everything this traveller created here.
  async deleteByUser(userId) { return (await PriceWatch.deleteMany({ userId })).deletedCount; }
}

module.exports = new PriceWatchRepository();
