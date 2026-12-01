// modules/appointments/models/AppointmentWatch.js — a traveller's request to be
// told when appointment slots open. Identity details are stored encrypted
// (identityEnc); only the worker ever receives them decrypted.
const mongoose = require('mongoose');

const slotSchema = new mongoose.Schema({
  key: String, office: String, date: { type: String, default: null }, time: { type: String, default: null }, firstSeen: Date,
}, { _id: false });

const appointmentWatchSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ngoBranch: { type: mongoose.Schema.Types.ObjectId, ref: 'NGOBranch', default: null },
  provider: { type: String, required: true },
  province: { type: Number, required: true },
  procedure: { type: String, required: true },
  office: { type: String, default: 'any' },
  depth: { type: String, enum: ['offices', 'slots'], default: 'offices' },
  filters: { type: mongoose.Schema.Types.Mixed, default: {} },
  label: { type: String, default: null },
  identityEnc: { type: String, required: true, select: false },
  identityHint: { type: String, required: true },
  consentAt: { type: Date, required: true },
  status: { type: String, enum: ['active', 'paused'], default: 'active', index: true },
  realertMinutes: { type: Number, default: 30, min: 10, max: 720 },
  notifyGone: { type: Boolean, default: true },
  lastStatus: { type: String, default: null },
  lastMessage: { type: String, default: null },
  lastCheckedAt: { type: Date, default: null },
  lastAlertAt: { type: Date, default: null },
  activeSlots: { type: [slotSchema], default: [] },
  checks: {
    total: { type: Number, default: 0 },
    answered: { type: Number, default: 0 },
    withSlots: { type: Number, default: 0 },
  },
}, { timestamps: true });

module.exports = mongoose.model('AppointmentWatch', appointmentWatchSchema);
