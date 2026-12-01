// modules/agency/models/Agency.js — customers, trips, quotes, bookings and the
// counter that numbers quotes and bookings (Q-2026-0001, B-2026-0001).
const mongoose = require('mongoose');
const { Schema } = mongoose;
const id = ref => ({ type: Schema.Types.ObjectId, ref, default: null });

const Customer = mongoose.model('Customer', new Schema({
  fullName: { type: String, required: true },
  phoneNumber: { type: String, default: null, index: true },
  email: { type: String, default: null },
  nationality: { type: String, default: null },
  passportExpiry: { type: String, default: null },
  notes: { type: String, default: null },
  userId: { ...id('User'), index: true },          // linked traveller account, if any
  ngoBranch: id('NGOBranch'),
  createdBy: id('User'),
}, { timestamps: true }));

const itemSchema = new Schema({
  kind: String, title: String, date: String, time: String, details: String, reference: String,
}, { timestamps: false });

const Trip = mongoose.model('Trip', new Schema({
  customerId: { ...id('Customer'), required: true, index: true },
  title: { type: String, required: true },
  destination: { type: String, default: null },
  countryCode: { type: String, default: null },
  startDate: { type: String, default: null },
  endDate: { type: String, default: null },
  status: { type: String, default: 'planning' },
  notes: { type: String, default: null },
  items: { type: [itemSchema], default: [] },
  ngoBranch: id('NGOBranch'),
  createdBy: id('User'),
}, { timestamps: true }));

const Quote = mongoose.model('Quote', new Schema({
  number: { type: String, required: true, unique: true },
  customerId: { ...id('Customer'), required: true, index: true },
  tripId: id('Trip'),
  currency: { type: String, required: true },
  lines: [{ _id: false, kind: String, description: String, quantity: Number, unitPriceCents: Number, totalCents: Number }],
  vatRate: { type: Number, default: 0 },
  subtotalCents: Number, vatCents: Number, totalCents: Number,
  status: { type: String, enum: ['draft', 'sent', 'accepted', 'declined', 'cancelled'], default: 'draft', index: true },
  validUntil: { type: String, default: null },
  notes: { type: String, default: null },
  sentAt: Date, answeredAt: Date,
  bookingId: id('Booking'),
  ngoBranch: id('NGOBranch'),
  createdBy: id('User'),
  // Set on agency plan invoices: { userId, kind, planCode, periodStart, periodEnd }
  subscription: { type: Schema.Types.Mixed, default: null },
  auto: { type: Boolean, default: false }, // made by the app, not an agent
}, { timestamps: true }));

const paymentSchema = new Schema({
  method: { type: String, enum: ['paystack', 'eft', 'cash', 'card_machine'] },
  amountCents: Number,
  reference: String,
  status: { type: String, enum: ['pending', 'success', 'failed'], default: 'pending' },
  at: { type: Date, default: Date.now },
  recordedBy: id('User'),
});

const Booking = mongoose.model('Booking', new Schema({
  number: { type: String, required: true, unique: true },
  quoteId: id('Quote'),
  customerId: { ...id('Customer'), required: true, index: true },
  tripId: id('Trip'),
  currency: String,
  totalCents: Number,
  status: { type: String, enum: ['awaiting_payment', 'partially_paid', 'paid', 'cancelled'], default: 'awaiting_payment', index: true },
  payments: { type: [paymentSchema], default: [] },
  ngoBranch: id('NGOBranch'),
}, { timestamps: true }));

const Counter = mongoose.model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }));

module.exports = { Customer, Trip, Quote, Booking, Counter };
