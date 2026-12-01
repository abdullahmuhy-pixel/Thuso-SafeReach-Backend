// modules/stays/services/checkout.js — booking a hotel the modern way: the
// price shown already includes your commission, the traveller pays by card in
// the app, and the room is booked at once. No quotes, no waiting.
//
//   start     fresh price from LiteAPI for the hotel and dates, held with
//             prebook; LiteAPI's card form gets its secretKey
//   (card)    the traveller pays LiteAPI in the app (LiteAPI is the merchant;
//             your commission is the booking margin, paid to you by LiteAPI)
//   complete  the booking is confirmed with the payment's transactionId
const StayRequestRepository = require('../repositories/StayRequestRepository');
const { getProvider } = require('./hotelSearch');
const { commission } = require('../../../core/settings/commission');
const { brand } = require('../../../core/config/brand');
const { CURRENCIES } = require('../../agency/services/money');
const { notifyUsers, notifyStaff } = require('../../../core/push/notify');
const rules = require('./rules');

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const NAME = v => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 60;
const idOf = v => String(v && v._id ? v._id : v);
const err = (status, error) => ({ status, error });

function validateCheckout(b, today) {
  if (!b || typeof b !== 'object') return { ok: false, error: 'Request body must be a JSON object' };
  if (!(typeof b.hotelId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(b.hotelId))) return { ok: false, error: 'hotelId is not valid' };
  const v = rules.validateSearch({ destination: b.destination || 'Hotel', checkIn: b.checkIn, checkOut: b.checkOut, rooms: b.rooms, adults: b.adults, children: b.children, currency: b.currency }, today, { currency: brand().currency, nationality: brand().country });
  if (!v.ok) return v;
  const g = b.guest || {};
  if (!NAME(g.firstName) || !NAME(g.lastName)) return { ok: false, error: 'Enter the first and last name of the main guest, as on their ID' };
  if (!EMAIL.test(String(g.email || '').trim())) return { ok: false, error: 'Enter an email address for the booking confirmation' };
  if (g.phone !== undefined && g.phone !== null && g.phone !== '' && !/^\+?[0-9 ()-]{6,20}$/.test(g.phone)) return { ok: false, error: 'Phone number is not valid' };
  const currency = (b.currency || brand().currency).toUpperCase();
  if (!CURRENCIES.includes(currency)) return { ok: false, error: `currency must be one of ${CURRENCIES.join(', ')}` };
  return { ok: true, value: {
    hotelId: b.hotelId, name: typeof b.name === 'string' ? b.name.trim().slice(0, 160) : 'Hotel', query: { ...v.query, currency },
    guest: { firstName: g.firstName.trim(), lastName: g.lastName.trim(), email: String(g.email).trim(), phone: g.phone ? String(g.phone).trim() : null },
  } };
}

async function start(user, body, { clientId = null, today }) {
  const v = validateCheckout(body, today);
  if (!v.ok) return err(400, v.error);
  const p = getProvider();
  if (!p || typeof p.prebook !== 'function') return err(503, 'Hotel booking is not connected yet');
  p.margin = await commission('hotels');
  const q = v.value.query;
  const live = await p.rateFor({ hotelId: v.value.hotelId, checkIn: q.checkIn, checkOut: q.checkOut, rooms: q.rooms, adults: q.adults, children: q.children, currency: q.currency, nationality: q.nationality || brand().country });
  if (!live || !live.offerId) return err(409, 'This hotel has no room left for these dates. Pick another hotel.');
  const held = await p.prebook(live.offerId, { usePaymentSdk: true });
  if (!held.secretKey || !held.transactionId) return err(502, 'The card payment could not be started. Please try again.');
  const amountCents = Math.round(held.price * 100);
  const hotel = { destination: body.destination ? String(body.destination).slice(0, 120) : v.value.name, checkIn: q.checkIn, checkOut: q.checkOut, rooms: q.rooms, adults: q.adults, children: q.children, nights: rules.daysBetween(q.checkIn, q.checkOut) };
  const now = new Date();
  const r = await StayRequestRepository.create({
    kind: 'hotel', userId: user._id, clientId, ngoBranch: user.ngoBranch || null, consentAt: now,
    hotel, offer: { provider: 'liteapi', hotelId: v.value.hotelId, name: v.value.name, amountCents, currency: held.currency, room: live.room, board: live.board, refundable: held.refundable },
    summary: `${v.value.name}, ${rules.dayLabel(q.checkIn)} to ${rules.dayLabel(q.checkOut)}`,
    status: 'awaiting_payment', guest: v.value.guest,
    checkout: { provider: 'liteapi', prebookId: held.prebookId, transactionId: held.transactionId, amountCents, currency: held.currency, refundable: held.refundable, startedAt: now, test: !!p.sandbox },
    history: [{ at: now, status: 'awaiting_payment', note: 'Card payment started', by: 'traveller' }],
  });
  return { checkout: { id: String(r._id), amountCents, currency: held.currency, refundable: held.refundable, room: live.room, board: live.board,
    secretKey: held.secretKey, publicKey: p.sandbox ? 'sandbox' : 'live', test: !!p.sandbox, business: brand().name } };
}

async function complete(user, id) {
  const r = await StayRequestRepository.findById(id);
  if (!r || idOf(r.userId) !== String(user._id) || !r.checkout) return err(404, 'Booking not found');
  if (r.status === 'booked') return { request: r, already: true };
  if (r.status !== 'awaiting_payment') return err(409, 'This booking was cancelled');
  const p = getProvider();
  if (!p) return err(503, 'Hotel booking is not connected yet');
  const g = r.guest;
  let done;
  try {
    done = await p.book({
      prebookId: r.checkout.prebookId, clientReference: `BR-${id}`,
      holder: { firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone || user.phoneNumber || '' },
      guests: Array.from({ length: r.hotel.rooms || 1 }, (_, i) => ({ occupancyNumber: i + 1, firstName: g.firstName, lastName: g.lastName, email: g.email })),
      payment: { method: 'TRANSACTION_ID', transactionId: r.checkout.transactionId },
    });
  } catch (e) {
    console.error(`[hotel checkout] ${id}: ${e.message}`);
    return err(402, 'The payment has not gone through yet. If you paid, wait a moment and tap Check again.');
  }
  if (!done.bookingId || (done.status && done.status !== 'CONFIRMED')) return err(409, `The hotel did not confirm (${done.status || 'no booking number'}). You have not been charged for a booking; contact us if money left your account.`);
  const reference = done.hotelConfirmationCode ? `${done.bookingId} (hotel: ${done.hotelConfirmationCode})` : done.bookingId;
  const now = new Date();
  const updated = await StayRequestRepository.update(r._id, { status: 'booked', reference: reference.slice(0, 80), 'checkout.paidAt': now, 'checkout.bookingId': done.bookingId },
    { at: now, status: 'booked', note: `Paid by card and booked. Reference ${reference}`, by: 'app' });
  notifyUsers([user._id], { title: 'Your hotel is booked', body: `${r.offer.name}. Reference ${done.bookingId}. The confirmation is in Travel > Hotels.`, url: '/app/#/stays/hotels/requests', tag: `stay-${r._id}` }).catch(() => {});
  notifyStaff(r.ngoBranch, { title: 'New hotel booking', body: `${r.summary}: ${r.checkout.currency} ${(r.checkout.amountCents / 100).toFixed(2)} paid by card. Nothing to do.`, tag: `stay-${r._id}` }).catch(() => {});
  return { request: updated };
}

module.exports = { validateCheckout, start, complete };
