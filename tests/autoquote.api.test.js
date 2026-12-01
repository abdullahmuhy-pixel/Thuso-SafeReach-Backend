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

describe('paid hotels book themselves', () => {
  const { settled } = require('../modules/agency/services/afterPayment');
  const offer = { provider: 'liteapi', hotelId: 'lp123', name: 'Eko Hotel', amount: '412500.50', currency: 'NGN' };
  const supplier = ({ heldPrice = 412500.5, status = 'CONFIRMED' } = {}) => {
    const calls = [];
    return {
      calls, name: 'LiteAPI', sandbox: false,
      rateFor: async q => { calls.push(['rate', q.hotelId]); return { hotelId: 'lp123', offerId: `off-${calls.length}`, amount: 412500.5, currency: 'NGN', room: 'Deluxe', refundable: true }; },
      prebook: async offerId => { calls.push(['prebook', offerId]); return { prebookId: 'pb-1', price: heldPrice, currency: 'NGN' }; },
      book: async b => { calls.push(['book', b]); return { bookingId: 'LITE-77', status, hotelConfirmationCode: 'EKO-9', price: heldPrice, currency: 'NGN' }; },
    };
  };
  async function paidHotel(t) {
    const r = await app.api('POST', '/api/stays/requests', { token: t.token, body: { kind: 'hotel', consent: true, destination: 'Lagos', checkIn: inDays(20), checkOut: inDays(23), adults: 2, offer } });
    assert.equal(r.body.request.status, 'quoted', JSON.stringify(r.body));
    const acc = await app.api('POST', `/api/agency/my/quotes/${r.body.request.quote._id}/accept`, { token: t.token });
    const admin = await addUser({ role: 'admin' });
    const pay = await app.api('POST', `/api/agency/bookings/${acc.body.booking._id}/payments`, { token: admin.token, body: { method: 'eft', amount: (acc.body.booking.totalCents / 100).toFixed(2) } });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    await settled();
    return state.stayRequests.find(x => x._id === r.body.request._id);
  }

  it('when the price still holds', async () => {
    const s = supplier();
    setProvider(s);
    const t = await addUser({ name: 'Ada Okafor' });
    const r = await paidHotel(t);
    assert.equal(r.status, 'booked');
    assert.equal(r.reference, 'LITE-77 (hotel: EKO-9)');
    const book = s.calls.find(c => c[0] === 'book')[1];
    assert.deepEqual([book.prebookId, book.holder.firstName, book.holder.lastName, book.guests.length], ['pb-1', 'Ada', 'Okafor', 1]);
    assert.equal(book.clientReference, `BR-${r._id}`);
  });

  it('not when the price went up: the desk books by hand', async () => {
    setProvider(supplier({ heldPrice: 450000 }));
    const t = await addUser();
    const r = await paidHotel(t);
    assert.equal(r.status, 'in_progress');
    assert.match(r.history[r.history.length - 1].note, /price went up/);
  });

  it('not when the supplier does not confirm', async () => {
    setProvider(supplier({ status: 'CANCELED' }));
    const t = await addUser();
    assert.equal((await paidHotel(t)).status, 'in_progress');
  });
});
