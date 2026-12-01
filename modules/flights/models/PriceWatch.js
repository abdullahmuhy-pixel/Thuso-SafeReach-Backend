// modules/flights/models/PriceWatch.js — a saved route the robot keeps checking.
const mongoose = require('mongoose');

const HISTORY_MAX = 120;

const priceWatchSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  origin: { type: String, required: true, match: /^[A-Z]{3}$/ },
  destination: { type: String, required: true, match: /^[A-Z]{3}$/ },
  depart: { type: String, required: true },          // YYYY-MM-DD
  return: { type: String, default: null },
  flex: { type: Number, default: 0, min: 0, max: 3 },
  adults: { type: Number, default: 1, min: 1, max: 9 },
  children: { type: Number, default: 0 },
  infants: { type: Number, default: 0 },
  cabin: { type: String, default: 'economy' },
  maxStops: { type: Number, default: null },
  currency: { type: String, default: 'ZAR' },
  targetPrice: { type: Number, default: null, min: 0 },
  status: { type: String, enum: ['active', 'paused', 'expired'], default: 'active', index: true },
  lowestPrice: { type: Number, default: null },
  lowestAt: { type: Date, default: null },
  lastPrice: { type: Number, default: null },
  lastCheckedAt: { type: Date, default: null },
  nextCheckAt: { type: Date, default: Date.now, index: true },
  lastAlertAt: { type: Date, default: null },
  lastAlertPrice: { type: Number, default: null },
  history: { type: [{ _id: false, at: Date, price: Number }], default: [] },
}, { timestamps: true });

priceWatchSchema.statics.HISTORY_MAX = HISTORY_MAX;

module.exports = mongoose.model('PriceWatch', priceWatchSchema);
