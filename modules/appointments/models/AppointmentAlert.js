// modules/appointments/models/AppointmentAlert.js — the traveller's alert inbox.
const mongoose = require('mongoose');

const appointmentAlertSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  watchId: { type: mongoose.Schema.Types.ObjectId, ref: 'AppointmentWatch', required: true },
  kind: { type: String, enum: ['available', 'still_open', 'gone'], required: true },
  priority: { type: String, enum: ['urgent', 'high', 'low'], required: true },
  message: { type: String, required: true },
  slots: { type: [{ _id: false, office: String, date: String, time: String }], default: [] },
  url: { type: String, default: null },
  checklist: { type: [String], default: [] },
  read: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('AppointmentAlert', appointmentAlertSchema);
