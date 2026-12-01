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
}

module.exports = new PriceAlertRepository();
