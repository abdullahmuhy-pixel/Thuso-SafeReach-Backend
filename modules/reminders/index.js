// modules/reminders — reminders that run by themselves every hour, so a
// one-person agency does not have to chase anyone: quotes about to expire,
// passports running out, trips, hotels and appointments coming up, requests
// still waiting for a price, and a weekly summary.
const express = require('express');
const { authenticate, requireRole } = require('../../core/middleware/auth');
const { runAll } = require('./services/jobs');

// Admins can run the reminders now (they also run every hour by themselves).
const routes = express.Router();
routes.post('/run', authenticate, requireRole('admin'), async (req, res) => res.json({ sent: await runAll() }));

module.exports = {
  id: 'reminders',
  name: 'Reminders',
  description: 'Automatic reminders to travellers and to the desk',
  required: false,
  mounts: [['/api/reminders', routes]],
  start() {
    const run = () => runAll().then(r => {
      const sent = Object.values(r).reduce((a, b) => a + b, 0);
      if (sent) console.log(`[reminders] sent ${sent}: ${JSON.stringify(r)}`);
    }).catch(e => console.error('[reminders] run failed:', e.message));
    setTimeout(run, 2 * 60 * 1000);
    setInterval(run, 60 * 60 * 1000).unref();
  },
};
