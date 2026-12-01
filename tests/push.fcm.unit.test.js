// Firebase Cloud Messaging for the Android app, with a fake Google.
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fcm = require('../core/push/fcm');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT = { type: 'service_account', project_id: 'boardright-75e6f', client_email: 'firebase-adminsdk@boardright-75e6f.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
const ENV = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify(ACCOUNT) };

function google({ sendStatus = 200, sendBody = { name: 'projects/x/messages/1' } } = {}) {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, ...o });
    if (url.includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.test', expires_in: 3599 }) };
    return { ok: sendStatus < 300, status: sendStatus, json: async () => sendBody };
  };
  return { calls, fetchImpl };
}

beforeEach(() => fcm._reset());

describe('Firebase Cloud Messaging', () => {
  it('is off without a service account, and says why a bad one fails', () => {
    assert.equal(fcm.configured({}), false);
    assert.equal(fcm.configured({ FIREBASE_SERVICE_ACCOUNT: '{not json' }), false);
    assert.equal(fcm.configured(ENV), true);
    fcm._reset();
    assert.throws(() => fcm.serviceAccount({ FIREBASE_SERVICE_ACCOUNT: '{"project_id":"x"}' }), /missing/);
  });

  it('accept the service account pasted as JSON or as base64', () => {
    assert.equal(fcm.serviceAccount({ FIREBASE_SERVICE_ACCOUNT: Buffer.from(JSON.stringify(ACCOUNT)).toString('base64') }).project_id, 'boardright-75e6f');
  });

  it('sign the Google sign-in token with the service account key', () => {
    const jwt = fcm.assertion(ACCOUNT, Date.UTC(2026, 11, 1));
    const [h, p, s] = jwt.split('.');
    assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')));
    const c = JSON.parse(Buffer.from(p, 'base64url'));
    assert.equal(c.scope, 'https://www.googleapis.com/auth/firebase.messaging');
    assert.equal(c.iss, ACCOUNT.client_email);
    assert.equal(c.exp - c.iat, 3600);
  });

  it('send a notification to the device and reuse the access token', async () => {
    const g = google();
    const sub = { kind: 'fcm', token: 'dev-token-1234567890abcdef' };
    const r = await fcm.send(sub, { title: 'Slots open', body: 'Madrid', url: '/app/#/appointments', tag: 'appt-1' }, { env: ENV, fetchImpl: g.fetchImpl, urgency: 'high' });
    assert.equal(r.ok, true);
    await fcm.send(sub, { title: 'Again' }, { env: ENV, fetchImpl: g.fetchImpl });
    assert.equal(g.calls.filter(c => c.url.includes('oauth2')).length, 1);
    const send = g.calls.find(c => c.url.includes('messages:send'));
    assert.equal(send.url, 'https://fcm.googleapis.com/v1/projects/boardright-75e6f/messages:send');
    assert.equal(send.headers.Authorization, 'Bearer ya29.test');
    const m = JSON.parse(send.body).message;
    assert.equal(m.token, sub.token);
    assert.deepEqual(m.notification, { title: 'Slots open', body: 'Madrid' });
    assert.deepEqual(m.data, { url: '/app/#/appointments', tag: 'appt-1' });
    assert.equal(m.android.priority, 'HIGH');
    assert.equal(m.android.notification.channel_id, 'alerts');
  });

  it('report an uninstalled app as gone', async () => {
    const g = google({ sendStatus: 404, sendBody: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } });
    assert.equal((await fcm.send({ token: 'x'.repeat(30) }, { title: 't' }, { env: ENV, fetchImpl: g.fetchImpl })).gone, true);
    const bad = google({ sendStatus: 400, sendBody: { error: { message: 'The registration token is not a valid FCM registration token' } } });
    assert.equal((await fcm.send({ token: 'x'.repeat(30) }, { title: 't' }, { env: ENV, fetchImpl: bad.fetchImpl })).gone, true);
    const other = google({ sendStatus: 400, sendBody: { error: { message: 'Invalid JSON payload' } } });
    assert.equal((await fcm.send({ token: 'x'.repeat(30) }, { title: 't' }, { env: ENV, fetchImpl: other.fetchImpl })).gone, false);
  });
});
