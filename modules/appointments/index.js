// modules/appointments — government appointments, two ways:
//   alerts    when hard-to-get slots open (Spain's Cita Previa first); the
//             checking is done by the slotwatch worker (workers/slotwatch)
//   assisted  a traveller asks and an agent books it on the official system
//             (any service in the catalogue: services/serviceCatalog.js)
const express = require('express');
const appointmentRoutes = require('./routes/appointmentRoutes');
const workerRoutes = require('./routes/workerRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const documentRoutes = require('./routes/documentRoutes');
const clientRoutes = require('./routes/clientRoutes');

// One mount for /api/appointments: services and requests, then alerts.
const routes = express.Router();
routes.use(serviceRoutes);
routes.use(documentRoutes);
routes.use(clientRoutes);
routes.use(appointmentRoutes);

const AppointmentWatchRepository = require('./repositories/AppointmentWatchRepository');
const AppointmentAlertRepository = require('./repositories/AppointmentAlertRepository');
const ServiceRequestRepository = require('./repositories/ServiceRequestRepository');
const DocumentRepository = require('./repositories/DocumentRepository');
const AgencyClientRepository = require('./repositories/AgencyClientRepository');

module.exports = {
  id: 'appointments',
  name: 'Appointments',
  description: 'Slot alerts and booking help for visa, passport, ID and police appointments',
  required: false,
  mounts: [
    ['/api/appointments/worker', workerRoutes],
    ['/api/appointments', routes],
  ],
  // Deleting watches deletes the encrypted identity details with them.
  async erase(userId) {
    await AppointmentWatchRepository.deleteByUser(userId);
    await AppointmentAlertRepository.deleteByUser(userId);
    await ServiceRequestRepository.deleteByUser(userId);
    await DocumentRepository.deleteByUser(userId);
    await AgencyClientRepository.deleteByUser(userId);
  },
};
