// modules/appointments/models/Document.js — uploaded documents for a service.
// File bytes are encrypted (FieldCipher.encryptBuffer) and kept in a separate
// collection so listing documents never loads the files themselves.
const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const documentSchema = new mongoose.Schema({
  ownerId: { type: ObjectId, ref: 'User', required: true, index: true },
  clientId: { type: ObjectId, ref: 'AgencyClient', default: null }, // set when an agency uploads for a client
  ngoBranch: { type: ObjectId, ref: 'NGOBranch', default: null },
  serviceId: { type: String, required: true },
  checklistKey: { type: String, default: null }, // null = "Other documents"
  label: { type: String, default: null },        // checklist wording when filed
  fileName: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  expiresOn: { type: String, default: null },
  status: { type: String, enum: ['uploaded', 'accepted', 'needs_replacement'], default: 'uploaded' },
  reviewNote: { type: String, default: null },
  reviewedBy: { type: ObjectId, ref: 'User', default: null },
}, { timestamps: true });
documentSchema.index({ ownerId: 1, clientId: 1, serviceId: 1 });

const blobSchema = new mongoose.Schema({ data: { type: Buffer, required: true } });

// Lines the traveller marked "does not apply to me", per folder.
const folderSchema = new mongoose.Schema({
  ownerId: { type: ObjectId, ref: 'User', required: true },
  clientId: { type: ObjectId, default: null },
  serviceId: { type: String, required: true },
  notApplicable: { type: [String], default: [] },
});
folderSchema.index({ ownerId: 1, clientId: 1, serviceId: 1 }, { unique: true });

module.exports = {
  Document: mongoose.model('Document', documentSchema),
  DocumentBlob: mongoose.model('DocumentBlob', blobSchema),
  DocumentFolder: mongoose.model('DocumentFolder', folderSchema),
};
