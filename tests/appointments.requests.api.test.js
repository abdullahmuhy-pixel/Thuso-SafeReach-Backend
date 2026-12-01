// Assisted bookings over real HTTP: the public catalogue, a traveller's
// request, the agent desk moving it to booked, privacy and branch scoping.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const ask = (token, body) => app.api('POST', '/api/appointments/requests', { token, body: { serviceId: 'ng_passport', consent: true, ...body } });

describe('service catalogue', () => {
  it('is public and filters by country', async () => {
    const all = await app.api('GET', '/api/appointments/services');
    assert.equal(all.status, 200);
    assert.ok(all.body.countries.find(c => c.code === 'NG' && c.status === 'live'));
    const ng = await app.api('GET', '/api/appointments/services?country=ng');
    assert.ok(ng.body.services.length >= 7);
    assert.ok(ng.body.services.every(s => s.country === 'NG' || (s.alsoIn || []).includes('NG')));
    assert.equal((await app.api('GET', '/api/appointments/services?country=XX')).status, 400);
    const za = await app.api('GET', '/api/appointments/services?country=ZA');
    assert.ok(za.body.services.filter(x => x.country === 'ZA').length >= 7);
    assert.ok(za.body.services.every(x => x.country === 'ZA' || x.alsoIn.includes('ZA')));
    const gb = await app.api('GET', '/api/appointments/services?country=GB');
    assert.ok(gb.body.services.some(x => x.id === 'gb_driving_test'));
    assert.equal((await app.api('GET', '/api/appointments/services/ng_nin')).body.service.free, true);
    assert.equal((await app.api('GET', '/api/appointments/services/nope')).status, 404);
  });

  it('leaves the Spain alert catalogue where it was', async () => {
    assert.equal((await app.api('GET', '/api/appointments/catalog')).body.providers[0].id, 'spain_icp');
  });
});

describe('traveller requests', () => {
  it('need a signed-in user and consent', async () => {
    assert.equal((await app.api('POST', '/api/appointments/requests', { body: { serviceId: 'ng_passport', consent: true } })).status, 401);
    const m = await addUser();
    assert.equal((await ask(m.token, { consent: false })).status, 400);
  });

  it('are created, listed and cancelled by their owner only', async () => {
    const m = await addUser();
    const r = await ask(m.token, { location: 'Ikoyi', preferredFrom: inDays(3), notes: 'Renewal, old passport expired' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.status, 'new');
    assert.match(r.body.request.serviceName, /passport/i);
    assert.equal(r.body.request.history.length, 1);
    const id = r.body.request._id;

    const other = await addUser();
    assert.equal((await app.api('GET', `/api/appointments/requests/${id}`, { token: other.token })).status, 404);
    assert.equal((await app.api('POST', `/api/appointments/requests/${id}/cancel`, { token: other.token })).status, 404);

    assert.equal((await app.api('GET', '/api/appointments/requests', { token: m.token })).body.requests.length, 1);
    const c = await app.api('POST', `/api/appointments/requests/${id}/cancel`, { token: m.token });
    assert.equal(c.body.request.status, 'cancelled');
    assert.equal((await app.api('POST', `/api/appointments/requests/${id}/cancel`, { token: m.token })).status, 409);
  });

  it('are capped at five open per traveller', async () => {
    const m = await addUser();
    for (let i = 0; i < 5; i++) assert.equal((await ask(m.token)).status, 201);
    assert.equal((await ask(m.token)).status, 409);
  });

  it('work for South African services', async () => {
    const m = await addUser();
    const r = await ask(m.token, { serviceId: 'za_dirco_legalisation', location: 'Pretoria' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.country, 'ZA');
    assert.equal((await ask(m.token, { serviceId: 'za_uk_visa', location: 'Lagos' })).status, 400);
  });

  it('are refused for services you must book yourself', async () => {
    const m = await addUser();
    const r = await ask(m.token, { serviceId: 'gb_driving_test' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /book this service yourself/);
  });

  it('need the restriction acknowledgement for US visas', async () => {
    const m = await addUser();
    assert.equal((await ask(m.token, { serviceId: 'ng_us_visa' })).status, 400);
    assert.equal((await ask(m.token, { serviceId: 'ng_us_visa', acknowledgedRestrictions: true, location: 'Lagos' })).status, 201);
  });
});

describe('agent desk', () => {
  it('is for staff only', async () => {
    const m = await addUser();
    assert.equal((await app.api('GET', '/api/appointments/desk/requests', { token: m.token })).status, 403);
  });

  it('takes a request through to booked and the traveller sees it', async () => {
    const m = await addUser({ name: 'Ada Okafor' });
    const agent = await addUser({ role: 'coordinator', name: 'Thandi Agent' });
    const id = (await ask(m.token)).body.request._id;

    const list = await app.api('GET', '/api/appointments/desk/requests?status=new', { token: agent.token });
    assert.equal(list.body.requests.length, 1);
    assert.equal(list.body.requests[0].customer.fullName, 'Ada Okafor');
    assert.equal(list.body.counts.new, 1);

    const took = await app.api('PATCH', `/api/appointments/desk/requests/${id}`, { token: agent.token, body: { status: 'in_progress', note: 'Checking your NIN record' } });
    assert.equal(took.status, 200, JSON.stringify(took.body));
    assert.equal(took.body.request.agent.fullName, 'Thandi Agent');

    assert.equal((await app.api('PATCH', `/api/appointments/desk/requests/${id}`, { token: agent.token, body: { status: 'booked' } })).status, 400);
    assert.equal((await app.api('PATCH', `/api/appointments/desk/requests/${id}`, { token: agent.token, body: { status: 'new' } })).status, 409);

    const appointment = { date: inDays(10), time: '09:30', place: 'Ikoyi Passport Office', reference: 'APP-778' };
    const booked = await app.api('PATCH', `/api/appointments/desk/requests/${id}`, { token: agent.token, body: { status: 'booked', appointment } });
    assert.equal(booked.body.request.status, 'booked');

    const mine = (await app.api('GET', `/api/appointments/requests/${id}`, { token: m.token })).body.request;
    assert.deepEqual(mine.appointment, appointment);
    assert.equal(mine.canCancel, false);
    assert.deepEqual(mine.history.map(h => h.status), ['new', 'in_progress', 'booked']);
    assert.equal(mine.history[1].note, 'Checking your NIN record');
    assert.equal(mine.agent, undefined);
    // Booked appointments are cancelled by the agent on the official system.
    assert.equal((await app.api('POST', `/api/appointments/requests/${id}/cancel`, { token: m.token })).status, 409);
  });

  it('keeps other branches\' requests out of reach', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const m = await addUser(); await fakes.UserRepository.setBranch(m.user._id, north._id);
    const a = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(a.user._id, north._id);
    const b = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(b.user._id, south._id);
    const id = (await ask(m.token)).body.request._id;
    assert.equal(state.serviceRequests[0].ngoBranch, String(north._id));
    assert.equal((await app.api('GET', '/api/appointments/desk/requests', { token: b.token })).body.requests.length, 0);
    assert.equal((await app.api('PATCH', `/api/appointments/desk/requests/${id}`, { token: b.token, body: { status: 'in_progress' } })).status, 404);
    assert.equal((await app.api('GET', '/api/appointments/desk/requests', { token: a.token })).body.requests.length, 1);
  });
});
