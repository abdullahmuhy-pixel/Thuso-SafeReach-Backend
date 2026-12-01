// modules/appointments — government appointments, two ways:
//   alerts    when hard-to-get slots open (Spain's Cita Previa first); the
//             checking is done by the slotwatch worker (workers/slotwatch)
//   assisted  a traveller asks and an agent books it on the official system
//             (any service in the catalogue: services/serviceCatalog.js)
const appointmentRoutes = require('./routes/appointmentRoutes');
const workerRoutes = require('./routes/workerRoutes');
const serviceRoutes = require('./routes/serviceRoutes');

module.exports = {
  id: 'appointments',
  name: 'Appointments',
  description: 'Slot alerts and booking help for visa, passport, ID and police appointments',
  required: false,
  mounts: [
    ['/api/appointments/worker', workerRoutes],
    ['/api/appointments', serviceRoutes],
    ['/api/appointments', appointmentRoutes],
  ],
};
