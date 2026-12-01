// modules/appointments/repositories/DocumentRepository.js
const { Document, DocumentBlob, DocumentFolder } = require('../models/Document');

const folderKey = ({ ownerId, clientId = null, serviceId }) => ({ ownerId, clientId: clientId || null, serviceId });

class DocumentRepository {
  async create(meta, encrypted) {
    const doc = await Document.create(meta);
    try { await DocumentBlob.create({ _id: doc._id, data: encrypted }); } catch (e) { await Document.deleteOne({ _id: doc._id }); throw e; }
    return doc;
  }
  async findById(id) { return Document.findById(id).lean(); }
  async blob(id) { const b = await DocumentBlob.findById(id).lean(); return b ? b.data.buffer ? Buffer.from(b.data.buffer) : Buffer.from(b.data) : null; }
  async listFolder(key) { return Document.find(folderKey(key)).sort({ createdAt: 1 }).lean(); }
  async countFolder(key) { return Document.countDocuments(folderKey(key)); }
  async bytesForOwner(ownerId) {
    const r = await Document.aggregate([{ $match: { ownerId } }, { $group: { _id: null, total: { $sum: '$size' } } }]);
    return r.length ? r[0].total : 0;
  }
  async update(id, fields) { return Document.findByIdAndUpdate(id, { $set: fields }, { new: true }).lean(); }
  async remove(id) { await DocumentBlob.deleteOne({ _id: id }); return Document.deleteOne({ _id: id }); }
  async notApplicable(key) { const f = await DocumentFolder.findOne(folderKey(key)).lean(); return f ? f.notApplicable : []; }
  async setNotApplicable(key, itemKey, value) {
    const op = value ? { $addToSet: { notApplicable: itemKey } } : { $pull: { notApplicable: itemKey } };
    const f = await DocumentFolder.findOneAndUpdate(folderKey(key), op, { new: true, upsert: true }).lean();
    return f.notApplicable;
  }
  // Account deletion: the user's files and folders, including any for clients.
  async deleteByUser(userId) {
    const ids = (await Document.find({ ownerId: userId }, { _id: 1 }).lean()).map(d => d._id);
    await DocumentBlob.deleteMany({ _id: { $in: ids } });
    await DocumentFolder.deleteMany({ ownerId: userId });
    return (await Document.deleteMany({ ownerId: userId })).deletedCount;
  }
  async deleteByClient(ownerId, clientId) {
    const ids = (await Document.find({ ownerId, clientId }, { _id: 1 }).lean()).map(d => d._id);
    await DocumentBlob.deleteMany({ _id: { $in: ids } });
    await DocumentFolder.deleteMany({ ownerId, clientId });
    return (await Document.deleteMany({ ownerId, clientId })).deletedCount;
  }
}

module.exports = new DocumentRepository();
