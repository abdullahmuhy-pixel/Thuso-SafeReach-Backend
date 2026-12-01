// modules/agency/routes/planRoutes.js
//   /api/agency/plan    (agency accounts)  GET overview · POST /choose { planCode }
//   /api/agency/plans   (admins)           GET plans and subscriptions · PATCH /:code
const express = require('express');
const { authenticate, requireRole } = require('../../../core/middleware/auth');
const subs = require('../services/subscriptions');
const SubscriptionRepository = require('../repositories/SubscriptionRepository');
const { validatePlanUpdate } = require('../services/plans');

const agency = express.Router();
agency.use(authenticate);
const agencyOnly = (req, res, next) => (req.user.role === 'member' && req.user.accountType === 'agency'
  ? next() : res.status(403).json({ error: 'Agency plans are for agency accounts. Switch your account type in Profile.' }));

agency.get('/', agencyOnly, async (req, res) => res.json(await subs.overview(req.user)));

agency.post('/choose', agencyOnly, async (req, res) => {
  const code = req.body && req.body.planCode;
  if (typeof code !== 'string' || !/^[a-z0-9_-]{1,30}$/.test(code)) return res.status(400).json({ error: 'planCode is required' });
  const r = await subs.choose(req.user, code);
  if (r.error) return res.status(r.status || 400).json({ error: r.error });
  res.status(r.quote ? 201 : 200).json({ ...r, plan: await subs.overview(req.user) });
});

const admin = express.Router();
admin.use(authenticate, requireRole('admin'));

admin.get('/', async (req, res) => {
  const [plans, subscriptions] = await Promise.all([subs.plans(), subs.adminList()]);
  res.json({ currency: subs.currency(), plans, subscriptions });
});

admin.patch('/:code', async (req, res) => {
  const all = await subs.plans();
  const plan = all.find(p => p.code === req.params.code);
  if (!plan) return res.status(404).json({ error: 'Plan not found' });
  const v = validatePlanUpdate(req.body, plan, all);
  if (!v.ok) return res.status(400).json({ error: v.error });
  res.json({ plan: await SubscriptionRepository.updatePlan(plan.code, v.value) });
});

module.exports = { agency, admin };
