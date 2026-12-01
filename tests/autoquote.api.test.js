// Quotes made automatically when a request arrives: booking help at the fee
// an admin set, and live-priced hotels at the price the supplier gives now.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { setProvider } = require('../modules/stays/services/hotelSearch');

let app;
before(async () => { app = await startApp(); });
after(async () => { setProvider(undefined); await app.close(); });
beforeEach(() => fakes.reset());

const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const setFee = (token, id, body) => app.api('PUT', `/api/agency/fees/service/${id}`, { token, body });

describe('booking-help fees', () => {
  it('are set by admins only', async () => {
    const c = await addUser({ role: 'coordinator' });
    assert.equal((await setFee(c.token, 'ng_passport', { amount: '15000.00', currency: 'NGN' })).status, 403);
    const a = await addUser({ role: 'admin' });
    assert.equal((await setFee(a.token, 'ng_passport', { amount: 'lots' })).status, 400);
    assert.equal((await setFee(a.token, 'no_such_service', { amount: '10.00' })).status, 404);
    const r = await setFee(a.token, 'ng_passport', { amount: '15000.00', currency: 'NGN' });
    assert.equal(r.status, 200);
    const list = await app.api('GET', '/api/agency/fees', { token: a.token });
    assert.deepEqual(list.body.services.find(s => s.id === 'ng_passport').fee, { cents: 1500000, currency: 'NGN', active: true });
  });

  it('send the quote the moment a traveller asks', async () => {
    const a = await addUser({ role: 'admin' });
    await setFee(a.token, 'ng_passport', { amount: '15000.00', currency: 'NGN' });
    const t = await addUser();
    const r = await app.api('POST', '/api/appointments/requests', { token: t.token, body: { serviceId: 'ng_passport', consent: true } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.quote.totalCents, 1500000);
    assert.equal(r.body.request.quoteId, r.body.quote._id);
    const mine = await app.api('GET', '/api/agency/my/summary', { token: t.token });
    const q = mine.body.quotes.find(x => x._id === r.body.quote._id);
    assert.equal(q.status, 'sent');
    assert.equal(q.canAnswer, true);
    assert.equal(q.lines[0].kind, 'appointment_service');
  });

  it('leave the request for the desk when no fee is set', async () => {
    const t = await addUser();
    const r = await app.api('POST', '/api/appointments/requests', { token: t.token, body: { serviceId: 'ng_passport', consent: true } });
    assert.equal(r.status, 201);
    assert.equal(r.body.quote, null);
    assert.equal(state.quotes.length, 0);
  });
});

describe('live-priced hotels', () => {
  const offer = { provider: 'liteapi', hotelId: 'lp123', name: 'Eko Hotel', amount: '1.00', currency: 'NGN', room: 'Deluxe', board: 'Breakfast' };
  const ask = token => app.api('POST', '/api/stays/requests', { token, body: { kind: 'hotel', consent: true, destination: 'Lagos', checkIn: inDays(20), checkOut: inDays(23), adults: 2, offer } });

  it('are quoted at the supplier price checked now, not the price the app sent', async () => {
    let asked;
    setProvider({ name: 'liteapi', rateFor: async q => { asked = q; return { hotelId: 'lp123', amount: 412500.5, currency: 'NGN', room: 'Deluxe Room', board: 'Breakfast included', refundable: true }; } });
    const t = await addUser();
    const r = await ask(t.token);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.status, 'quoted');
    assert.equal(r.body.request.quote.totalCents, 41250050);
    assert.deepEqual([asked.hotelId, asked.adults, asked.currency], ['lp123', 2, 'NGN']);
  });

  it('wait for the desk when the supplier has no room any more', async () => {
    setProvider({ name: 'liteapi', rateFor: async () => null });
    const t = await addUser();
    const r = await ask(t.token);
    assert.equal(r.status, 201);
    assert.equal(r.body.request.status, 'new');
    assert.equal(state.quotes.length, 0);
  });

  it('survive a supplier error', async () => {
    setProvider({ name: 'liteapi', rateFor: async () => { throw new Error('timeout'); } });
    const t = await addUser();
    const r = await ask(t.token);
    assert.equal(r.status, 201);
    assert.equal(r.body.request.status, 'new');
  });
});
