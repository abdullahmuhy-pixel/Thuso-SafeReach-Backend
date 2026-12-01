// Hotel and car hire over real HTTP: a traveller's request, the desk sending
// a quote, the traveller seeing and accepting it, agencies acting for
// clients, cancelling, branch scoping and account deletion.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const hotel = (token, x = {}) => app.api('POST', '/api/stays/requests', { token, body: { kind: 'hotel', consent: true, destination: 'Lagos', checkIn: inDays(10), checkOut: inDays(13), adults: 2, ...x } });
const car = (token, x = {}) => app.api('POST', '/api/stays/requests', { token, body: { kind: 'car', consent: true, pickupLocation: 'Cape Town Airport', pickupDate: inDays(10), pickupTime: '10:00', returnDate: inDays(14), returnTime: '10:00', driverAge: 34, ...x } });
const quote = (token, id, body = {}) => app.api('POST', `/api/stays/desk/requests/${id}/quote`, { token, body: { lines: [{ description: 'Eko Hotel, 3 nights, breakfast', unitPrice: '450000' }, { kind: 'service_fee', description: 'Booking fee', unitPrice: '15000' }], currency: 'NGN', ...body } });

describe('options', () => {
  it('are public', async () => {
    const r = await app.api('GET', '/api/stays/options');
    assert.equal(r.status, 200);
    assert.equal(r.body.carTypes.suv, 'SUV');
    assert.ok(r.body.hotelWants.breakfast);
  });
});

describe('traveller requests', () => {
  it('need sign-in and are private to their owner', async () => {
    assert.equal((await app.api('POST', '/api/stays/requests', { body: { kind: 'hotel' } })).status, 401);
    const m = await addUser();
    const r = await hotel(m.token);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.status, 'new');
    assert.equal(r.body.request.hotel.nights, 3);
    assert.match(r.body.request.summary, /^Hotel in Lagos/);
    const other = await addUser();
    assert.equal((await app.api('GET', `/api/stays/requests/${r.body.request._id}`, { token: other.token })).status, 404);
    assert.equal((await app.api('GET', '/api/stays/requests', { token: other.token })).body.requests.length, 0);
  });

  it('filter by kind and refuse bad input', async () => {
    const m = await addUser();
    await hotel(m.token); await car(m.token);
    assert.equal((await app.api('GET', '/api/stays/requests?kind=car', { token: m.token })).body.requests.length, 1);
    assert.equal((await car(m.token, { driverAge: 16 })).status, 400);
    assert.equal((await hotel(m.token, { checkOut: inDays(9) })).status, 400);
  });

  it('are limited to five open at a time', async () => {
    const m = await addUser();
    for (let i = 0; i < 5; i++) assert.equal((await hotel(m.token)).status, 201);
    assert.equal((await hotel(m.token)).status, 409);
  });
});

describe('desk and quotes', () => {
  it('turn a request into a quote the traveller can accept', async () => {
    const m = await addUser({ name: 'Bola Ade' });
    const req = (await hotel(m.token)).body.request;
    const agent = await addUser({ role: 'coordinator' });
    assert.equal((await app.api('GET', '/api/stays/desk/requests', { token: m.token })).status, 403);

    const list = await app.api('GET', '/api/stays/desk/requests?kind=hotel', { token: agent.token });
    assert.equal(list.body.requests.length, 1);
    assert.equal(list.body.requests[0].customer.fullName, 'Bola Ade');
    const one = await app.api('GET', `/api/stays/desk/requests/${req._id}`, { token: agent.token });
    assert.equal(one.body.suggestedLine.kind, 'accommodation');

    const q = await quote(agent.token, req._id);
    assert.equal(q.status, 201, JSON.stringify(q.body));
    assert.equal(q.body.quote.status, 'sent');
    assert.equal(q.body.quote.totalCents, 46500000); // 450 000 + 15 000 naira, in kobo
    assert.equal(q.body.request.status, 'quoted');
    assert.equal(state.quotes[0].lines[0].kind, 'accommodation'); // default kind for a hotel request

    // The quote reaches the traveller: on the request and in their agency summary.
    const mine = await app.api('GET', `/api/stays/requests/${req._id}`, { token: m.token });
    assert.equal(mine.body.request.quote.number, q.body.quote.number);
    const sum = await app.api('GET', '/api/agency/my/summary', { token: m.token });
    assert.equal(sum.body.quotes.length, 1);
    assert.equal(sum.body.quotes[0].canAnswer, true);
    const acc = await app.api('POST', `/api/agency/my/quotes/${q.body.quote._id}/accept`, { token: m.token });
    assert.equal(acc.status, 201);

    // Accepted: no replacement quote, no cancelling from the app.
    assert.equal((await quote(agent.token, req._id)).status, 409);
    assert.equal((await app.api('POST', `/api/stays/requests/${req._id}/cancel`, { token: m.token })).status, 409);

    // Booked needs the confirmation number.
    assert.equal((await app.api('PATCH', `/api/stays/desk/requests/${req._id}`, { token: agent.token, body: { status: 'booked' } })).status, 400);
    const booked = await app.api('PATCH', `/api/stays/desk/requests/${req._id}`, { token: agent.token, body: { status: 'booked', reference: 'EKO-88213' } });
    assert.equal(booked.body.request.status, 'booked');
    assert.equal(booked.body.request.reference, 'EKO-88213');
  });

  it('reuse the traveller\'s customer record and replace an unanswered quote', async () => {
    const m = await addUser();
    const agent = await addUser({ role: 'coordinator' });
    state.customers.push({ _id: 'c'.repeat(24), fullName: 'Walk-in', phoneNumber: m.phone, userId: null, ngoBranch: null });
    const req = (await car(m.token, { carType: 'suv' })).body.request;
    const first = await quote(agent.token, req._id, { lines: [{ description: 'Toyota Fortuner, 4 days', unitPrice: 3200 }], currency: 'ZAR' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(state.customers.length, 1); // linked the existing record by phone number
    assert.equal(state.customers[0].userId, String(m.user._id));
    assert.equal(state.quotes[0].lines[0].kind, 'car_rental');
    const second = await quote(agent.token, req._id, { lines: [{ description: 'Hyundai Creta, 4 days', unitPrice: 2600 }], currency: 'ZAR' });
    assert.equal(second.status, 201);
    assert.equal(state.quotes.find(q => q._id === first.body.quote._id).status, 'cancelled');
    assert.equal((await app.api('GET', '/api/agency/my/summary', { token: m.token })).body.quotes.length, 1);
  });

  it('can save a draft without sending it', async () => {
    const m = await addUser();
    const agent = await addUser({ role: 'coordinator' });
    const req = (await hotel(m.token)).body.request;
    const d = await quote(agent.token, req._id, { send: false });
    assert.equal(d.body.quote.status, 'draft');
    assert.equal(d.body.request.status, 'in_progress');
    assert.equal((await app.api('GET', `/api/stays/requests/${req._id}`, { token: m.token })).body.request.quote, null);
  });

  it('refuse bad quotes', async () => {
    const m = await addUser();
    const agent = await addUser({ role: 'coordinator' });
    const req = (await hotel(m.token)).body.request;
    assert.equal((await quote(agent.token, req._id, { lines: [] })).status, 400);
    assert.equal((await quote(agent.token, req._id, { lines: [{ description: 'Room', unitPrice: 'abc' }] })).status, 400);
    assert.equal((await quote(agent.token, req._id, { validUntil: '2020-01-01' })).status, 400);
  });

  it('cancel the open quote when the traveller cancels', async () => {
    const m = await addUser();
    const agent = await addUser({ role: 'coordinator' });
    const req = (await hotel(m.token)).body.request;
    const q = await quote(agent.token, req._id);
    const c = await app.api('POST', `/api/stays/requests/${req._id}/cancel`, { token: m.token });
    assert.equal(c.body.request.status, 'cancelled');
    assert.equal(state.quotes.find(x => x._id === q.body.quote._id).status, 'cancelled');
    assert.equal((await app.api('PATCH', `/api/stays/desk/requests/${req._id}`, { token: agent.token, body: { status: 'in_progress' } })).status, 409);
  });

  it('keep each branch to its own requests', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const m = await addUser(); await fakes.UserRepository.setBranch(m.user._id, north._id);
    const req = (await hotel(m.token)).body.request;
    assert.equal(String(state.stayRequests[0].ngoBranch), String(north._id));
    const b = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(b.user._id, south._id);
    assert.equal((await app.api('GET', `/api/stays/desk/requests/${req._id}`, { token: b.token })).status, 404);
    assert.equal((await quote(b.token, req._id)).status, 404);
  });
});

describe('agencies and account deletion', () => {
  async function agency() {
    const u = await addUser({ name: 'Kemi Adeyemi' });
    await app.api('PATCH', '/api/auth/account', { token: u.token, body: { accountType: 'agency', agencyName: 'Kemi Travel' } });
    return u;
  }

  it('let an agency ask for a client and keep the client until it is done', async () => {
    const a = await agency();
    const client = (await app.api('POST', '/api/appointments/clients', { token: a.token, body: { fullName: 'Ada Okafor', consent: true } })).body.client;
    const r = await hotel(a.token, { clientId: client._id });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.clientName, 'Ada Okafor');
    const agent = await addUser({ role: 'coordinator' });
    const desk = await app.api('GET', `/api/stays/desk/requests/${r.body.request._id}`, { token: agent.token });
    assert.equal(desk.body.request.agency.name, 'Kemi Travel');
    assert.equal(desk.body.request.client.fullName, 'Ada Okafor');
    const list = await app.api('GET', '/api/appointments/clients', { token: a.token });
    assert.equal(list.body.clients[0].openRequests, 1);
    const detail = await app.api('GET', `/api/appointments/clients/${client._id}`, { token: a.token });
    assert.equal(detail.body.stays.length, 1);
    assert.equal((await app.api('DELETE', `/api/appointments/clients/${client._id}`, { token: a.token })).status, 409);
    await app.api('POST', `/api/stays/requests/${r.body.request._id}/cancel`, { token: a.token });
    assert.equal((await app.api('DELETE', `/api/appointments/clients/${client._id}`, { token: a.token })).status, 204);
    assert.equal(state.stayRequests.length, 0);
  });

  it('do not let individuals act for others', async () => {
    const m = await addUser();
    assert.equal((await hotel(m.token, { clientId: 'a'.repeat(24) })).status, 400);
  });

  it('delete hotel and car requests with the account', async () => {
    const m = await addUser();
    await hotel(m.token); await car(m.token);
    const r = await app.api('DELETE', '/api/auth/me', { token: m.token, body: { password: m.password } });
    assert.equal(r.status, 204);
    assert.equal(state.stayRequests.length, 0);
  });
});

describe('live hotel prices', () => {
  const hotelSearch = require('../modules/stays/services/hotelSearch');
  const search = (qs, token) => app.api('GET', '/api/stays/hotels/search?' + new URLSearchParams(qs), { token });
  const qs = { destination: 'Lagos', checkIn: inDays(10), checkOut: inDays(12), adults: '2', currency: 'NGN' };

  it('say clearly when no supplier is connected', async () => {
    hotelSearch.setProvider(null);
    const r = await search(qs);
    assert.equal(r.status, 503);
    assert.match(r.body.error, /not connected/);
    assert.equal((await app.api('GET', '/api/stays/options')).body.liveHotelPrices, false);
  });

  it('return supplier prices, cache them, and keep the picked hotel on the request', async () => {
    let calls = 0;
    hotelSearch.setProvider({ name: 'LiteAPI', sandbox: true, async search(q) {
      calls++;
      assert.equal(q.currency, 'NGN'); assert.equal(q.adults, 2); assert.equal(q.nationality, 'ZA');
      return { place: { placeId: 'P1', name: 'Lagos' }, hotels: [{ id: 'lp1', name: 'Eko Hotel', price: { amount: 450000, currency: 'NGN' }, perNight: 225000, stars: 5 }] };
    } });
    try {
      const r = await search(qs);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.hotels[0].name, 'Eko Hotel');
      assert.equal(r.body.sandbox, true);
      assert.equal((await search(qs)).body.cached, true);
      assert.equal(calls, 1);
      assert.equal((await search({ ...qs, checkOut: inDays(9) })).status, 400);
      assert.equal((await app.api('GET', '/api/stays/options')).body.liveHotelPrices, true);

      const m = await addUser();
      const req = await hotel(m.token, { checkOut: inDays(12), offer: { provider: 'liteapi', hotelId: 'lp1', name: 'Eko Hotel', amount: 450000, currency: 'NGN', board: 'Breakfast included', refundable: true } });
      assert.equal(req.status, 201, JSON.stringify(req.body));
      assert.equal(req.body.request.offer.amountCents, 45000000);
      const agent = await addUser({ role: 'coordinator' });
      const d = await app.api('GET', `/api/stays/desk/requests/${req.body.request._id}`, { token: agent.token });
      assert.equal(d.body.suggestedLine.unitPrice, '450000.00');
      assert.equal(d.body.currency, 'NGN');
      assert.match(d.body.suggestedLine.description, /^Eko Hotel \(Breakfast included\)/);
    } finally { hotelSearch.setProvider(null); }
  });

  it('turn supplier failures into a plain message', async () => {
    hotelSearch.setProvider({ name: 'LiteAPI', async search() { throw new Error('LiteAPI 500'); } });
    try {
      const r = await search({ ...qs, destination: 'Abuja' });
      assert.equal(r.status, 502);
      assert.match(r.body.error, /not available right now/);
    } finally { hotelSearch.setProvider(null); }
  });
});
