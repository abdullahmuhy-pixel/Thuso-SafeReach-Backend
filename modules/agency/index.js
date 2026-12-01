// modules/agency — the travel agency itself: customers, trips (itineraries),
// quotes, bookings, payments (Paystack, EFT, cash) and reports; and the
// monthly plans agency accounts pay for, sized by how many clients they keep.
const paymentRoutes = require('./routes/paymentRoutes');
const travellerRoutes = require('./routes/travellerRoutes');
const staffRoutes = require('./routes/staffRoutes');
const planRoutes = require('./routes/planRoutes');
const feeRoutes = require('./routes/feeRoutes');
const SubscriptionRepository = require('./repositories/SubscriptionRepository');
const subscriptions = require('./services/subscriptions');

const AgencyRepository = require('./repositories/AgencyRepository');

module.exports = {
  id: 'agency',
  name: 'Agency',
  description: 'Customers, trips, quotes, bookings and payments',
  required: false,
  mounts: [
    ['/api/agency/payments', paymentRoutes],
    ['/api/agency/my', travellerRoutes],
    ['/api/agency/plan', planRoutes.agency],   // before the staff router, which is staff-only
    ['/api/agency/plans', planRoutes.admin],
    ['/api/agency/fees', feeRoutes],
    ['/api/agency', staffRoutes],
  ],
  async erase(userId) { await AgencyRepository.unlinkUser(userId); await SubscriptionRepository.deleteByUser(userId); },
  // Plan renewals: invoices go out a week before each month ends.
  start() {
    const run = () => subscriptions.sweep().then(n => { if (n) console.log(`[agency plans] ${n} renewal invoice(s) sent`); }).catch(e => console.error('[agency plans] sweep failed:', e.message));
    setTimeout(run, 60 * 1000);
    setInterval(run, 6 * 60 * 60 * 1000).unref();
  },
};
