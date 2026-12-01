// core/push/PushSubscription.js — one browser or phone that agreed to get
// notifications for a signed-in account.
const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  endpoint: { type: String, required: true, unique: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
  app: { type: String, enum: ['app', 'desk'], default: 'app' }, // traveller app or staff desk
  device: { type: String, default: null, maxlength: 120 },
  lastSentAt: { type: Date, default: null },
  failures: { type: Number, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);
