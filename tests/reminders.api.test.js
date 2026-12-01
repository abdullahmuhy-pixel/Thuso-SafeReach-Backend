// Reminders that run by themselves: each message once, to the right people.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { setSender } = require('../core/push/notify');
const jobs = require('../modules/reminders/services/jobs');

let app;
let sent = [];
const keys = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') }; };
const device = (u, app = 'app') => app === 'desk'
  ? fakes.PushSubscriptionRepository.upsert({ userId: u.user._id, endpoint: `https://push.example/${Math.random()}`, keys: keys(), app })
  : fakes.PushSubscriptionRepository.upsert({ userId: u.user._id, endpoint: `https://push.example/${Math.random()}`, keys: keys(), app: 'app' });
const TODAY = '2026-12-07'; // a Monday
const NOW = new Date('2026-12-07T09:00:00Z');

before(async () => {
  setSender(async (s, msg) => { sent.push({ userId: s.userId, app: s.app, msg }); return { ok: true, status: 201 }; });
  app = await startApp();
});
after(async () => { setSender(null); await app.close(); });
beforeEach(() => { fakes.reset(); sent = []; });

async function linkedTraveller(extra = {}) {
  const t = await addUser();
  await device(t);
  const c = await fakes.AgencyRepository.createCustomer({ fullName: 'Ada', userId: t.user._id, ...extra });
  return { t, c };
}

describe('reminders to travellers', () => {
  it('a quote expiring tomorrow, once', async () => {
    const { t, c } = await linkedTraveller();
    await fakes.AgencyRepository.createQuote({ number: 'Q-2026-0009', customerId: c._id, status: 'sent', validUntil: '2026-12-08', currency: 'ZAR', totalCents: 100 });
    assert.equal(await jobs.quoteExpiry(TODAY), 1);
    assert.equal(await jobs.quoteExpiry(TODAY), 0);
    assert.equal(sent[0].msg.title, 'Quote Q-2026-0009 expires tomorrow');
    assert.equal(sent[0].userId, String(t.user._id));
  });

  it('a passport with under six months left, not one already expired', async () => {
    await linkedTraveller({ passportExpiry: '2027-03-01' });
    await linkedTraveller({ passportExpiry: '2026-11-01' });
    await linkedTraveller({ passportExpiry: '2028-01-01' });
    assert.equal(await jobs.passports(TODAY), 1);
    assert.match(sent[0].msg.body, /1 Mar 2027/);
  });

  it('a trip three days away, and an appointment tomorrow', async () => {
    const { t, c } = await linkedTraveller();
    await fakes.AgencyRepository.createTrip({ customerId: c._id, title: 'Madrid', startDate: '2026-12-10', status: 'booked' });
    assert.equal(await jobs.trips(TODAY), 1);
    const r = await fakes.ServiceRequestRepository.create({ userId: t.user._id, serviceId: 'ng_passport' });
    await fakes.ServiceRequestRepository.update(r._id, { status: 'booked', appointment: { date: '2026-12-08', time: '09:30', place: 'Ikoyi passport office' } });
    assert.equal(await jobs.appointmentsTomorrow(TODAY), 1);
    assert.equal(sent[1].msg.title, 'Your appointment is tomorrow');
    assert.match(sent[1].msg.body, /at 09:30, Ikoyi passport office\. Bring/);
  });
});

describe('reminders to the desk', () => {
  it('a request still waiting for a price after three hours', async () => {
    const admin = await addUser({ role: 'admin' });
    await device(admin, 'desk');
    const t = await addUser();
    const r = await fakes.ServiceRequestRepository.create({ userId: t.user._id, serviceId: 'ng_passport' });
    assert.equal(await jobs.waiting(new Date()), 0); // too new
    state.serviceRequests.find(x => x._id === r._id).createdAt = new Date(Date.now() - 4 * 3600000);
    assert.equal(await jobs.waiting(new Date()), 1);
    assert.equal(await jobs.waiting(new Date()), 0);
    assert.equal(sent[0].app, 'desk');
    assert.equal(sent[0].msg.title, 'Request waiting for you');
  });

  it('a Monday summary to admins only', async () => {
    const admin = await addUser({ role: 'admin' });
    const coord = await addUser({ role: 'coordinator' });
    await device(admin, 'desk'); await device(coord, 'desk');
    assert.equal(await jobs.weekly(new Date('2026-12-08T09:00:00Z')), 0); // Tuesday
    assert.equal(await jobs.weekly(NOW), 1);
    assert.equal(await jobs.weekly(NOW), 0);
    assert.deepEqual(sent.map(s => s.userId), [String(admin.user._id)]);
    assert.equal(sent[0].msg.title, 'Your week');
  });

  it('a new request that needs a price, straight away', async () => {
    const admin = await addUser({ role: 'admin' });
    await device(admin, 'desk');
    const t = await addUser();
    const r = await app.api('POST', '/api/appointments/requests', { token: t.token, body: { serviceId: 'ng_passport', consent: true } });
    assert.equal(r.status, 201);
    await new Promise(res => setTimeout(res, 30));
    assert.equal(sent.filter(s => s.app === 'desk')[0].msg.title, 'New request needs your price');
  });
});

describe('the hourly run', () => {
  it('keeps going when one job fails', async () => {
    const real = fakes.ReminderRepository.quotesExpiringOn;
    fakes.ReminderRepository.quotesExpiringOn = async () => { throw new Error('db down'); };
    const out = await jobs.runAll(NOW);
    fakes.ReminderRepository.quotesExpiringOn = real;
    assert.equal(out.quoteExpiry, 0);
    assert.equal(typeof out.weekly, 'number');
  });
});
