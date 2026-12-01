// modules/flights — the cheapest-flight robot: search across fare sources,
// a cheapest-day calendar, and price watches that alert when fares drop.
const flightRoutes = require('./routes/flightRoutes');
const PriceWatchSweeper = require('./services/PriceWatchSweeper');

const PriceWatchRepository = require('./repositories/PriceWatchRepository');
const PriceAlertRepository = require('./repositories/PriceAlertRepository');

module.exports = {
  id: 'flights',
  name: 'Flights',
  description: 'Cheapest-fare search, fare calendar and price-drop alerts',
  required: false,
  mounts: [['/api/flights', flightRoutes]],
  start() { PriceWatchSweeper.start(); },
  async erase(userId) {
    await PriceWatchRepository.deleteByUser(userId);
    await PriceAlertRepository.deleteByUser(userId);
  },
};
