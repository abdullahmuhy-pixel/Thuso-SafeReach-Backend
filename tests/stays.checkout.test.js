// Hotels the modern way: the price shown includes your commission, the
// traveller pays by card in LiteAPI's form, and the room is booked at once.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { setProvider } = require('../modules/stays/services/hotelSearch');
const { validateCheckout } = require('../modules/stays/services/checkout');

const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const body = (x = {}) => ({ hotelId: 'lp123', name: 'Eko Hotel', destination: 'Lagos', checkIn: inDays(20), checkOut: inDays(23), rooms: 1, adults: 2, currency: 'NGN',
  guest: { firstName: 'Ada', lastName: 'Okafor', email: 'ada@example.com', phone: '+2348031234567' }, ...x });

function supplier({ book } = {}) {
  const s = {
    calls: [], name: 'LiteAPI', sandbox: true, margin: null,
    rateFor: async q => { s.calls.push(['rate', q, s.margin]); return { hotelId: 'lp123', offerId: 'off-1', amount: 450000, currency: 'NGN', room: 'Deluxe', board: 'Breakfast' }; },
    prebook: async (offerId, o) => { s.calls.push(['prebook', offerId, o]); return { prebookId: 'pb-1', price: 451200.75, currency: 'NGN', secretKey: 'pi_123_secret_abc', transactionId: 'tr_1', refundable: true }; },
    book: book || (async b => { s.calls.push(['book', b]); return { bookingId: 'LITE-1', status: 'CONFIRMED', hotelConfirmationCode: 'EKO-7', price: 451200.75, currency: 'NGN' }; }),
  };
  return s;
}

let app;
before(async () => { app = await startApp(); });
after(async () => { setProvider(undefined); await app.close(); });
beforeEach(() => fakes.reset());

describe('checkout details', () => {
  it('need the main guest and an email for the confirmation', () => {
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(validateCheckout(body(), today).ok, true);
    assert.match(validateCheckout(body({ guest: { firstName: 'Ada', lastName: '', email: 'ada@example.com' } }), today).error, /first and last name/);
    assert.match(validateCheckout(body({ guest: { firstName: 'Ada', lastName: 'O', email: 'nope' } }), today).error, /email/);
    assert.match(validateCheckout(body({ hotelId: '../x' }), today).error, /hotelId/);
  });
});

describe('pay by card and book', () => {
  it('start: a fresh price with your commission, and the card form key', async () => {
    const s = supplier(); setProvider(s);
    const admin = await addUser({ role: 'admin' });
    assert.equal((await app.api('PUT', '/api/agency/fees/commission/hotels', { token: admin.token, body: { percent: 12 } })).body.percent, 12);
    const t = await addUser();
    const r = await app.api('POST', '/api/stays/checkout', { token: t.token, body: body() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.checkout.amountCents, r.body.checkout.currency, r.body.checkout.secretKey, r.body.checkout.publicKey], [45120075, 'NGN', 'pi_123_secret_abc', 'sandbox']);
    assert.equal(s.calls[0][2], 12, 'commission sent as the margin');
    assert.deepEqual(s.calls[1].slice(1), ['off-1', { usePaymentSdk: true }]);
    const saved = state.stayRequests[0];
    assert.equal(saved.status, 'awaiting_payment');
    assert.equal((await app.api('GET', '/api/stays/requests', { token: t.token })).body.requests.length, 0, 'unpaid ones are not listed');
  });

  it('complete: books with the payment, once', async () => {
    const s = supplier(); setProvider(s);
    const t = await addUser();
    const id = (await app.api('POST', '/api/stays/checkout', { token: t.token, body: body() })).body.checkout.id;
    const done = await app.api('POST', `/api/stays/checkout/${id}/complete`, { token: t.token, body: {} });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.request.status, 'booked');
    assert.equal(done.body.request.reference, 'LITE-1 (hotel: EKO-7)');
    const b = s.calls.find(c => c[0] === 'book')[1];
    assert.deepEqual(b.payment, { method: 'TRANSACTION_ID', transactionId: 'tr_1' });
    assert.deepEqual([b.holder.firstName, b.holder.email, b.guests.length, b.clientReference], ['Ada', 'ada@example.com', 1, `BR-${id}`]);
    const again = await app.api('POST', `/api/stays/checkout/${id}/complete`, { token: t.token, body: {} });
    assert.equal(again.body.already, true);
    assert.equal(s.calls.filter(c => c[0] === 'book').length, 1);
  });

  it('complete before paying: says so and keeps the booking open', async () => {
    setProvider(supplier({ book: async () => { const e = new Error('LiteAPI 400: payment not completed'); e.status = 400; throw e; } }));
    const t = await addUser();
    const id = (await app.api('POST', '/api/stays/checkout', { token: t.token, body: body() })).body.checkout.id;
    const r = await app.api('POST', `/api/stays/checkout/${id}/complete`, { token: t.token, body: {} });
    assert.equal(r.status, 402);
    assert.equal(state.stayRequests[0].status, 'awaiting_payment');
  });

  it('only the person who started it can complete it', async () => {
    setProvider(supplier());
    const t = await addUser(); const other = await addUser();
    const id = (await app.api('POST', '/api/stays/checkout', { token: t.token, body: body() })).body.checkout.id;
    assert.equal((await app.api('POST', `/api/stays/checkout/${id}/complete`, { token: other.token, body: {} })).status, 404);
  });

  it('no room left: a clear answer', async () => {
    const s = supplier(); s.rateFor = async () => null; setProvider(s);
    const t = await addUser();
    const r = await app.api('POST', '/api/stays/checkout', { token: t.token, body: body() });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /no room left/);
  });

  it('commission is the owner\'s to set, within limits', async () => {
    const c = await addUser({ role: 'coordinator' });
    assert.equal((await app.api('PUT', '/api/agency/fees/commission/hotels', { token: c.token, body: { percent: 10 } })).status, 403);
    const a = await addUser({ role: 'admin' });
    assert.equal((await app.api('PUT', '/api/agency/fees/commission/hotels', { token: a.token, body: { percent: 80 } })).status, 400);
    assert.equal((await app.api('PUT', '/api/agency/fees/commission/cars', { token: a.token, body: { percent: 10 } })).status, 404);
  });
});
