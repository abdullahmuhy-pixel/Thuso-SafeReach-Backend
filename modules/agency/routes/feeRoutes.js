// modules/agency/routes/feeRoutes.js — /api/agency/fees (admins)
// The agency's fee for helping book each appointment service. With a fee set,
// a traveller's request gets its quote straight away.
//   GET  /                 services that offer booking help, with their fees
//   PUT  /service/:id      { amount: '350.00' | null, currency, active }
const express = require('express');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const { brand } = require('../../../core/config/brand');
const FeeRepository = require('../repositories/FeeRepository');
const { CURRENCIES, toCents } = require('../services/money');
const { SERVICES, COUNTRIES, byId } = require('../../appointments/services/serviceCatalog');

const router = express.Router();
router.use(authenticate, requireRole('admin'));

router.get('/', async (req, res) => {
  const fees = new Map((await FeeRepository.list()).map(f => [f.key, f]));
  const services = SERVICES.filter(s => s.modes.includes('assisted')).map(s => {
    const f = fees.get(`service:${s.id}`);
    return { id: s.id, name: s.name, country: s.country, countryName: COUNTRIES[s.country].name,
      fee: f ? { cents: f.cents, currency: f.currency, active: f.active !== false } : null };
  });
  res.json({ currency: brand().currency, currencies: CURRENCIES, services });
});

router.put('/service/:id', async (req, res) => {
  const s = byId(req.params.id);
  if (!s || !s.modes.includes('assisted')) return res.status(404).json({ error: 'Service not found' });
  const b = req.body || {};
  if (b.amount === null || b.amount === '') { await FeeRepository.remove(`service:${s.id}`); return res.json({ fee: null }); }
  const cents = toCents(b.amount);
  if (cents === null || cents < 100 || cents > 100000000) return res.status(400).json({ error: 'amount must be like 350.00' });
  const currency = b.currency || brand().currency;
  if (!CURRENCIES.includes(currency)) return res.status(400).json({ error: `currency must be one of ${CURRENCIES.join(', ')}` });
  if (b.active !== undefined && typeof b.active !== 'boolean') return res.status(400).json({ error: 'active must be true or false' });
  const f = await FeeRepository.set(`service:${s.id}`, { cents, currency, active: b.active !== false });
  res.json({ fee: { cents: f.cents, currency: f.currency, active: f.active !== false } });
});

module.exports = router;
