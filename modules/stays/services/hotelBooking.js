// modules/stays/services/hotelBooking.js — booking the room by itself once a
// live-priced hotel quote is paid in full:
//   1. ask the supplier for the same hotel and dates again (a fresh offer);
//   2. hold it (prebook) and check the price is not above what was paid;
//   3. confirm it (book) and record the supplier's booking number.
// If any step fails, nothing is booked: the desk is told at once to book by
// hand and the traveller is told the room is being confirmed.
const StayRequestRepository = require('../repositories/StayRequestRepository');
const AgencyClientRepository = require('../../appointments/repositories/AgencyClientRepository');
const { getProvider, testPricesAllowed } = require('./hotelSearch');
const { brand } = require('../../../core/config/brand');
const { notifyUsers, notifyStaff } = require('../../../core/push/notify');

const TOLERANCE = 0.005; // half a percent for rounding between rate and prebook
const enabled = () => process.env.AUTO_HOTEL_BOOKING !== 'off';
const idOf = v => String(v && v._id ? v._id : v);

function names(full) {
  const parts = String(full || 'Guest').trim().split(/\s+/);
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') || parts[0] };
}

// The amount paid for the room (the accommodation lines of the quote).
const paidFor = quote => (quote.lines || []).filter(l => l.kind === 'accommodation').reduce((s, l) => s + (l.totalCents ?? l.unitPriceCents * (l.quantity || 1)), 0);

async function fail(r, why) {
  console.error(`[hotel booking] request ${r._id}: ${why}`);
  await StayRequestRepository.update(r._id, { status: 'in_progress' }, { at: new Date(), status: 'in_progress', note: `Paid. Automatic booking stopped: ${why}. Book by hand.`, by: 'app' });
  await notifyStaff(r.ngoBranch, { title: 'Paid hotel needs booking by hand', body: `${r.summary || 'Hotel'}: ${why}.`, tag: `stay-${r._id}` }, { urgency: 'high' });
  await notifyUsers([idOf(r.userId)], { title: 'Payment received', body: 'We are confirming your room and will send the booking number shortly.', url: '/app/#/stays/requests', tag: `stay-${r._id}` });
  return { booked: false, reason: why };
}

async function bookPaidHotel(quote, { now = new Date() } = {}) {
  const r = await StayRequestRepository.findByQuote(quote._id);
  if (!r || r.kind !== 'hotel' || !r.offer || !r.hotel) return null;
  if (!['quoted', 'new', 'in_progress'].includes(r.status)) return null; // already booked or closed
  if (!enabled()) return fail(r, 'automatic booking is switched off');
  const p = getProvider();
  if (!p || typeof p.book !== 'function') return fail(r, 'no hotel supplier is connected');
  if (p.sandbox && !testPricesAllowed()) return fail(r, 'the hotel key is a test key');

  const paidCents = paidFor(quote);
  try {
    const h = r.hotel;
    const fresh = await p.rateFor({ hotelId: r.offer.hotelId, checkIn: h.checkIn, checkOut: h.checkOut, rooms: h.rooms || 1, adults: h.adults || 1,
      children: h.children || 0, currency: quote.currency, nationality: brand().country });
    if (!fresh || !fresh.offerId) return fail(r, 'the hotel has no room for these dates any more');
    if (fresh.currency !== quote.currency) return fail(r, `the supplier price is in ${fresh.currency}, not ${quote.currency}`);
    const held = await p.prebook(fresh.offerId);
    const heldCents = Math.round(held.price * 100);
    if (held.currency && held.currency !== quote.currency) return fail(r, `the held price is in ${held.currency}`);
    if (heldCents > paidCents * (1 + TOLERANCE)) {
      return fail(r, `the price went up to ${quote.currency} ${(heldCents / 100).toFixed(2)} (paid ${(paidCents / 100).toFixed(2)})`);
    }

    const traveller = r.userId && r.userId._id ? r.userId : { fullName: 'Guest', phoneNumber: null };
    const client = r.clientId ? await AgencyClientRepository.findById(idOf(r.clientId)) : null;
    const guestName = names(client ? client.fullName : traveller.fullName);
    const email = (client && client.email) || brand().supportEmail || 'bookings@example.com';
    const phone = (client && client.phoneNumber) || traveller.phoneNumber || brand().supportPhone || '';
    const guests = Array.from({ length: h.rooms || 1 }, (_, i) => ({ occupancyNumber: i + 1, ...guestName, email }));
    const done = await p.book({ prebookId: held.prebookId, clientReference: `BR-${idOf(r._id)}`, holder: { ...names(traveller.fullName), email, phone }, guests });
    if (!done.bookingId || (done.status && done.status !== 'CONFIRMED')) return fail(r, `the supplier answered ${done.status || 'without a booking number'}`);

    const reference = done.hotelConfirmationCode ? `${done.bookingId} (hotel: ${done.hotelConfirmationCode})` : done.bookingId;
    await StayRequestRepository.update(r._id, { status: 'booked', reference: reference.slice(0, 80) },
      { at: now, status: 'booked', note: `Booked automatically with ${p.name}${done.sandbox ? ' (test booking)' : ''}. Reference ${reference}`, by: 'app' });
    await notifyUsers([idOf(r.userId)], { title: 'Your hotel is booked', body: `${r.offer.name}, ${h.checkIn} to ${h.checkOut}. Reference ${done.bookingId}.`, url: '/app/#/stays/requests', tag: `stay-${r._id}` });
    await notifyStaff(r.ngoBranch, { title: 'Hotel booked automatically', body: `${r.offer.name}: reference ${done.bookingId}. Nothing to do.`, tag: `stay-${r._id}` });
    return { booked: true, reference };
  } catch (e) {
    return fail(r, `supplier error (${e.message})`);
  }
}

module.exports = { bookPaidHotel, paidFor, names };
