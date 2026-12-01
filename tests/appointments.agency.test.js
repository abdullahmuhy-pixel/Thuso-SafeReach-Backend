// Agency accounts: choosing the account type, managing clients, and booking
// requests and documents for clients, kept separate per client and per agency.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { validateClient } = require('../modules/appointments/services/clients');

describe('validateClient', () => {
  it('needs a name and the agency\'s confirmation of permission', () => {
    assert.equal(validateClient({ fullName: 'Ada Okafor', consent: true }).ok, true);
    assert.equal(validateClient({ fullName: 'Ada Okafor' }).ok, false);
    assert.equal(validateClient({ consent: true }).ok, false);
    assert.equal(validateClient({ fullName: 'A', consent: true }).ok, false);
  });
  it('checks phone and email when given', () => {
    assert.equal(validateClient({ fullName: 'Ada', consent: true, phoneNumber: '+234 803 123 4567', email: 'ada@example.com' }).ok, true);
    assert.equal(validateClient({ fullName: 'Ada', consent: true, phoneNumber: 'call me' }).ok, false);
    assert.equal(validateClient({ fullName: 'Ada', consent: true, email: 'ada@' }).ok, false);
  });
  it('allows partial updates and rejects empty ones', () => {
    assert.deepEqual(validateClient({ notes: 'VIP' }, { partial: true }).client, { notes: 'VIP' });
    assert.equal(validateClient({}, { partial: true }).ok, false);
    assert.equal(validateClient({ fullName: '' }, { partial: true }).ok, false);
  });
});

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

const register = body => app.api('POST', '/api/auth/register', { body: { fullName: 'Kemi Adeyemi', phoneNumber: '+27821110000', password: 'Passw0rd!', ...body } });

async function agency(name = 'Kemi Travel') {
  const u = await addUser({ name: 'Kemi Adeyemi' });
  const r = await app.api('PATCH', '/api/auth/account', { token: u.token, body: { accountType: 'agency', agencyName: name } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return u;
}
const addClient = (token, body = {}) => app.api('POST', '/api/appointments/clients', { token, body: { fullName: 'Ada Okafor', phoneNumber: '+2348031234567', consent: true, ...body } });
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 65)]);
async function upload(token, query) {
  const res = await fetch(`${app.base}/api/appointments/documents?${new URLSearchParams(query)}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' }, body: pdf });
  return { status: res.status, body: await res.json() };
}

describe('account type', () => {
  it('is individual unless an agency is chosen at sign-up', async () => {
    const a = await register({});
    assert.equal(a.status, 201);
    assert.equal(a.body.user.accountType, 'individual');
    const b = await register({ phoneNumber: '+27821110001', accountType: 'agency', agencyName: 'Kemi Travel' });
    assert.equal(b.body.user.accountType, 'agency');
    assert.equal(b.body.user.agencyName, 'Kemi Travel');
    assert.equal((await register({ phoneNumber: '+27821110002', accountType: 'agency' })).status, 400);
    assert.equal((await register({ phoneNumber: '+27821110003', accountType: 'company' })).status, 400);
  });

  it('can be switched in Profile; staff cannot switch', async () => {
    const u = await addUser();
    const r = await app.api('PATCH', '/api/auth/account', { token: u.token, body: { accountType: 'agency', agencyName: 'Lagos Visa Desk' } });
    assert.equal(r.body.user.agencyName, 'Lagos Visa Desk');
    const back = await app.api('PATCH', '/api/auth/account', { token: u.token, body: { accountType: 'individual' } });
    assert.equal(back.body.user.agencyName, null);
    const staff = await addUser({ role: 'coordinator' });
    assert.equal((await app.api('PATCH', '/api/auth/account', { token: staff.token, body: { accountType: 'agency', agencyName: 'X Agency' } })).status, 403);
  });
});

describe('clients', () => {
  it('are for agency accounts only', async () => {
    const u = await addUser();
    assert.equal((await app.api('GET', '/api/appointments/clients', { token: u.token })).status, 403);
    assert.equal((await addClient(u.token)).status, 403);
  });

  it('are added with permission, listed, edited and removed', async () => {
    const a = await agency();
    assert.equal((await addClient(a.token, { consent: false })).status, 400);
    const c = await addClient(a.token, { reference: 'KT-104' });
    assert.equal(c.status, 201);
    assert.ok(state.agencyClients[0].consentAt);
    const list = await app.api('GET', '/api/appointments/clients', { token: a.token });
    assert.equal(list.body.clients.length, 1);
    assert.equal(list.body.clients[0].openRequests, 0);
    const ed = await app.api('PATCH', `/api/appointments/clients/${c.body.client._id}`, { token: a.token, body: { notes: 'Prefers Ikoyi office' } });
    assert.equal(ed.body.client.notes, 'Prefers Ikoyi office');
    assert.equal((await app.api('DELETE', `/api/appointments/clients/${c.body.client._id}`, { token: a.token })).status, 204);
    assert.equal(state.agencyClients.length, 0);
  });

  it('belong to one agency only', async () => {
    const a = await agency('Agency A');
    const b = await agency('Agency B');
    const id = (await addClient(a.token)).body.client._id;
    assert.equal((await app.api('GET', `/api/appointments/clients/${id}`, { token: b.token })).status, 404);
    assert.equal((await app.api('DELETE', `/api/appointments/clients/${id}`, { token: b.token })).status, 404);
    assert.equal((await app.api('GET', `/api/appointments/documents?serviceId=ng_passport&clientId=${id}`, { token: b.token })).status, 404);
    assert.equal((await app.api('POST', '/api/appointments/requests', { token: b.token, body: { serviceId: 'ng_passport', consent: true, clientId: id } })).status, 404);
  });
});

describe('booking for clients', () => {
  it('keeps each client\'s documents separate and sends requests in their name', async () => {
    const a = await agency();
    const ada = (await addClient(a.token)).body.client._id;
    const tunde = (await addClient(a.token, { fullName: 'Tunde Bello', phoneNumber: null })).body.client._id;

    assert.equal((await upload(a.token, { serviceId: 'ng_passport', name: 'NIN slip.pdf', clientId: ada })).status, 201);
    const adaDocs = await app.api('GET', `/api/appointments/documents?serviceId=ng_passport&clientId=${ada}`, { token: a.token });
    const tundeDocs = await app.api('GET', `/api/appointments/documents?serviceId=ng_passport&clientId=${tunde}`, { token: a.token });
    const ownDocs = await app.api('GET', '/api/appointments/documents?serviceId=ng_passport', { token: a.token });
    assert.equal(adaDocs.body.checklist.summary.provided, 1);
    assert.equal(tundeDocs.body.checklist.summary.provided, 0);
    assert.equal(ownDocs.body.checklist.summary.provided, 0);

    const r = await app.api('POST', '/api/appointments/requests', { token: a.token, body: { serviceId: 'ng_passport', consent: true, clientId: ada } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.clientName, 'Ada Okafor');
    const mine = await app.api('GET', '/api/appointments/requests', { token: a.token });
    assert.equal(mine.body.requests[0].clientName, 'Ada Okafor');
    const one = await app.api('GET', `/api/appointments/clients/${ada}`, { token: a.token });
    assert.equal(one.body.requests.length, 1);
    assert.equal((await app.api('GET', '/api/appointments/clients', { token: a.token })).body.clients.find(c => c._id === ada).openRequests, 1);

    // A client with open requests cannot be removed.
    assert.equal((await app.api('DELETE', `/api/appointments/clients/${ada}`, { token: a.token })).status, 409);

    // The desk sees the agency as the contact and the client as the applicant.
    const agent = await addUser({ role: 'coordinator' });
    const desk = (await app.api('GET', '/api/appointments/desk/requests', { token: agent.token })).body.requests[0];
    assert.equal(desk.agency.name, 'Kemi Travel');
    assert.equal(desk.client.fullName, 'Ada Okafor');
    const docs = await app.api('GET', `/api/appointments/desk/requests/${desk._id}/documents`, { token: agent.token });
    assert.equal(docs.body.checklist.summary.provided, 1); // the client's folder, not the agency's own
  });

  it('gives agencies a higher limit on open requests than individuals', async () => {
    const a = await agency();
    const c = (await addClient(a.token)).body.client._id;
    for (let i = 0; i < 6; i++) assert.equal((await app.api('POST', '/api/appointments/requests', { token: a.token, body: { serviceId: 'ng_nin', consent: true, clientId: c } })).status, 201);
  });

  it('refuses client bookings from individual accounts', async () => {
    const u = await addUser();
    assert.equal((await app.api('POST', '/api/appointments/requests', { token: u.token, body: { serviceId: 'ng_nin', consent: true, clientId: 'a'.repeat(24) } })).status, 400);
  });

  it('removes clients and their documents when the agency deletes its account', async () => {
    const a = await agency();
    const c = (await addClient(a.token)).body.client._id;
    await upload(a.token, { serviceId: 'ng_nin', name: 'x.pdf', clientId: c });
    assert.equal((await app.api('DELETE', '/api/auth/me', { token: a.token, body: { password: 'Passw0rd!' } })).status, 204);
    assert.equal(state.agencyClients.length, 0);
    assert.equal(state.documents.length, 0);
  });
});
