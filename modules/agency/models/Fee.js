// modules/agency/models/Fee.js — the agency's own fees, set by admins:
// 'service:<id>' for help booking an appointment service.
const mongoose = require('mongoose');

module.exports = mongoose.model('AgencyFee', new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  cents: { type: Number, required: true },
  currency: { type: String, required: true },
  active: { type: Boolean, default: true },
}, { timestamps: true }));
