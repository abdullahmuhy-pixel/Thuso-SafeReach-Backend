// modules/stays — hotel and car hire. Travellers (and agencies, for their
// clients) send a request; staff find options and answer with an agency
// quote, which the traveller accepts and pays like any other quote.
// Live hotel and car price search can be added here as providers once a
// supplier approves API access (see docs/PLATFORM.md).
const stayRoutes = require('./routes/stayRoutes');
const StayRequestRepository = require('./repositories/StayRequestRepository');

module.exports = {
  id: 'stays',
  name: 'Hotels and car hire',
  description: 'Hotel and car hire requests answered with quotes',
  required: false,
  mounts: [['/api/stays', stayRoutes]],
  async erase(userId) { await StayRequestRepository.deleteByUser(userId); },
};
