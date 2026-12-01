// Notifications on phones and browsers: subscribing, a test message, and
// the alerts that send one (appointment slots, quotes, SOS to staff).
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { setSender, notifyUsers } = require('../core/push/notify');

const WORKER_TOKEN = 'test-worker-token-0123456789abcdef0123';
let app;
let sent = [];
let reply = { ok: true, status: 201 };

const keys = () => {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
};
const sub = (n = 1) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}-${Math.random()}`, keys: keys() });
const settle = () => new Promise(r => setTimeout(r, 20));

before(async () => {
  process.env.APPOINTMENTS_WORKER_TOKEN = WORKER_TOKEN;
  setSender(async (s, msg, opts) => { sent.push({ endpoint: s.endpoint, userId: s.userId, app: s.app, msg, opts }); return reply; });
  app = await startApp();
});
after(async () => { setSender(null); await app.close(); });
beforeEach(() => { sent = []; reply = { ok: true, status: 201 }; fakes.reset(); });

describe('push subscriptions', () => {
  it('give the public key without signing in', async () => {
    const r = await app.api('GET', '/api/push/key');
    assert.equal(r.status, 200);
    assert.equal(Buffer.from(r.body.publicKey, 'base64url').length, 65);
  });

  it('need a signed-in account and a valid subscription', async () => {
    assert.equal((await app.api('POST', '/api/push/subscribe', { body: { subscription: sub() } })).status, 401);
    const m = await addUser();
    const bad = { endpoint: 'http://insecure.example/x', keys: keys() };
    assert.equal((await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: bad } })).status, 400);
  });

  it('save a device, send a test, then forget it', async () => {
    const m = await addUser();
    const s = sub();
    const r = await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: s, device: 'Android phone' } });
    assert.equal(r.status, 201);
    assert.equal((await app.api('GET', '/api/push/status', { token: m.token })).body.devices, 1);
    const t = await app.api('POST', '/api/push/test', { token: m.token, body: {} });
    assert.equal(t.status, 200);
    assert.equal(sent[0].msg.title, 'Notifications are on');
    await app.api('DELETE', '/api/push/subscribe', { token: m.token, body: { endpoint: s.endpoint } });
    assert.equal((await app.api('GET', '/api/push/status', { token: m.token })).body.devices, 0);
  });

  it('take the Android app token once Firebase is set up', async () => {
    const m = await addUser();
    const body = { fcmToken: 'cXy7:APA91b' + 'A'.repeat(60), platform: 'android' };
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    assert.equal((await app.api('POST', '/api/push/subscribe', { token: m.token, body })).status, 503);
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'p', client_email: 'a@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    try {
      assert.equal((await app.api('POST', '/api/push/subscribe', { token: m.token, body: { fcmToken: 'bad token!' } })).status, 400);
      const r = await app.api('POST', '/api/push/subscribe', { token: m.token, body });
      assert.equal(r.status, 201);
      assert.equal((await app.api('GET', '/api/push/key')).body.appPush, true);
      await notifyUsers([m.user._id], { title: 'Hello' });
      assert.equal(sent.length, 1);
      const saved = state.pushSubs.find(x => x.userId === String(m.user._id));
      assert.deepEqual({ kind: saved.kind, platform: saved.platform, token: saved.token }, { kind: 'fcm', platform: 'android', token: body.fcmToken });
    } finally { delete process.env.FIREBASE_SERVICE_ACCOUNT; }
  });

  it('only let staff subscribe the desk', async () => {
    const m = await addUser();
    const r = await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: sub(), app: 'desk' } });
    assert.equal(r.body.app, 'app');
    const c = await addUser({ role: 'coordinator' });
    assert.equal((await app.api('POST', '/api/push/subscribe', { token: c.token, body: { subscription: sub(), app: 'desk' } })).body.app, 'desk');
  });

  it('drop a device the browser has unsubscribed', async () => {
    const m = await addUser();
    await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: sub() } });
    reply = { ok: false, status: 410, gone: true };
    assert.equal(await notifyUsers([m.user._id], { title: 'x' }), 0);
    assert.equal(state.pushSubs.filter(s => s.userId === String(m.user._id)).length, 0);
  });

  it('are deleted with the account', async () => {
    const m = await addUser();
    await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: sub() } });
    const r = await app.api('DELETE', '/api/auth/me', { token: m.token, body: { password: m.password } });
    assert.equal(r.status, 204, JSON.stringify(r.body));
    assert.equal(state.pushSubs.filter(s => s.userId === String(m.user._id)).length, 0);
  });
});

describe('what sends a notification', () => {
  it('appointment slots opening', async () => {
    const m = await addUser();
    await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: sub() } });
    const w = await app.api('POST', '/api/appointments/watches', { token: m.token, body: {
      provider: 'spain_icp', province: 28, procedure: 'huellas', consent: true, identity: { docType: 'nie', docNumber: 'Y7654321Z', fullName: 'Lerato Dlamini' } } });
    assert.equal(w.status, 201, JSON.stringify(w.body));
    const r = await app.api('POST', '/api/appointments/worker/results', { token: WORKER_TOKEN,
      body: { watchIds: [w.body.watch._id], status: 'available', slots: [{ office: 'CNP Aluche' }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].msg.title, 'Appointment slots are open');
    assert.equal(sent[0].opts.urgency, 'high');
    assert.equal(sent[0].msg.url, '/app/#/appointments');
  });

  it('SOS reaches staff devices, not travellers', async () => {
    const c = await addUser({ role: 'coordinator' });
    const m = await addUser();
    await app.api('POST', '/api/push/subscribe', { token: c.token, body: { subscription: sub(), app: 'desk' } });
    await app.api('POST', '/api/push/subscribe', { token: m.token, body: { subscription: sub() } });
    const PushNotifier = require('../core/notifications/PushNotifier');
    const out = await new PushNotifier().send({ _id: 'a1', triggerSource: 'shake', ngoBranch: null });
    assert.equal(out.deliveryStatus, 'sent');
    assert.deepEqual(sent.map(s => s.app), ['desk']);
    assert.equal(sent[0].msg.title, 'SOS alert (shake)');
    assert.equal(sent[0].msg.url, '/app/desk.html');
  });
});
