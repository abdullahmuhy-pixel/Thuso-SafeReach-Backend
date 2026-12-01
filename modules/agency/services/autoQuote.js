// modules/agency/services/autoQuote.js — quotes made the moment a request
// arrives, so a traveller can pay without waiting for an agent:
//   appointment help  the fee an admin set for that service
//   live-priced hotel the hotel's price checked again with the supplier now
// Anything else (car hire, services without a fee, a hotel the supplier no
// longer offers) waits for the desk as before. Never throws: a failed
// automatic quote leaves the request for the desk.
const AgencyRepository = require('../repositories/AgencyRepository');
const FeeRepository = require('../repositories/FeeRepository');
const { validateQuote } = require('./rules');
const { customerForUser } = require('./customers');
const { notifyLater, quoteMessage } = require('../../../core/push/notify');

const SERVICE_QUOTE_DAYS = 7;
const HOTEL_QUOTE_DAYS = 2; // hotel prices move; the quote says so
const vatDefault = () => { const v = Number(process.env.AGENCY_VAT_RATE || 0); return Number.isFinite(v) && v >= 0 && v <= 0.25 ? v : 0; };
const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const enabled = () => process.env.AUTO_QUOTES !== 'off';

async function send(user, lines, currency, { days, notes, branch }) {
  const v = validateQuote({ currency, lines }, { defaultVatRate: vatDefault() });
  if (!v.ok) throw new Error(v.error);
  const customer = await customerForUser(user, { branch });
  const quote = await AgencyRepository.createQuote({
    ...v.value, number: await AgencyRepository.nextNumber('Q'), customerId: customer._id, tripId: null, ngoBranch: branch || null,
    status: 'sent', sentAt: new Date(), validUntil: inDays(days), notes, auto: true,
  });
  notifyLater([user._id], quoteMessage(quote));
  return quote;
}

const amount = cents => (cents / 100).toFixed(2);

// Appointment help: one line at the admin's fee for that service.
async function forService(request, user, service) {
  if (!enabled()) return null;
  try {
    const fee = await FeeRepository.find(`service:${service.id}`);
    if (!fee || fee.active === false || !(fee.cents > 0)) return null;
    return await send(user, [{ kind: 'appointment_service', description: `Booking help: ${service.name}`, quantity: 1, unitPrice: amount(fee.cents) }],
      fee.currency, { days: SERVICE_QUOTE_DAYS, branch: request.ngoBranch,
        notes: 'Our fee for booking the appointment with you. Official fees are paid separately on the official portal. Pay this quote and we start straight away.' });
  } catch (e) {
    console.error(`[auto quote] service request ${request._id}: ${e.message}`);
    return null;
  }
}

// A hotel picked from live prices: the price is checked with the supplier
// again now, and the quote uses that price, not the one the app sent.
async function forHotel(request, user, priceFor, nationality) {
  if (!enabled() || request.kind !== 'hotel' || !request.offer) return null;
  try {
    const live = await priceFor(request, nationality);
    if (!live || !(live.amount > 0)) return null;
    const h = request.hotel;
    const what = [request.offer.name, `${h.checkIn} to ${h.checkOut}`, live.room, live.board].filter(Boolean).join(', ');
    return await send(user, [{ kind: 'accommodation', description: what.slice(0, 200), quantity: 1, unitPrice: live.amount.toFixed(2) }],
      live.currency, { days: HOTEL_QUOTE_DAYS, branch: request.ngoBranch,
        notes: `Price checked with the hotel supplier just now${live.refundable ? '' : '. This rate cannot be refunded'}. Hotel prices change, so this quote is valid for ${HOTEL_QUOTE_DAYS} days.` });
  } catch (e) {
    console.error(`[auto quote] hotel request ${request._id}: ${e.message}`);
    return null;
  }
}

module.exports = { forService, forHotel, SERVICE_QUOTE_DAYS, HOTEL_QUOTE_DAYS };
