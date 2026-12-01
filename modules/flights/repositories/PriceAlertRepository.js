// modules/flights/repositories/PriceAlertRepository.js
const PriceAlert = require('../models/PriceAlert');

class PriceAlertRepository {
  async create(data) { return PriceAlert.create(data); }
  async findByUser(userId, { unreadOnly = false, limit = 50 } = {}) {
    const q = { userId };
    if (unreadOnly) q.read = false;
    return PriceAlert.find(q).sort({ createdAt: -1 }).limit(limit);
  }
  async markRead(id, userId) { return PriceAlert.findOneAndUpdate({ _id: id, userId }, { read: true }, { new: true }); }

  // Account deletion: everything this traveller created here.
  async deleteByUser(userId) { return (await PriceAlert.deleteMany({ userId })).deletedCount; }
}

module.exports = new PriceAlertRepository();
