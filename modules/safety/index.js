// modules/safety — Thuso SafeReach: check-in timers, SOS, incident reports and
// the coordinator response desk. API paths are unchanged from the original
// SafeReach backend so existing apps keep working.
const checkinRoutes = require('./routes/checkinRoutes');
const sosRoutes = require('./routes/sosRoutes');
const incidentRoutes = require('./routes/incidentRoutes');
const coordinatorRoutes = require('./routes/coordinatorRoutes');
const CheckInSweeper = require('./services/CheckInSweeper');

const CheckInRepository = require('./repositories/CheckInRepository');
const IncidentRepository = require('./repositories/IncidentRepository');
const SOSAlertRepository = require('./repositories/SOSAlertRepository');

module.exports = {
  id: 'safety',
  name: 'SafeReach',
  description: 'Check-in timers, SOS alerts, incident reports and a coordinator response desk',
  required: false,
  mounts: [
    ['/api/checkin', checkinRoutes],
    ['/api/sos', sosRoutes],
    ['/api/incidents', incidentRoutes],
    ['/api/coordinator', coordinatorRoutes],
  ],
  start() { CheckInSweeper.start(); },
  async erase(userId) {
    await CheckInRepository.deleteByUser(userId);
    await IncidentRepository.deleteByUser(userId);
    await SOSAlertRepository.deleteByUser(userId);
  },
};
