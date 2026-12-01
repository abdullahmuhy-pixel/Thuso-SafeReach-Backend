// modules/appointments/models/ServiceRequest.js — a traveller asking the
// agency to book an appointment for them on an official system. It holds no
// identity numbers: the agent collects those directly when booking.
const mongoose = require('mongoose');

const historySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  status: { type: String, required: true },
  note: { type: String, default: null },
  by: { type: String, enum: ['traveller', 'agent', 'app'], required: true }, // app: done automatically
}, { _id: false });

const serviceRequestSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ngoBranch: { type: mongoose.Schema.Types.ObjectId, ref: 'NGOBranch', default: null, index: true },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'AgencyClient', default: null }, // agency accounts: who it is for
  serviceId: { type: String, required: true },
  country: { type: String, required: true },
  location: { type: String, default: null },
  preferredFrom: { type: String, default: null },
  preferredTo: { type: String, default: null },
  notes: { type: String, default: null },
  status: { type: String, enum: ['new', 'in_progress', 'booked', 'completed', 'cancelled', 'closed'], default: 'new', index: true },
  agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  appointment: { type: { _id: false, date: String, time: String, place: String, reference: String }, default: null },
  quoteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quote', default: null },
  consentAt: { type: Date, required: true },
  history: { type: [historySchema], default: [] },
}, { timestamps: true });

module.exports = mongoose.model('ServiceRequest', serviceRequestSchema);
