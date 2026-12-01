// modules/appointments/models/AgencyClient.js — a person an agency account
// books appointments for. The agency confirms it has the person's permission
// to share their details and documents with us (consentAt).
const mongoose = require('mongoose');

const agencyClientSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  fullName: { type: String, required: true, trim: true },
  phoneNumber: { type: String, default: null, trim: true },
  email: { type: String, default: null, trim: true },
  reference: { type: String, default: null, trim: true }, // the agency's own file number
  notes: { type: String, default: null },
  consentAt: { type: Date, required: true },
}, { timestamps: true });

module.exports = mongoose.model('AgencyClient', agencyClientSchema);
