// modules/appointments — alerts when hard-to-get government appointment slots
// open (Spain's Cita Previa first). The checking itself is done by the
// slotwatch worker (workers/slotwatch), which reports results to this module.
const appointmentRoutes = require('./routes/appointmentRoutes');
const workerRoutes = require('./routes/workerRoutes');

module.exports = {
  id: 'appointments',
  name: 'Appointments',
  description: 'Alerts when visa, residence and ID appointment slots open',
  required: false,
  mounts: [
    ['/api/appointments/worker', workerRoutes],
    ['/api/appointments', appointmentRoutes],
  ],
};
