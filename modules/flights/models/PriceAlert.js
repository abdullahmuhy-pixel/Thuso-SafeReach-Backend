// modules/flights/models/PriceAlert.js — the traveller's in-app alert inbox.
const mongoose = require('mongoose');

const priceAlertSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  watchId: { type: mongoose.Schema.Types.ObjectId, ref: 'PriceWatch', required: true },
  kind: { type: String, enum: ['target_reached', 'new_low'], required: true },
  message: { type: String, required: true },
  price: { type: Number, required: true },
  currency: { type: String, required: true },
  previousLow: { type: Number, default: null },
  offer: { type: mongoose.Schema.Types.Mixed, default: null }, // snapshot of the cheapest offer
  read: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('PriceAlert', priceAlertSchema);
