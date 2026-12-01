// modules/appointments/repositories/AgencyClientRepository.js
const AgencyClient = require('../models/AgencyClient');

class AgencyClientRepository {
  async create(data) { return AgencyClient.create(data); }
  async findById(id) { return AgencyClient.findById(id).lean(); }
  async findOwned(ownerId, id) { return AgencyClient.findOne({ _id: id, ownerId }).lean(); }
  async listByOwner(ownerId) { return AgencyClient.find({ ownerId }).sort({ fullName: 1 }).limit(1000).lean(); }
  async countByOwner(ownerId) { return AgencyClient.countDocuments({ ownerId }); }
  async update(id, fields) { return AgencyClient.findByIdAndUpdate(id, { $set: fields }, { new: true }).lean(); }
  async remove(id) { return AgencyClient.deleteOne({ _id: id }); }
  async findByIds(ids) { return ids.length ? AgencyClient.find({ _id: { $in: ids } }).lean() : []; }
  async deleteByUser(userId) { return (await AgencyClient.deleteMany({ ownerId: userId })).deletedCount; }
}

module.exports = new AgencyClientRepository();
