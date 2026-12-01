// modules/agency — the travel agency itself: customers, trips (itineraries),
// quotes, bookings, payments (Paystack, EFT, cash) and reports.
const paymentRoutes = require('./routes/paymentRoutes');
const travellerRoutes = require('./routes/travellerRoutes');
const staffRoutes = require('./routes/staffRoutes');

const AgencyRepository = require('./repositories/AgencyRepository');

module.exports = {
  id: 'agency',
  name: 'Agency',
  description: 'Customers, trips, quotes, bookings and payments',
  required: false,
  mounts: [
    ['/api/agency/payments', paymentRoutes],
    ['/api/agency/my', travellerRoutes],
    ['/api/agency', staffRoutes],
  ],
  async erase(userId) { await AgencyRepository.unlinkUser(userId); },
};
