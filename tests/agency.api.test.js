// Agency module over HTTP: customer -> trip -> quote -> accepted booking ->
// paid (manual and Paystack), the traveller's side, branch scoping, the
// Paystack webhook (signature + idempotency) and reports.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const paystack = require('../modules/agency/services/paystack');

let app;
before(async () => { app = await startApp(); });
after(async () => { paystack.setFetch(null); delete process.env.PAYSTACK_SECRET_KEY; await app.close(); });
beforeEach(() => { fakes.reset(); paystack.setFetch(null); delete process.env.PAYSTACK_SECRET_KEY; delete process.env.AGENCY_VAT_RATE; });

const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// A fake Paystack that records calls and reports whatever we tell it.
function fakePaystack({ paid = true, amountOverride } = {}) {
  const calls = [];
  const pending = {};
  paystack.setFetch(async (url, opts) => {
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/transaction/initialize')) {
      const b = JSON.parse(opts.body);
      pending[b.reference] = b;
      return { ok: true, json: async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', reference: b.reference } }) };
    }
    const ref = decodeURIComponent(url.split('/').pop());
    const b = pending[ref];
    return { ok: true, json: async () => ({ status: true, data: { status: paid ? 'success' : 'abandoned', reference: ref, amount: amountOverride ?? b.amount, currency: b.currency, paid_at: new Date().toISOString() } }) };
  });
  return calls;
}

async function setup() {
  const agent = await addUser({ role: 'coordinator', name: 'Thandi Agent' });
  const traveller = await addUser({ name: 'Ada Okafor', phone: '+2348031234567' });
  const c = await app.api('POST', '/api/agency/customers', { token: agent.token, body: { fullName: 'Ada Okafor', phoneNumber: '+234 803 123 4567', email: 'ada@example.com' } });
  return { agent, traveller, customer: c.body.customer, suggested: c.body.suggestedAccount };
}

describe('agency: staff side', () => {
  it('is for agents and admins only', async () => {
    const m = await addUser();
    assert.equal((await app.api('GET', '/api/agency/customers', { token: m.token })).status, 403);
    assert.equal((await app.api('GET', '/api/agency/customers')).status, 401);
  });

  it('suggests, but never auto-links, a traveller account with the same phone', async () => {
    const { agent, traveller, customer, suggested } = await setup();
    assert.equal(customer.userId, null);
    assert.equal(String(suggested.userId), String(traveller.user._id));
    const r = await app.api('PATCH', `/api/agency/customers/${customer._id}`, { token: agent.token, body: { linkAccount: true } });
    assert.equal(String(r.body.customer.userId), String(traveller.user._id));
  });

  it('builds a trip with items and a numbered quote with VAT', async () => {
    process.env.AGENCY_VAT_RATE = '0.15';
    const { agent, customer } = await setup();
    const t = await app.api('POST', '/api/agency/trips', { token: agent.token, body: { customerId: customer._id, title: 'Madrid residency', destination: 'Madrid', countryCode: 'ES', startDate: inDays(30), endDate: inDays(44) } });
    assert.equal(t.status, 201);
    const item = await app.api('POST', `/api/agency/trips/${t.body.trip._id}/items`, { token: agent.token, body: { kind: 'appointment', title: 'Fingerprints (TIE), CNP Aluche', date: inDays(35), time: '09:40' } });
    assert.equal(item.body.trip.items.length, 1);

    const q = await app.api('POST', '/api/agency/quotes', { token: agent.token, body: { customerId: customer._id, tripId: t.body.trip._id, lines: [
      { kind: 'flight', description: 'JNB to MAD return, economy', unitPrice: '12450.00' },
      { kind: 'appointment_service', description: 'Appointment monitoring and booking help', unitPrice: 950 },
    ] } });
    assert.equal(q.status, 201, JSON.stringify(q.body));
    assert.match(q.body.quote.number, /^Q-\d{4}-0001$/);
    assert.equal(q.body.quote.subtotalCents, 1340000);
    assert.equal(q.body.quote.vatCents, 201000);
    assert.equal(q.body.quote.totalCents, 1541000);

    const q2 = await app.api('POST', '/api/agency/quotes', { token: agent.token, body: { customerId: customer._id, lines: [{ kind: 'other', description: 'x', unitPrice: 1 }] } });
    assert.match(q2.body.quote.number, /-0002$/);
  });

  it('only edits drafts, and sending sets a 7-day validity', async () => {
    const { agent, customer } = await setup();
    const q = (await app.api('POST', '/api/agency/quotes', { token: agent.token, body: { customerId: customer._id, lines: [{ kind: 'flight', description: 'JNB-CPT', unitPrice: 1999 }] } })).body.quote;
    const edit = await app.api('PATCH', `/api/agency/quotes/${q._id}`, { token: agent.token, body: { lines: [{ kind: 'flight', description: 'JNB-CPT', unitPrice: 1899 }] } });
    assert.equal(edit.body.quote.totalCents, 189900);
    const sent = await app.api('POST', `/api/agency/quotes/${q._id}/send`, { token: agent.token });
    assert.equal(sent.body.quote.status, 'sent');
    assert.equal(sent.body.quote.validUntil, inDays(7));
    assert.equal(sent.body.visibleInApp, false); // not linked yet
    assert.equal((await app.api('PATCH', `/api/agency/quotes/${q._id}`, { token: agent.token, body: { lines: [] } })).status, 409);
  });

  it('keeps other branches\' customers out of reach', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const a = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(a.user._id, north._id);
    const b = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(b.user._id, south._id);
    const c = (await app.api('POST', '/api/agency/customers', { token: a.token, body: { fullName: 'North Customer', email: 'n@example.com' } })).body.customer;
    assert.equal((await app.api('GET', `/api/agency/customers/${c._id}`, { token: b.token })).status, 404);
    assert.equal((await app.api('GET', '/api/agency/customers', { token: b.token })).body.customers.length, 0);
    assert.equal((await app.api('GET', '/api/agency/customers', { token: a.token })).body.customers.length, 1);
  });
});

describe('agency: from quote to paid booking', () => {
  async function sentQuote() {
    const s = await setup();
    await app.api('PATCH', `/api/agency/customers/${s.customer._id}`, { token: s.agent.token, body: { linkAccount: true } });
    const q = (await app.api('POST', '/api/agency/quotes', { token: s.agent.token, body: { customerId: s.customer._id, lines: [{ kind: 'flight', description: 'LOS to LHR return', unitPrice: '10000.00' }] } })).body.quote;
    await app.api('POST', `/api/agency/quotes/${q._id}/send`, { token: s.agent.token });
    return { ...s, quote: q };
  }

  it('the traveller sees only sent quotes and can accept one, which creates a booking', async () => {
    const { traveller, agent, customer, quote } = await sentQuote();
    await app.api('POST', '/api/agency/quotes', { token: agent.token, body: { customerId: customer._id, lines: [{ kind: 'other', description: 'draft only', unitPrice: 5 }] } });
    const sum = await app.api('GET', '/api/agency/my/summary', { token: traveller.token });
    assert.equal(sum.body.linked, true);
    assert.equal(sum.body.quotes.length, 1);
    assert.equal(sum.body.quotes[0].canAnswer, true);
    assert.equal(sum.body.quotes[0].createdBy, undefined);

    const acc = await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token });
    assert.equal(acc.status, 201);
    assert.match(acc.body.booking.number, /^B-\d{4}-0001$/);
    assert.equal(acc.body.booking.balanceCents, 1000000);
    assert.equal((await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).status, 409);
  });

  it('other travellers cannot see or accept the quote', async () => {
    const { quote } = await sentQuote();
    const stranger = await addUser();
    assert.equal((await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: stranger.token })).status, 404);
    assert.equal((await app.api('GET', '/api/agency/my/summary', { token: stranger.token })).body.linked, false);
  });

  it('expired quotes cannot be accepted', async () => {
    const { traveller, quote } = await sentQuote();
    state.quotes[0].validUntil = inDays(-1);
    const r = await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /expired/);
  });

  it('agents record EFT and cash payments up to the balance', async () => {
    const { traveller, agent, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    let r = await app.api('POST', `/api/agency/bookings/${booking._id}/payments`, { token: agent.token, body: { method: 'eft', amount: '4000', reference: 'FNB ref 88' } });
    assert.equal(r.body.booking.status, 'partially_paid');
    assert.equal(r.body.booking.balanceCents, 600000);
    assert.equal((await app.api('POST', `/api/agency/bookings/${booking._id}/payments`, { token: agent.token, body: { method: 'cash', amount: '6000.01' } })).status, 400);
    r = await app.api('POST', `/api/agency/bookings/${booking._id}/payments`, { token: agent.token, body: { method: 'cash', amount: '6000' } });
    assert.equal(r.body.booking.status, 'paid');
    assert.equal((await app.api('POST', `/api/agency/bookings/${booking._id}/cancel`, { token: agent.token })).status, 409);
  });

  it('online payment: says so plainly when Paystack is not set up', async () => {
    const { traveller, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    const r = await app.api('POST', `/api/agency/my/bookings/${booking._id}/pay`, { token: traveller.token, body: {} });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /bank transfer/);
  });

  it('online payment: Paystack checkout, then verified and recorded once', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
    const calls = fakePaystack();
    const { traveller, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    const pay = await app.api('POST', `/api/agency/my/bookings/${booking._id}/pay`, { token: traveller.token, body: { amount: '2500.00' } });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    assert.equal(pay.body.authorizationUrl, 'https://checkout.paystack.com/abc');
    assert.deepEqual({ amount: calls[0].body.amount, currency: calls[0].body.currency, email: calls[0].body.email }, { amount: 250000, currency: 'ZAR', email: 'ada@example.com' });

    const v1 = await app.api('POST', '/api/agency/my/payments/verify', { token: traveller.token, body: { reference: pay.body.reference } });
    assert.deepEqual([v1.body.paid, v1.body.status, v1.body.balanceCents], [true, 'partially_paid', 750000]);
    const v2 = await app.api('POST', '/api/agency/my/payments/verify', { token: traveller.token, body: { reference: pay.body.reference } });
    assert.equal(v2.body.balanceCents, 750000); // not counted twice
    assert.equal(state.bookings[0].payments.filter(p => p.status === 'success').length, 1);
  });

  it('online payment: a wrong amount from Paystack is never recorded as paid', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
    fakePaystack({ amountOverride: 100 });
    const { traveller, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    const pay = await app.api('POST', `/api/agency/my/bookings/${booking._id}/pay`, { token: traveller.token, body: {} });
    const v = await app.api('POST', '/api/agency/my/payments/verify', { token: traveller.token, body: { reference: pay.body.reference } });
    assert.equal(v.status, 409);
    assert.equal(state.bookings[0].payments[0].status, 'pending');
  });

  it('webhook: rejects bad signatures, settles good ones once', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
    fakePaystack();
    const { traveller, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    const pay = await app.api('POST', `/api/agency/my/bookings/${booking._id}/pay`, { token: traveller.token, body: {} });
    const raw = JSON.stringify({ event: 'charge.success', data: { reference: pay.body.reference } });
    const post = sig => fetch(app.base + '/api/agency/payments/paystack/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig }, body: raw });
    assert.equal((await post('0'.repeat(128))).status, 401);
    const good = crypto.createHmac('sha512', 'sk_test_x').update(raw).digest('hex');
    assert.equal((await post(good)).status, 200);
    assert.equal((await post(good)).status, 200); // Paystack retry
    await new Promise(r => setTimeout(r, 150));
    assert.equal(state.bookings[0].status, 'paid');
    assert.equal(state.bookings[0].payments.filter(p => p.status === 'success').length, 1);
  });

  it('reports totals per currency', async () => {
    const { traveller, agent, quote } = await sentQuote();
    const booking = (await app.api('POST', `/api/agency/my/quotes/${quote._id}/accept`, { token: traveller.token })).body.booking;
    await app.api('POST', `/api/agency/bookings/${booking._id}/payments`, { token: agent.token, body: { method: 'eft', amount: '4000' } });
    const r = await app.api('GET', '/api/agency/reports', { token: agent.token });
    assert.deepEqual(r.body.quotes, { created: 1, sent: 1, accepted: 1, acceptanceRate: 100 });
    assert.deepEqual(r.body.byCurrency.ZAR, { bookedCents: 1000000, paidCents: 400000, outstandingCents: 600000, byKind: { flight: 1000000 } });
  });
});
