// modules/agency/services/afterPayment.js — what happens by itself once a
// quote is paid in full, so nobody has to watch for payments:
//   agency plan invoice   the plan switches on
//   live-priced hotel     the room is booked with the supplier
//   appointment help      the request moves to "being booked" and you are told
//   anything else         you are told the payment came in
const AgencyRepository = require('../repositories/AgencyRepository');
const { notifyUsers, notifyStaff } = require('../../../core/push/notify');

const idOf = v => String(v && v._id ? v._id : v);
const money = b => `${b.currency} ${(b.totalCents / 100).toFixed(2)}`;

async function run(booking) {
  const plan = await require('./subscriptions').onBookingPaid(booking);
  if (plan) return notifyStaff(null, { title: 'Agency plan paid', body: 'The plan is now active. Nothing to do.', tag: `paid-${booking._id}` }, { adminsOnly: true });

  const quote = booking.quoteId ? await AgencyRepository.findQuote(idOf(booking.quoteId)) : null;
  if (quote) {
    const hotel = await require('../../stays/services/hotelBooking').bookPaidHotel(quote);
    if (hotel) return hotel; // it told the desk and the traveller itself

    const ServiceRequestRepository = require('../../appointments/repositories/ServiceRequestRepository');
    const r = await ServiceRequestRepository.findByQuote(quote._id);
    if (r) {
      const { byId } = require('../../appointments/services/serviceCatalog');
      const s = byId(r.serviceId);
      if (r.status === 'new') await ServiceRequestRepository.update(r._id, { status: 'in_progress' }, { at: new Date(), status: 'in_progress', note: `Paid (${booking.number})`, by: 'app' });
      await notifyUsers([idOf(r.userId)], { title: 'Payment received', body: `We are booking your ${s ? s.name : 'appointment'} and will tell you the date.`, url: '/app/#/appointments/requests', tag: `service-${r._id}` });
      return notifyStaff(r.ngoBranch, { title: 'Paid: book the appointment', body: `${s ? s.name : 'Appointment help'}, ${money(booking)} received. Book it and record the date.`, tag: `service-${r._id}` }, { urgency: 'high' });
    }
  }
  return notifyStaff(booking.ngoBranch, { title: `Payment received: ${booking.number}`, body: `${money(booking)} paid in full.`, tag: `paid-${booking._id}` });
}

// Runs after the payment is recorded without holding up the answer to the
// traveller or Paystack. Errors are logged, never thrown.
let pending = Promise.resolve();
function afterPayment(booking) {
  pending = pending.then(() => run(booking)).catch(e => console.error(`[after payment] ${booking.number}: ${e.message}`));
  return pending;
}
const settled = () => pending; // tests wait on this

module.exports = { afterPayment, settled };
