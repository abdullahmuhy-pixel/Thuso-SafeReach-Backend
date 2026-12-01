// modules/accounts — sign-in, roles, staff accounts, branches, two-factor.
// Required: every other module relies on its users and its auth middleware.
const authRoutes = require('./routes/authRoutes');
const coordinatorAuthRoutes = require('./routes/coordinatorAuthRoutes');
const adminRoutes = require('./routes/adminRoutes');

module.exports = {
  id: 'accounts',
  name: 'Accounts',
  description: 'Traveller and staff accounts, roles, branches and two-factor sign-in',
  required: true,
  mounts: [
    ['/api/auth', authRoutes],
    ['/api/coordinator/auth', coordinatorAuthRoutes],
    ['/api/admin', adminRoutes],
  ],
};
