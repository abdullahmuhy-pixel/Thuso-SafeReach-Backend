// core/push/PushSubscription.js — one browser or phone that agreed to get
// notifications for a signed-in account.
const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // Browsers (Web Push): endpoint + keys. Store app (Firebase): kind 'fcm',
  // token, and endpoint 'fcm:<token>' so one index covers both.
  kind: { type: String, enum: ['web', 'fcm'], default: 'web' },
  endpoint: { type: String, required: true, unique: true },
  keys: { p256dh: { type: String, default: null }, auth: { type: String, default: null } },
  token: { type: String, default: null },
  platform: { type: String, enum: ['web', 'android', 'ios'], default: 'web' },
  app: { type: String, enum: ['app', 'desk'], default: 'app' }, // traveller app or staff desk
  device: { type: String, default: null, maxlength: 120 },
  lastSentAt: { type: Date, default: null },
  failures: { type: Number, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);
