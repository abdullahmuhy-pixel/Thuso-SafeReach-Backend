// modules/agency/routes/travellerRoutes.js — /api/agency/my (signed-in travellers)
// A traveller sees the trips, quotes and bookings of the customer records an
// agent has linked to their account, accepts or declines quotes, and pays.
const express = require('express');
const { authenticate } = require('../../../core/middleware/auth');
const { validateParams } = require('../../../core/middleware/validators');
const AgencyRepository = require('../repositories/AgencyRepository');
const { bookingState, quoteAnswerable } = require('../services/rules');
const { toCents } = require('../services/money');
const paystack = require('../services/paystack');
const { acceptQuote, settlePaystack, todayIso } = require('../services/bookings');

const router = express.Router();
router.use(authenticate);
const idParam = validateParams({ id: 'mongoId' });

const myCustomerIds = async user => (await AgencyRepository.customersForUser(user._id)).map(c => String(c._id));
const mine = (rec, ids) => rec && ids.includes(String(rec.customerId && rec.customerId._id ? rec.customerId._id : rec.customerId));
const quoteView = q => {
  const o = q.toObject ? q.toObject() : { ...q };
  delete o.createdBy; delete o.ngoBranch;
  return { ...o, canAnswer: quoteAnswerable(o, todayIso()).ok };
};
const bookingView = b => {
  const o = b.toObject ? b.toObject() : { ...b };
  delete o.ngoBranch;
  o.payments = (o.payments || []).filter(p => p.status === 'success').map(({ method, amountCents, at }) => ({ method, amountCents, at }));
  return { ...o, ...bookingState(b) };
};

router.get('/summary', async (req, res) => {
  const ids = await myCustomerIds(req.user);
  if (!ids.length) return res.json({ linked: false, trips: [], quotes: [], bookings: [], payment: paymentInfo() });
  const [trips, quotes, bookings] = await Promise.all([
    AgencyRepository.tripsForCustomers(ids), AgencyRepository.quotesForCustomers(ids), AgencyRepository.bookingsForCustomers(ids),
  ]);
  res.json({ linked: true, trips, quotes: quotes.map(quoteView), bookings: bookings.map(bookingView), payment: paymentInfo() });
});

function paymentInfo() {
  return { online: paystack.configured(), bankDetails: process.env.AGENCY_BANK_DETAILS || null };
}

async function myQuote(req, res) {
  const q = await AgencyRepository.findQuote(req.params.id);
  if (!mine(q, await myCustomerIds(req.user)) || q.status === 'draft' || q.status === 'cancelled') { res.status(404).json({ error: 'Quote not found' }); return null; }
  return q;
}

router.post('/quotes/:id/accept', idParam, async (req, res) => {
  const q = await myQuote(req, res);
  if (!q) return;
  const r = await acceptQuote(q);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.status(201).json({ booking: bookingView(r.booking) });
});

router.post('/quotes/:id/decline', idParam, async (req, res) => {
  const q = await myQuote(req, res);
  if (!q) return;
  const ok = quoteAnswerable(q, todayIso());
  if (!ok.ok) return res.status(409).json({ error: ok.error });
  await AgencyRepository.updateQuote(q._id, { status: 'declined', answeredAt: new Date() });
  res.json({ success: true });
});

// Starts an online payment for the balance (or part of it).
router.post('/bookings/:id/pay', idParam, async (req, res) => {
  const b = await AgencyRepository.findBooking(req.params.id);
  if (!mine(b, await myCustomerIds(req.user))) return res.status(404).json({ error: 'Booking not found' });
  if (!paystack.configured()) return res.status(503).json({ error: 'Online payment is not available. Pay by bank transfer using your booking number as the reference.' });
  const state = bookingState(b);
  if (b.status === 'cancelled' || state.balanceCents === 0) return res.status(409).json({ error: 'Nothing is due on this booking' });
  let amountCents = state.balanceCents;
  if (req.body && req.body.amount !== undefined) {
    amountCents = toCents(req.body.amount);
    if (amountCents === null || amountCents < 100 || amountCents > state.balanceCents) return res.status(400).json({ error: 'amount must be between 1.00 and the balance due' });
  }
  const email = b.customerId && b.customerId.email;
  if (!email) return res.status(409).json({ error: 'Your agent needs your email address before you can pay online.' });
  const reference = `${b.number}-${Date.now().toString(36)}`.toUpperCase();
  await AgencyRepository.addPayment(b._id, { method: 'paystack', amountCents, reference, status: 'pending', at: new Date() });
  const base = (process.env.PUBLIC_APP_URL || '').replace(/\/$/, '');
  try {
    const r = await paystack.initialize({ email, amountCents, currency: b.currency, reference,
      callbackUrl: base ? `${base}/#/trips/bookings` : undefined, metadata: { bookingNumber: b.number } });
    res.status(201).json({ authorizationUrl: r.authorizationUrl, reference });
  } catch (e) {
    res.status(502).json({ error: 'The payment service did not respond. Please try again.' });
  }
});

// The traveller returns from Paystack with ?reference=...: confirm it.
router.post('/payments/verify', async (req, res) => {
  const ref = req.body && req.body.reference;
  if (typeof ref !== 'string' || !/^[A-Za-z0-9.=-]{6,80}$/.test(ref)) return res.status(400).json({ error: 'Invalid reference' });
  const b = await AgencyRepository.findBookingByPaymentRef(ref);
  if (!mine(b, await myCustomerIds(req.user))) return res.status(404).json({ error: 'Payment not found' });
  try {
    const r = await settlePaystack(ref);
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json({ paid: r.paid || r.already || false, status: r.status, balanceCents: r.balanceCents });
  } catch (e) {
    res.status(502).json({ error: 'Could not confirm the payment yet. It will update automatically.' });
  }
});

module.exports = router;
