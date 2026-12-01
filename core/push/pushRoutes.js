// core/push/pushRoutes.js — /api/push
//   GET    /key           the server's public key (browsers need it to subscribe)
//   POST   /subscribe     save this device for the signed-in account
//   DELETE /subscribe     forget this device
//   GET    /status        how many devices this account has
//   POST   /test          send a test notification to this account's devices
const express = require('express');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('../middleware/auth');
const PushSubscriptionRepository = require('./PushSubscriptionRepository');
const { vapidKeys, validSubscription } = require('./webpush');
const { notifyUsers } = require('./notify');

const router = express.Router();
const testLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });

router.get('/key', (req, res) => {
  const keys = vapidKeys();
  if (!keys) return res.status(503).json({ error: 'Notifications are not set up on this server' });
  res.json({ publicKey: keys.publicKeyB64 });
});

router.post('/subscribe', authenticate, async (req, res) => {
  const b = req.body || {};
  const sub = b.subscription || {};
  if (!validSubscription(sub)) return res.status(400).json({ error: 'subscription must have an https endpoint and p256dh and auth keys' });
  if (sub.endpoint.length > 1000) return res.status(400).json({ error: 'endpoint is too long' });
  const isStaff = ['coordinator', 'admin'].includes(req.user.role);
  const app = b.app === 'desk' && isStaff ? 'desk' : 'app';
  await PushSubscriptionRepository.upsert({
    userId: req.user._id, endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    app, device: typeof b.device === 'string' ? b.device.slice(0, 120) : null,
  });
  res.status(201).json({ ok: true, app });
});

router.delete('/subscribe', authenticate, async (req, res) => {
  const endpoint = req.body && req.body.endpoint;
  if (typeof endpoint !== 'string' || !endpoint) return res.status(400).json({ error: 'endpoint is required' });
  await PushSubscriptionRepository.removeEndpoint(endpoint, req.user._id);
  res.json({ ok: true });
});

router.get('/status', authenticate, async (req, res) => {
  const subs = await PushSubscriptionRepository.findByUser(req.user._id);
  res.json({ devices: subs.length, endpoints: subs.map(s => s.endpoint) });
});

router.post('/test', authenticate, testLimiter, async (req, res) => {
  const app = req.body && req.body.app === 'desk' ? 'desk' : 'app';
  const sent = await notifyUsers([req.user._id], {
    title: 'Notifications are on', body: 'You will hear about appointment slots, price drops and quotes here.',
    url: app === 'desk' ? '/app/desk.html' : '/app/#/home', tag: 'test',
  }, { app });
  if (!sent) return res.status(409).json({ error: 'No device could be reached. Turn notifications off and on again on this device.' });
  res.json({ sent });
});

module.exports = router;
