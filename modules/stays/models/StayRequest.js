// modules/stays/models/StayRequest.js — a traveller (or an agency, for one of
// its clients) asking the agency to find and book a hotel or a hire car.
// Staff answer with a normal agency quote, which the traveller accepts and
// pays in the app. Holds no ID or card numbers.
const mongoose = require('mongoose');

const historySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  status: { type: String, required: true },
  note: { type: String, default: null },
  by: { type: String, enum: ['traveller', 'agent', 'app'], required: true }, // app: done automatically
}, { _id: false });

const hotelSchema = new mongoose.Schema({
  destination: String, area: String, checkIn: String, checkOut: String, nights: Number,
  rooms: Number, adults: Number, children: Number, minStars: Number, wants: [String],
}, { _id: false });

const carSchema = new mongoose.Schema({
  pickupLocation: String, dropoffLocation: String, pickupDate: String, pickupTime: String,
  returnDate: String, returnTime: String, days: Number, carType: String, transmission: String,
  driverAge: Number, extras: [String],
}, { _id: false });

const stayRequestSchema = new mongoose.Schema({
  kind: { type: String, enum: ['hotel', 'car'], required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'AgencyClient', default: null },
  ngoBranch: { type: mongoose.Schema.Types.ObjectId, ref: 'NGOBranch', default: null, index: true },
  hotel: { type: hotelSchema, default: null },
  car: { type: carSchema, default: null },
  // A hotel picked from live prices, with the price the traveller saw.
  offer: { type: { _id: false, provider: String, hotelId: String, name: String, amountCents: Number, currency: String, room: String, board: String, refundable: Boolean }, default: null },
  budget: { type: { _id: false, amountCents: Number, currency: String, per: String }, default: null },
  summary: { type: String, required: true },
  notes: { type: String, default: null },
  status: { type: String, enum: ['awaiting_payment', 'new', 'in_progress', 'quoted', 'booked', 'completed', 'cancelled', 'closed'], default: 'new', index: true },
  // Booked and paid by card in the app: who stays, and the payment with LiteAPI.
  guest: { type: { _id: false, firstName: String, lastName: String, email: String, phone: String }, default: null },
  checkout: { type: { _id: false, provider: String, prebookId: String, transactionId: String, amountCents: Number, currency: String, refundable: Boolean, startedAt: Date, paidAt: Date, bookingId: String, test: Boolean }, default: null },
  agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  quoteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quote', default: null },
  reference: { type: String, default: null }, // hotel or rental confirmation number, once booked
  consentAt: { type: Date, required: true },
  history: { type: [historySchema], default: [] },
}, { timestamps: true });

module.exports = mongoose.model('StayRequest', stayRequestSchema);
