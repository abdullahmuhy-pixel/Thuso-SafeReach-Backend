// modules/agency/services/subscriptions.js — agency plans in practice:
// starting the free trial, invoicing a plan (as a normal quote the agency
// accepts and pays in the app), switching the plan on when it is paid,
// renewals, and the client limit.
const SubscriptionRepository = require('../repositories/SubscriptionRepository');
const AgencyRepository = require('../repositories/AgencyRepository');
const AgencyClientRepository = require('../../appointments/repositories/AgencyClientRepository');
const UserRepository = require('../../accounts/repositories/UserRepository');
const rules = require('./plans');
const { validateQuote } = require('./rules');
const { brand } = require('../../../core/config/brand');
const { notifyLater, quoteMessage } = require('../../../core/push/notify');

const today = () => new Date().toISOString().slice(0, 10);
const isAgency = u => u && u.role === 'member' && u.accountType === 'agency';
const currency = () => process.env.AGENCY_PLAN_CURRENCY || brand().currency;
const vatDefault = () => { const v = Number(process.env.AGENCY_VAT_RATE || 0); return Number.isFinite(v) && v >= 0 && v <= 0.25 ? v : 0; };
const money = c => `${currency()} ${(c / 100).toFixed(2)}`;
const dayLabel = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const plans = () => SubscriptionRepository.plans();

// Every agency account starts on the free trial.
async function ensure(user) {
  if (!isAgency(user)) return null;
  const existing = await SubscriptionRepository.findByUser(user._id);
  if (existing) return existing;
  return SubscriptionRepository.createIfMissing(user._id, { ...rules.trial(today()), currency: currency(), history: [{ at: new Date(), event: 'trial_started', planCode: 'trial' }] });
}

async function overview(user) {
  const [sub, all, clients] = await Promise.all([ensure(user), plans(), AgencyClientRepository.countByOwner(user._id)]);
  const t = today();
  const s = rules.standing(sub, t);
  const current = all.find(p => p.code === (sub && sub.planCode));
  return {
    currency: currency(),
    vatRate: vatDefault(),
    clients,
    subscription: sub && {
      status: s.status, planCode: sub.planCode, planName: sub.planCode === 'trial' ? 'Free trial' : (current ? current.name : sub.planCode),
      maxClients: sub.maxClients, priceCents: sub.priceCents, periodStart: sub.periodStart, periodEnd: sub.periodEnd, endsOn: s.endsOn,
      nextPlanCode: sub.nextPlanCode || null,
      pending: sub.pending ? { kind: sub.pending.kind, planCode: sub.pending.planCode, amountCents: sub.pending.amountCents, quoteId: sub.pending.quoteId } : null,
    },
    plans: rules.onSale(all).map(p => {
      const c = rules.quoteChoice(sub, p, clients, t);
      return { code: p.code, name: p.name, maxClients: p.maxClients, monthlyCents: p.monthlyCents, current: !!sub && sub.status !== 'trial' && sub.planCode === p.code,
        choice: c.ok ? { kind: c.kind, amountCents: c.amountCents, periodStart: c.periodStart, periodEnd: c.periodEnd } : { error: c.error } };
    }),
  };
}

// The agency's own customer record, where its plan invoices go.
async function billingCustomer(user) {
  let mine = await AgencyRepository.customersForUser(user._id);
  if (!mine.length && user.phoneNumber) {
    await AgencyRepository.linkUnlinkedByPhone(user.phoneNumber, user._id);
    mine = await AgencyRepository.customersForUser(user._id);
  }
  if (mine.length) return mine[0];
  return AgencyRepository.createCustomer({ fullName: user.agencyName || user.fullName, phoneNumber: user.phoneNumber || null, userId: user._id, ngoBranch: null });
}

async function cancelPending(sub) {
  if (!sub || !sub.pending || !sub.pending.quoteId) return;
  const q = await AgencyRepository.findQuote(sub.pending.quoteId);
  if (q && ['draft', 'sent'].includes(q.status)) await AgencyRepository.updateQuote(q._id, { status: 'cancelled' });
}

async function invoice(user, sub, plan, choice) {
  const what = choice.kind === 'upgrade'
    ? `Upgrade to ${plan.name} (up to ${plan.maxClients} clients) for the rest of the month, ${dayLabel(today())} to ${dayLabel(choice.periodEnd)}`
    : `${plan.name} plan (up to ${plan.maxClients} clients), one month${choice.kind === 'renewal' ? `, ${dayLabel(choice.periodStart)} to ${dayLabel(choice.periodEnd)}` : ' from the day you pay'}`;
  const v = validateQuote({ currency: currency(), lines: [{ kind: 'service_fee', description: what, quantity: 1, unitPrice: (choice.amountCents / 100).toFixed(2) }] }, { defaultVatRate: vatDefault() });
  if (!v.ok) throw new Error(v.error);
  const customer = await billingCustomer(user);
  const validUntil = rules.addDays(today(), rules.INVOICE_VALID_DAYS);
  const quote = await AgencyRepository.createQuote({
    ...v.value, number: await AgencyRepository.nextNumber('Q'), customerId: customer._id, tripId: null, ngoBranch: null,
    status: 'sent', sentAt: new Date(), validUntil,
    notes: `${brand().name} agency plan. Accept this quote and pay it to ${choice.kind === 'upgrade' ? 'upgrade straight away' : 'start the plan'}.`,
    subscription: { userId: String(user._id), kind: choice.kind, planCode: plan.code, periodStart: choice.periodStart, periodEnd: choice.periodEnd },
  });
  await cancelPending(sub);
  await SubscriptionRepository.update(user._id, {
    pending: { kind: choice.kind, planCode: plan.code, amountCents: v.value.totalCents, periodStart: choice.periodStart, periodEnd: choice.periodEnd, quoteId: quote._id },
  }, { event: `invoice_${choice.kind}`, planCode: plan.code, amountCents: v.value.totalCents, quoteId: quote._id });
  notifyLater([user._id], quoteMessage(quote));
  return quote;
}

// The agency picks a plan.
async function choose(user, planCode) {
  if (!isAgency(user)) return { status: 403, error: 'Only agency accounts have plans' };
  const [sub, all, clients] = await Promise.all([ensure(user), plans(), AgencyClientRepository.countByOwner(user._id)]);
  const plan = all.find(p => p.code === planCode);
  if (!plan) return { status: 404, error: 'Plan not found' };
  const c = rules.quoteChoice(sub, plan, clients, today());
  if (!c.ok) return { status: 409, error: c.error };
  if (c.kind === 'change') {
    await cancelPending(sub);
    await SubscriptionRepository.update(user._id, { nextPlanCode: plan.code, pending: null }, { event: 'change_at_renewal', planCode: plan.code });
    return { kind: 'change', startsOn: c.periodStart };
  }
  if (c.kind === 'upgrade' && c.amountCents === 0) {
    await SubscriptionRepository.update(user._id, rules.applyPayment({ kind: 'upgrade' }, plan, today()), { event: 'upgraded', planCode: plan.code, amountCents: 0 });
    return { kind: 'upgrade', active: true };
  }
  const quote = await invoice(user, sub, plan, c);
  return { kind: c.kind, quote: { _id: quote._id, number: quote.number, totalCents: quote.totalCents, currency: quote.currency, validUntil: quote.validUntil } };
}

// Called when a booking is fully paid: switches the plan on if the booking
// pays a plan invoice. Safe to call more than once.
async function onBookingPaid(booking) {
  if (!booking || !booking.quoteId) return null;
  const quote = await AgencyRepository.findQuote(booking.quoteId._id || booking.quoteId);
  const meta = quote && quote.subscription;
  if (!meta) return null;
  const sub = await SubscriptionRepository.findByUser(meta.userId);
  if (!sub || !sub.pending || String(sub.pending.quoteId) !== String(quote._id)) return null; // already applied or replaced
  const plan = (await plans()).find(p => p.code === meta.planCode);
  if (!plan) return null;
  const fields = rules.applyPayment(sub.pending, plan, today());
  const updated = await SubscriptionRepository.update(meta.userId, fields, { event: `paid_${sub.pending.kind}`, planCode: plan.code, amountCents: sub.pending.amountCents, quoteId: quote._id });
  notifyLater([meta.userId], { title: `${plan.name} plan is active`, body: `You can keep up to ${plan.maxClients} clients until ${dayLabel(updated.periodEnd)}.`, url: '/app/#/profile', tag: 'agency-plan' });
  return updated;
}

// Renewal invoices, a week before each period ends.
async function sweep(t = today()) {
  const subs = await SubscriptionRepository.listPaid();
  const all = await plans();
  let made = 0;
  for (const sub of subs) {
    if (!rules.renewalDue(sub, t)) continue;
    try {
      const user = await UserRepository.findById(sub.userId);
      if (!isAgency(user)) continue;
      const clients = await AgencyClientRepository.countByOwner(sub.userId);
      const plan = rules.renewalPlan(sub, clients, all);
      if (!plan) continue;
      await invoice(user, sub, plan, { kind: 'renewal', amountCents: plan.monthlyCents, periodStart: sub.periodEnd, periodEnd: rules.addMonth(sub.periodEnd) });
      made += 1;
    } catch (e) {
      console.error(`[agency plans] renewal for ${sub.userId} failed: ${e.message}`);
    }
  }
  return made;
}

// Limits, used where clients are added and where agencies book for them.
async function canAddClient(user) {
  if (!isAgency(user)) return { ok: true };
  const [sub, clients] = await Promise.all([ensure(user), AgencyClientRepository.countByOwner(user._id)]);
  return rules.canAddClient(sub, clients, today());
}
async function canBookForClients(user) {
  if (!isAgency(user)) return { ok: true };
  const s = rules.standing(await ensure(user), today());
  return s.canBook ? { ok: true } : { ok: false, code: 'expired', error: 'Your agency plan has ended. Choose a plan in Profile to keep booking for your clients.' };
}

async function adminList() {
  const [subs, all] = await Promise.all([SubscriptionRepository.list(), plans()]);
  const t = today();
  const out = [];
  for (const s of subs) {
    const st = rules.standing(s, t);
    const plan = all.find(p => p.code === s.planCode);
    out.push({ userId: s.userId && s.userId._id ? s.userId._id : s.userId, agency: s.userId && (s.userId.agencyName || s.userId.fullName), phone: s.userId && s.userId.phoneNumber,
      status: st.status, planName: s.planCode === 'trial' ? 'Free trial' : (plan ? plan.name : s.planCode), maxClients: s.maxClients,
      clients: await AgencyClientRepository.countByOwner(s.userId && s.userId._id ? s.userId._id : s.userId),
      priceCents: s.priceCents, periodEnd: s.periodEnd, pending: s.pending ? { kind: s.pending.kind, amountCents: s.pending.amountCents } : null });
  }
  return out;
}

module.exports = { ensure, overview, choose, onBookingPaid, sweep, canAddClient, canBookForClients, adminList, plans, currency };
