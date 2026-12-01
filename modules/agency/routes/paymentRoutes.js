// modules/agency/routes/paymentRoutes.js — /api/agency/payments
// Paystack webhook: verify the signature on the raw body, answer 200 fast,
// then confirm the transaction with Paystack and record it once.
const express = require('express');
const paystack = require('../services/paystack');
const { settlePaystack } = require('../services/bookings');

const router = express.Router();

router.post('/paystack/webhook', (req, res) => {
  if (!paystack.verifyWebhook(req.rawBody, req.headers)) return res.status(401).json({ error: 'Invalid signature' });
  res.sendStatus(200);
  const event = req.body || {};
  if (event.event !== 'charge.success' || !event.data || !event.data.reference) return;
  settlePaystack(String(event.data.reference))
    .then(r => { if (r.error) console.warn(`[agency] webhook ${event.data.reference}: ${r.error}`); })
    .catch(e => console.error(`[agency] webhook ${event.data.reference} failed: ${e.message}`));
});

module.exports = router;
