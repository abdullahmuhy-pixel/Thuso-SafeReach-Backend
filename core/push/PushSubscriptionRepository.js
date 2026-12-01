// core/push/PushSubscriptionRepository.js
const PushSubscription = require('./PushSubscription');

class PushSubscriptionRepository {
  // One endpoint belongs to one account: signing in as someone else on the
  // same browser moves it.
  async upsert({ userId, endpoint, keys = null, kind = 'web', token = null, platform = 'web', app, device }) {
    return PushSubscription.findOneAndUpdate({ endpoint }, { userId, endpoint, keys, kind, token, platform, app, device, failures: 0 },
      { upsert: true, new: true, setDefaultsOnInsert: true });
  }
  async findByUsers(userIds, app = null) {
    const q = { userId: { $in: userIds } };
    if (app) q.app = app;
    return PushSubscription.find(q).lean();
  }
  async findByUser(userId) { return PushSubscription.find({ userId }).lean(); }
  async removeEndpoint(endpoint, userId = null) {
    const q = { endpoint };
    if (userId) q.userId = userId;
    return PushSubscription.deleteOne(q);
  }
  async markSent(id) { return PushSubscription.updateOne({ _id: id }, { lastSentAt: new Date(), failures: 0 }); }
  async markFailed(id) { return PushSubscription.updateOne({ _id: id }, { $inc: { failures: 1 } }); }
  async deleteByUser(userId) { return PushSubscription.deleteMany({ userId }); }
}

module.exports = new PushSubscriptionRepository();
