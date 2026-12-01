// modules/appointments/repositories/AppointmentAlertRepository.js
const AppointmentAlert = require('../models/AppointmentAlert');

class AppointmentAlertRepository {
  async create(data) { return AppointmentAlert.create(data); }
  async findByUser(userId, { unreadOnly = false, limit = 50 } = {}) {
    const q = { userId };
    if (unreadOnly) q.read = false;
    return AppointmentAlert.find(q).sort({ createdAt: -1 }).limit(limit);
  }
  async markRead(id, userId) { return AppointmentAlert.findOneAndUpdate({ _id: id, userId }, { read: true }, { new: true }); }

  // Account deletion: everything this traveller created here.
  async deleteByUser(userId) { return (await AppointmentAlert.deleteMany({ userId })).deletedCount; }
}

module.exports = new AppointmentAlertRepository();
