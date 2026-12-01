// modules/agency/models/Subscription.js — agency plans (prices set by admins)
// and each agency account's subscription.
const mongoose = require('mongoose');
const { Schema } = mongoose;

const AgencyPlan = mongoose.model('AgencyPlan', new Schema({
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  maxClients: { type: Number, required: true },
  monthlyCents: { type: Number, required: true },
  active: { type: Boolean, default: true },
  sort: { type: Number, default: 0 },
}, { timestamps: true }));

const pendingSchema = new Schema({
  kind: { type: String, enum: ['new', 'upgrade', 'renewal'] },
  planCode: String, amountCents: Number, periodStart: String, periodEnd: String,
  quoteId: { type: Schema.Types.ObjectId, ref: 'Quote' },
}, { _id: false });

const AgencySubscription = mongoose.model('AgencySubscription', new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  status: { type: String, enum: ['trial', 'active', 'cancelled'], default: 'trial' },
  planCode: { type: String, required: true },
  maxClients: { type: Number, required: true },
  priceCents: { type: Number, default: 0 },
  currency: { type: String, default: null },
  periodStart: { type: String, required: true },
  periodEnd: { type: String, required: true },
  nextPlanCode: { type: String, default: null }, // a smaller plan from the next renewal
  pending: { type: pendingSchema, default: null }, // invoice waiting for payment
  history: [{ _id: false, at: Date, event: String, planCode: String, amountCents: Number, quoteId: Schema.Types.ObjectId }],
}, { timestamps: true }));

module.exports = { AgencyPlan, AgencySubscription };
