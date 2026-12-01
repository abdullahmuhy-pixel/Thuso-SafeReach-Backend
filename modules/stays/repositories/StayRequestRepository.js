// modules/stays/repositories/StayRequestRepository.js
const StayRequest = require('../models/StayRequest');

const PEOPLE = 'fullName phoneNumber accountType agencyName';
const branchFilter = branchId => (branchId ? { $or: [{ ngoBranch: branchId }, { ngoBranch: null }] } : {});
const OPEN = ['new', 'in_progress', 'quoted', 'booked'];

class StayRequestRepository {
  async create(data) { return StayRequest.create(data); }
  async findById(id) { return StayRequest.findById(id).populate('userId', PEOPLE).populate('agentId', 'fullName'); }
  // Card payments that were started but never finished are not shown.
  async findByUser(userId) { return StayRequest.find({ userId, status: { $ne: 'awaiting_payment' } }).sort({ createdAt: -1 }).limit(100); }
  async findByQuote(quoteId) { return StayRequest.findOne({ quoteId }).populate('userId', PEOPLE); }
  async countOpenByUser(userId) { return StayRequest.countDocuments({ userId, status: { $in: OPEN } }); }
  async update(id, fields, historyEntry) {
    const op = { $set: fields };
    if (historyEntry) op.$push = { history: historyEntry };
    return StayRequest.findByIdAndUpdate(id, op, { new: true }).populate('userId', PEOPLE).populate('agentId', 'fullName');
  }
  async listForDesk({ branchId, status, kind } = {}) {
    const q = { ...branchFilter(branchId), status: { $ne: 'awaiting_payment' } };
    if (status) q.status = status;
    if (kind) q.kind = kind;
    return StayRequest.find(q).sort({ updatedAt: -1 }).limit(300).populate('userId', PEOPLE).populate('agentId', 'fullName');
  }
  // Account deletion.
  async deleteByUser(userId) { return (await StayRequest.deleteMany({ userId })).deletedCount; }
  // An agency deleting one of its clients.
  async deleteByClient(userId, clientId) { return (await StayRequest.deleteMany({ userId, clientId })).deletedCount; }
}

module.exports = new StayRequestRepository();
