// Agency plans: a monthly fee by how many clients an agency keeps, a free
// trial, invoices paid like any quote, upgrades, renewals and the limits.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const P = require('../modules/agency/services/plans');

const PLANS = P.DEFAULT_PLANS.map(p => ({ ...p, active: true }));
const paid = (code, periodStart, periodEnd, extra = {}) => {
  const p = PLANS.find(x => x.code === code);
  return { status: 'active', planCode: code, maxClients: p.maxClients, priceCents: p.monthlyCents, periodStart, periodEnd, ...extra };
};

describe('plan rules', () => {
  it('add a calendar month, keeping month ends sensible', () => {
    assert.equal(P.addMonth('2026-12-01'), '2027-01-01');
    assert.equal(P.addMonth('2027-01-31'), '2027-02-28');
    assert.equal(P.addMonth('2028-01-31'), '2028-02-29');
  });

  it('pick the smallest plan that fits', () => {
    assert.equal(P.planFor(1, PLANS).code, 'starter');
    assert.equal(P.planFor(50, PLANS).code, 'starter');
    assert.equal(P.planFor(51, PLANS).code, 'growth');
    assert.equal(P.planFor(101, PLANS).code, 'business');
    assert.equal(P.planFor(501, PLANS), null);
  });

  it('charge the difference for the days left when upgrading', () => {
    // Starter 499.00 -> Growth 899.00 with 16 of 31 days left: 400.00 x 16 / 31 = 206.45
    assert.equal(P.prorate(49900, 89900, '2026-12-16', '2026-12-01', '2027-01-01'), 20645);
    assert.equal(P.prorate(49900, 89900, '2026-12-01', '2026-12-01', '2027-01-01'), 40000); // whole month
    assert.equal(P.prorate(49900, 89900, '2027-01-01', '2026-12-01', '2027-01-01'), 0);     // period over
  });

  it('allow clients up to the plan, with a week of grace after the month', () => {
    const sub = paid('starter', '2026-12-01', '2027-01-01');
    assert.equal(P.canAddClient(sub, 49, '2026-12-20').ok, true);
    assert.equal(P.canAddClient(sub, 50, '2026-12-20').code, 'limit');
    assert.equal(P.standing(sub, '2027-01-03').status, 'past_due');
    assert.equal(P.canAddClient(sub, 1, '2027-01-03').code, 'past_due');
    assert.equal(P.standing(sub, '2027-01-03').canBook, true);
    assert.equal(P.standing(sub, '2027-01-08').status, 'expired');
    assert.equal(P.standing(sub, '2027-01-08').canBook, false);
  });

  it('price each choice', () => {
    const sub = paid('starter', '2026-12-01', '2027-01-01');
    const up = P.quoteChoice(sub, PLANS[1], 30, '2026-12-16');
    assert.deepEqual([up.kind, up.amountCents, up.periodEnd], ['upgrade', 20645, '2027-01-01']);
    const down = P.quoteChoice(paid('growth', '2026-12-01', '2027-01-01'), PLANS[0], 30, '2026-12-16');
    assert.deepEqual([down.kind, down.amountCents, down.periodStart], ['change', 0, '2027-01-01']);
    assert.match(P.quoteChoice(paid('growth', '2026-12-01', '2027-01-01'), PLANS[0], 60, '2026-12-16').error, /You have 60 clients/);
    const fresh = P.quoteChoice(P.trial('2026-12-01'), PLANS[0], 3, '2026-12-05');
    assert.deepEqual([fresh.kind, fresh.amountCents, fresh.periodEnd], ['new', 49900, '2027-01-05']);
  });

  it('renew on the chosen plan, or a bigger one if the agency has grown', () => {
    const sub = paid('growth', '2026-12-01', '2027-01-01', { nextPlanCode: 'starter' });
    assert.equal(P.renewalPlan(sub, 40, PLANS).code, 'starter');
    assert.equal(P.renewalPlan(sub, 80, PLANS).code, 'growth');
    assert.equal(P.renewalDue(sub, '2026-12-24'), false);
    assert.equal(P.renewalDue(sub, '2026-12-25'), true);
    assert.equal(P.renewalDue({ ...sub, pending: { kind: 'renewal' } }, '2026-12-25'), false);
  });

  it('check plan edits from the desk', () => {
    assert.equal(P.validatePlanUpdate({ monthlyPrice: '599.00' }, PLANS[0], PLANS).value.monthlyCents, 59900);
    assert.equal(P.validatePlanUpdate({ maxClients: 100 }, PLANS[0], PLANS).ok, false); // Growth has 100
    assert.equal(P.validatePlanUpdate({ monthlyPrice: 'free' }, PLANS[0], PLANS).ok, false);
  });
});

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

async function agency(name = 'Kemi Travel') {
  const u = await addUser({ name: 'Kemi Adeyemi' });
  const r = await app.api('PATCH', '/api/auth/account', { token: u.token, body: { accountType: 'agency', agencyName: name } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return u;
}
const addClient = (token, n) => app.api('POST', '/api/appointments/clients', { token, body: { fullName: `Client ${n}`, consent: true } });
const sub = u => state.agencySubs.find(s => s.userId === String(u.user._id));

// The agency accepts the invoice; an admin records the bank transfer.
async function payInvoice(u, quoteId) {
  const acc = await app.api('POST', `/api/agency/my/quotes/${quoteId}/accept`, { token: u.token });
  assert.equal(acc.status, 201, JSON.stringify(acc.body));
  const admin = await addUser({ role: 'admin' });
  const booking = acc.body.booking;
  const r = await app.api('POST', `/api/agency/bookings/${booking._id}/payments`, { token: admin.token, body: { method: 'eft', amount: (booking.totalCents / 100).toFixed(2), reference: 'EFT-1' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await require('../modules/agency/services/afterPayment').settled();
}

describe('agency plans over the API', () => {
  it('start every agency on a free trial with a client limit', async () => {
    const u = await agency();
    const r = await app.api('GET', '/api/agency/plan', { token: u.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.subscription.status, 'trial');
    assert.equal(r.body.subscription.maxClients, 10);
    assert.deepEqual(r.body.plans.map(p => p.maxClients), [50, 100, 250, 500]);
    for (let i = 0; i < 10; i++) assert.equal((await addClient(u.token, i)).status, 201);
    const over = await addClient(u.token, 11);
    assert.equal(over.status, 402);
    assert.equal(over.body.upgrade, true);
    assert.match(over.body.error, /allows 10 clients/);
  });

  it('are only for agency accounts', async () => {
    const t = await addUser();
    assert.equal((await app.api('GET', '/api/agency/plan', { token: t.token })).status, 403);
  });

  it('invoice a plan as a quote, and switch it on when paid', async () => {
    const u = await agency();
    const c = await app.api('POST', '/api/agency/plan/choose', { token: u.token, body: { planCode: 'starter' } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal(c.body.kind, 'new');
    assert.equal(c.body.quote.totalCents, 49900);
    const quotes = await app.api('GET', '/api/agency/my/summary', { token: u.token });
    assert.ok(quotes.body.quotes.some(q => q._id === c.body.quote._id), 'invoice shows in Trips > Quotes');
    assert.equal(sub(u).status, 'trial');
    await payInvoice(u, c.body.quote._id);
    const s = sub(u);
    assert.deepEqual([s.status, s.planCode, s.maxClients, s.pending], ['active', 'starter', 50, null]);
    assert.equal(s.periodEnd, P.addMonth(s.periodStart));
  });

  it('upgrade for the rest of the month, and refuse a plan too small', async () => {
    const u = await agency();
    await payInvoice(u, (await app.api('POST', '/api/agency/plan/choose', { token: u.token, body: { planCode: 'starter' } })).body.quote._id);
    const before = { ...sub(u) };
    const up = await app.api('POST', '/api/agency/plan/choose', { token: u.token, body: { planCode: 'growth' } });
    assert.equal(up.status, 201);
    assert.equal(up.body.kind, 'upgrade');
    assert.equal(up.body.quote.totalCents, 40000); // paid today: the whole month's difference
    await payInvoice(u, up.body.quote._id);
    const after = sub(u);
    assert.deepEqual([after.planCode, after.maxClients, after.periodEnd], ['growth', 100, before.periodEnd]);
    assert.equal((await app.api('POST', '/api/agency/plan/choose', { token: u.token, body: { planCode: 'growth' } })).status, 409);
  });

  it('send a renewal invoice a week before the month ends', async () => {
    const u = await agency();
    await payInvoice(u, (await app.api('POST', '/api/agency/plan/choose', { token: u.token, body: { planCode: 'starter' } })).body.quote._id);
    const s = { ...sub(u) }; // a copy: the fake store changes in place
    const subs = require('../modules/agency/services/subscriptions');
    assert.equal(await subs.sweep(P.addDays(s.periodEnd, -8)), 0);
    assert.equal(await subs.sweep(P.addDays(s.periodEnd, -7)), 1);
    assert.equal(sub(u).pending.kind, 'renewal');
    assert.equal(await subs.sweep(P.addDays(s.periodEnd, -6)), 0); // once
    await payInvoice(u, sub(u).pending.quoteId);
    assert.equal(sub(u).periodStart, s.periodEnd);
    assert.equal(sub(u).periodEnd, P.addMonth(s.periodEnd));
  });

  it('stop new client bookings when the plan has ended, but keep their documents', async () => {
    const u = await agency();
    const client = (await addClient(u.token, 1)).body.client;
    sub(u).periodEnd = '2020-01-01'; // trial long over
    const day = n => P.addDays(new Date().toISOString().slice(0, 10), n);
    const r = await app.api('POST', '/api/stays/requests', { token: u.token, body: { kind: 'hotel', clientId: client._id, consent: true, destination: 'Lagos', checkIn: day(10), checkOut: day(13), adults: 1 } });
    assert.equal(r.status, 402, JSON.stringify(r.body));
    assert.equal(r.body.upgrade, true);
    assert.equal((await app.api('GET', `/api/appointments/documents?serviceId=ng_passport&clientId=${client._id}`, { token: u.token })).status, 200);
  });

  it('let admins change prices and see every agency', async () => {
    const u = await agency();
    await app.api('GET', '/api/agency/plan', { token: u.token });
    const admin = await addUser({ role: 'admin' });
    const coord = await addUser({ role: 'coordinator' });
    assert.equal((await app.api('PATCH', '/api/agency/plans/starter', { token: coord.token, body: { monthlyPrice: '599.00' } })).status, 403);
    const r = await app.api('PATCH', '/api/agency/plans/starter', { token: admin.token, body: { monthlyPrice: '599.00' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.plan.monthlyCents, 59900);
    const list = await app.api('GET', '/api/agency/plans', { token: admin.token });
    assert.equal(list.body.subscriptions[0].agency, 'Kemi Travel');
    assert.equal(list.body.subscriptions[0].status, 'trial');
  });
});
