// modules/agency/services/plans.js — agency subscription rules (pure, unit
// tested). An agency account pays a flat monthly fee for a plan sized by how
// many clients it keeps. Adding a client beyond the plan needs an upgrade.
//
// Dates are calendar days ('YYYY-MM-DD'). A period runs from periodStart up
// to, not including, periodEnd (one calendar month).
const { toCents } = require('./money');

const TRIAL_DAYS = () => intEnv('AGENCY_TRIAL_DAYS', 14, 0, 90);
const TRIAL_CLIENTS = () => intEnv('AGENCY_TRIAL_CLIENTS', 10, 1, 1000);
const GRACE_DAYS = 7;          // after periodEnd: clients stay usable, no new ones
const RENEW_BEFORE_DAYS = 7;   // renewal invoice goes out this many days early
const INVOICE_VALID_DAYS = 7;

function intEnv(name, def, min, max) {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v >= min && v <= max ? v : def;
}

// Starting prices (monthly, excluding VAT). Admins change them on the desk.
const DEFAULT_PLANS = [
  { code: 'starter', name: 'Starter', maxClients: 50, monthlyCents: 49900, sort: 1 },
  { code: 'growth', name: 'Growth', maxClients: 100, monthlyCents: 89900, sort: 2 },
  { code: 'business', name: 'Business', maxClients: 250, monthlyCents: 179900, sort: 3 },
  { code: 'enterprise', name: 'Enterprise', maxClients: 500, monthlyCents: 299900, sort: 4 },
];

const DAY = 86400000;
const toDay = d => new Date(`${d}T00:00:00Z`);
const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => iso(new Date(toDay(d).getTime() + n * DAY));
const daysBetween = (a, b) => Math.round((toDay(b) - toDay(a)) / DAY);

// Same day next month; the 31st becomes the last day of a shorter month.
function addMonth(d) {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(day, last))));
}

const sorted = plans => [...plans].sort((a, b) => a.maxClients - b.maxClients);
const onSale = plans => sorted(plans.filter(p => p.active !== false));

// The smallest plan on sale that fits this many clients.
function planFor(clients, plans) {
  return onSale(plans).find(p => p.maxClients >= clients) || null;
}

function validatePlanUpdate(b, current, all) {
  if (!b || typeof b !== 'object') return { ok: false, error: 'Request body must be a JSON object' };
  const out = {};
  if (b.name !== undefined) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 40) return { ok: false, error: 'name must be 1 to 40 characters' };
    out.name = b.name.trim();
  }
  if (b.maxClients !== undefined) {
    if (!Number.isInteger(b.maxClients) || b.maxClients < 1 || b.maxClients > 1000) return { ok: false, error: 'maxClients must be a whole number from 1 to 1000' };
    if (all.some(p => p.code !== current.code && p.maxClients === b.maxClients)) return { ok: false, error: 'Another plan already has that many clients' };
    out.maxClients = b.maxClients;
  }
  if (b.monthlyPrice !== undefined) {
    const c = toCents(b.monthlyPrice);
    if (c === null || c < 100 || c > 100000000) return { ok: false, error: 'monthlyPrice must be an amount like 499.00' };
    out.monthlyCents = c;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return { ok: false, error: 'active must be true or false' };
    out.active = b.active;
  }
  return { ok: true, value: out };
}

// Where the subscription stands today.
//   trial | active | past_due (grace) | expired | none
function standing(sub, today) {
  if (!sub) return { status: 'none', maxClients: 0, canAdd: false, canBook: false };
  if (sub.status === 'trial') {
    const live = today < sub.periodEnd;
    return { status: live ? 'trial' : 'expired', maxClients: sub.maxClients, canAdd: live, canBook: live, endsOn: sub.periodEnd };
  }
  if (today < sub.periodEnd) return { status: 'active', maxClients: sub.maxClients, canAdd: true, canBook: true, endsOn: sub.periodEnd };
  const graceEnd = addDays(sub.periodEnd, GRACE_DAYS);
  if (today < graceEnd) return { status: 'past_due', maxClients: sub.maxClients, canAdd: false, canBook: true, endsOn: graceEnd };
  return { status: 'expired', maxClients: sub.maxClients, canAdd: false, canBook: false, endsOn: sub.periodEnd };
}

// May this agency add one more client?
function canAddClient(sub, clients, today) {
  const s = standing(sub, today);
  if (s.status === 'none') return { ok: false, code: 'no_plan', error: 'Choose an agency plan to add clients.' };
  if (!s.canAdd) {
    return { ok: false, code: s.status, error: s.status === 'past_due'
      ? 'Your agency plan is waiting for payment. Pay the renewal in Trips > Quotes to add clients.'
      : 'Your agency plan has ended. Choose a plan to add clients.' };
  }
  if (clients >= s.maxClients) {
    return { ok: false, code: 'limit', error: `Your plan allows ${s.maxClients} clients. Upgrade your plan to add more.` };
  }
  return { ok: true };
}

// Part of a month still to run, charged when upgrading mid-period:
// (new price - current price) x days left / days in the period.
function prorate(currentCents, newCents, today, periodStart, periodEnd) {
  const total = daysBetween(periodStart, periodEnd);
  const left = Math.max(0, daysBetween(today, periodEnd));
  if (total <= 0 || left <= 0) return 0;
  return Math.max(0, Math.round(((newCents - currentCents) * left) / total));
}

// What choosing a plan today costs, and for which dates.
//   new      no paid plan running (trial, expired, none): full month from today
//   upgrade  bigger plan while paid: the difference for the rest of the period
//   change   smaller plan while paid: starts at the next renewal, nothing to pay now
//   renewal  (made by the sweeper) next month on the plan that fits
function quoteChoice(sub, plan, clients, today) {
  if (plan.active === false) return { ok: false, error: 'That plan is not available' };
  if (clients > plan.maxClients) return { ok: false, error: `You have ${clients} clients. ${plan.name} allows ${plan.maxClients}. Remove clients first or choose a bigger plan.` };
  const s = standing(sub, today);
  const paidAndRunning = sub && sub.status !== 'trial' && (s.status === 'active' || s.status === 'past_due');
  if (!paidAndRunning) {
    return { ok: true, kind: 'new', amountCents: plan.monthlyCents, periodStart: today, periodEnd: addMonth(today) };
  }
  if (sub.planCode === plan.code) return { ok: false, error: `You are already on ${plan.name}` };
  if (plan.maxClients > sub.maxClients && s.status === 'active') {
    const amountCents = prorate(sub.priceCents, plan.monthlyCents, today, sub.periodStart, sub.periodEnd);
    return { ok: true, kind: 'upgrade', amountCents, periodStart: sub.periodStart, periodEnd: sub.periodEnd, daysLeft: daysBetween(today, sub.periodEnd) };
  }
  if (plan.maxClients > sub.maxClients) {
    return { ok: false, error: 'Pay the renewal first, then upgrade.' };
  }
  return { ok: true, kind: 'change', amountCents: 0, periodStart: sub.periodEnd, periodEnd: addMonth(sub.periodEnd) };
}

// The renewal for the next period, on the plan chosen for it (or the
// current one), moved up if the agency now has more clients than it allows.
function renewalPlan(sub, clients, plans) {
  const wanted = plans.find(p => p.code === (sub.nextPlanCode || sub.planCode) && p.active !== false);
  if (wanted && wanted.maxClients >= clients) return wanted;
  return planFor(clients, plans) || wanted || null;
}

function renewalDue(sub, today) {
  if (!sub || sub.status === 'trial' || sub.status === 'cancelled') return false;
  if (sub.pending && sub.pending.kind === 'renewal') return false;
  return today >= addDays(sub.periodEnd, -RENEW_BEFORE_DAYS) && today < addDays(sub.periodEnd, GRACE_DAYS);
}

// After the invoice is paid.
// After the invoice is paid. A new plan runs a month from the day it is paid;
// an upgrade keeps the current dates; a renewal continues from the old end.
function applyPayment(pending, plan, today) {
  const base = { status: 'active', planCode: plan.code, maxClients: plan.maxClients, priceCents: plan.monthlyCents, pending: null };
  if (pending.kind === 'upgrade') return base;
  if (pending.kind === 'renewal') return { ...base, periodStart: pending.periodStart, periodEnd: pending.periodEnd, nextPlanCode: null };
  return { ...base, periodStart: today, periodEnd: addMonth(today), nextPlanCode: null };
}

function trial(today) {
  return { status: 'trial', planCode: 'trial', maxClients: TRIAL_CLIENTS(), priceCents: 0, periodStart: today, periodEnd: addDays(today, TRIAL_DAYS()) };
}

module.exports = {
  DEFAULT_PLANS, GRACE_DAYS, RENEW_BEFORE_DAYS, INVOICE_VALID_DAYS, TRIAL_DAYS, TRIAL_CLIENTS,
  addMonth, addDays, daysBetween, planFor, onSale, validatePlanUpdate, standing, canAddClient, prorate, quoteChoice, renewalPlan, renewalDue, applyPayment, trial,
};
