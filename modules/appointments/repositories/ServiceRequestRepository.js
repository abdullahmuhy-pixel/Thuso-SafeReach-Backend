// modules/appointments/repositories/ServiceRequestRepository.js
const ServiceRequest = require('../models/ServiceRequest');

const branchFilter = branchId => (branchId ? { $or: [{ ngoBranch: branchId }, { ngoBranch: null }] } : {});

class ServiceRequestRepository {
  async create(data) { return ServiceRequest.create(data); }
  async findById(id) { return ServiceRequest.findById(id).populate('userId', 'fullName phoneNumber accountType agencyName').populate('agentId', 'fullName'); }
  async findByUser(userId) { return ServiceRequest.find({ userId }).sort({ createdAt: -1 }).limit(100); }
  async findByQuote(quoteId) { return ServiceRequest.findOne({ quoteId }); }
  async countOpenByUser(userId) { return ServiceRequest.countDocuments({ userId, status: { $in: ['new', 'in_progress', 'booked'] } }); }
  async update(id, fields, historyEntry) {
    const op = { $set: fields };
    if (historyEntry) op.$push = { history: historyEntry };
    return ServiceRequest.findByIdAndUpdate(id, op, { new: true }).populate('userId', 'fullName phoneNumber accountType agencyName').populate('agentId', 'fullName');
  }
  async listForDesk({ branchId, status, country } = {}) {
    const q = { ...branchFilter(branchId) };
    if (status) q.status = status;
    if (country) q.country = country;
    return ServiceRequest.find(q).sort({ updatedAt: -1 }).limit(300).populate('userId', 'fullName phoneNumber accountType agencyName').populate('agentId', 'fullName');
  }

  // Account deletion: everything this traveller created here.
  async deleteByUser(userId) { return (await ServiceRequest.deleteMany({ userId })).deletedCount; }
}

module.exports = new ServiceRequestRepository();
