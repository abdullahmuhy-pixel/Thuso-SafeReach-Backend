// modules/agency/services/bookings.js — accepting a quote, and applying a
// Paystack payment exactly once (the webhook and the traveller's return to
// the app can both report the same payment).
const AgencyRepository = require('../repositories/AgencyRepository');
const paystack = require('./paystack');
const { quoteAnswerable, bookingState } = require('./rules');
const { publish } = require('../../../core/events');

const todayIso = () => new Date().toISOString().slice(0, 10);

async function acceptQuote(quote) {
  const ok = quoteAnswerable(quote, todayIso());
  if (!ok.ok) return { error: ok.error, status: 409 };
  const booking = await AgencyRepository.createBooking({
    number: await AgencyRepository.nextNumber('B'),
    quoteId: quote._id, customerId: quote.customerId._id || quote.customerId, tripId: quote.tripId || null,
    currency: quote.currency, totalCents: quote.totalCents, ngoBranch: quote.ngoBranch || null,
  });
  await AgencyRepository.updateQuote(quote._id, { status: 'accepted', answeredAt: new Date(), bookingId: booking._id });
  if (quote.tripId) await AgencyRepository.updateTrip(quote.tripId, { status: 'booked' });
  publish('quote_accepted', { id: quote._id, branchId: quote.ngoBranch });
  return { booking };
}

async function refreshStatus(booking) {
  const state = bookingState(booking);
  if (state.status !== booking.status) await AgencyRepository.setBookingStatus(booking._id, state.status);
  // A paid agency plan invoice switches the plan on.
  if (state.status === 'paid' && booking.status !== 'paid') {
    const plan = await require('./subscriptions').onBookingPaid(booking);
    const { notifyStaffLater } = require('../../../core/push/notify');
    notifyStaffLater(booking.ngoBranch, { title: plan ? 'Agency plan paid' : `Payment received: ${booking.number}`,
      body: plan ? 'The plan is now active.' : `${booking.currency} ${(booking.totalCents / 100).toFixed(2)} paid in full. Start the work.`, tag: `paid-${booking._id}` });
  }
  return { ...state };
}

// Checks the reference with Paystack itself, then records it once.
async function settlePaystack(reference) {
  const booking = await AgencyRepository.findBookingByPaymentRef(reference);
  if (!booking) return { error: 'Unknown payment reference', status: 404 };
  const pending = booking.payments.find(p => p.reference === reference);
  if (pending.status === 'success') return { booking, already: true, ...bookingState(booking) };
  const v = await paystack.verify(reference);
  if (!v.paid) return { booking, paid: false, ...bookingState(booking) };
  if (v.amountCents !== pending.amountCents || v.currency !== booking.currency) {
    console.error(`[agency] Paystack amount mismatch for ${reference}: expected ${pending.amountCents} ${booking.currency}, got ${v.amountCents} ${v.currency}`);
    return { error: 'Payment amount does not match. An agent will check it.', status: 409 };
  }
  const updated = await AgencyRepository.markPaymentSuccess(booking._id, reference);
  if (!updated) return { booking, already: true, ...bookingState(booking) }; // another request got there first
  const state = await refreshStatus(updated);
  publish('payment_received', { id: booking._id, branchId: booking.ngoBranch });
  return { booking: updated, paid: true, ...state };
}

module.exports = { acceptQuote, refreshStatus, settlePaystack, todayIso };
