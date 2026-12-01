// modules/appointments/repositories/AppointmentWatchRepository.js
const AppointmentWatch = require('../models/AppointmentWatch');

const branchFilter = branchId => (branchId ? { $or: [{ ngoBranch: branchId }, { ngoBranch: null }] } : {});

class AppointmentWatchRepository {
  async create(data) { return AppointmentWatch.create(data); }
  async findById(id) { return AppointmentWatch.findById(id); }
  async findByUser(userId) { return AppointmentWatch.find({ userId }).sort({ createdAt: -1 }); }
  async countActiveByUser(userId) { return AppointmentWatch.countDocuments({ userId, status: 'active' }); }

  // Only the worker endpoint calls this: it is the one place identityEnc leaves the database.
  async findActiveWithIdentity() { return AppointmentWatch.find({ status: 'active' }).select('+identityEnc'); }

  async update(id, fields) { return AppointmentWatch.findByIdAndUpdate(id, fields, { new: true }); }

  async recordResult(id, { status, message, at, activeSlots, answered, withSlots, alerted }) {
    const set = { lastStatus: status, lastMessage: message, lastCheckedAt: at };
    if (answered) set.activeSlots = activeSlots;
    if (alerted) set.lastAlertAt = at;
    return AppointmentWatch.findByIdAndUpdate(id, {
      $set: set,
      $inc: { 'checks.total': 1, 'checks.answered': answered ? 1 : 0, 'checks.withSlots': withSlots ? 1 : 0 },
    }, { new: true });
  }

  async remove(id) { return AppointmentWatch.findByIdAndDelete(id); }

  async listForDesk({ branchId } = {}) {
    return AppointmentWatch.find(branchFilter(branchId)).sort({ updatedAt: -1 }).limit(200)
      .populate('userId', 'fullName phoneNumber');
  }

  // Account deletion: everything this traveller created here.
  async deleteByUser(userId) { return (await AppointmentWatch.deleteMany({ userId })).deletedCount; }
}

module.exports = new AppointmentWatchRepository();
