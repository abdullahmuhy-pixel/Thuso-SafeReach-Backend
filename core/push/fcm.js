// core/push/fcm.js — notifications to the Android store app through Firebase
// Cloud Messaging (HTTP v1 API), without the Firebase Admin package.
//
// FIREBASE_SERVICE_ACCOUNT holds the service account JSON downloaded from
// Firebase (Project settings > Service accounts > Generate new private key).
// The server signs a short JWT with it (RS256) and swaps it for an access
// token, kept until a few minutes before it expires.
const crypto = require('crypto');

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const b64u = s => Buffer.from(s).toString('base64url');

let account = null;
let accountRaw = null;
let token = null; // { value, expiresAt }

function serviceAccount(env = process.env) {
  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  if (raw === accountRaw) return account;
  let a;
  try { a = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON'); }
  if (!a.client_email || !a.private_key || !a.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing client_email, private_key or project_id');
  accountRaw = raw; account = a; token = null;
  return a;
}

const configured = (env = process.env) => { try { return !!serviceAccount(env); } catch { return false; } };

function assertion(a, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: a.client_email, scope: SCOPE, aud: a.token_uri || 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), a.private_key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

async function accessToken({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const a = serviceAccount(env);
  if (!a) return null;
  if (token && token.expiresAt - 5 * 60 * 1000 > now) return token.value;
  const res = await fetchImpl(a.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion(a, now) }).toString(),
    signal: AbortSignal.timeout(10000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Firebase sign-in failed (${res.status}${j.error ? ': ' + j.error : ''})`);
  token = { value: j.access_token, expiresAt: now + (Number(j.expires_in) || 3600) * 1000 };
  return token.value;
}

function fcmMessage(deviceToken, m, urgency) {
  const data = { url: String(m.url || '/app/') };
  if (m.tag) data.tag = String(m.tag);
  return {
    message: {
      token: deviceToken,
      notification: { title: m.title || 'Boardright', body: m.body || '' },
      data,
      android: {
        priority: urgency === 'high' ? 'HIGH' : 'NORMAL',
        ttl: '86400s',
        notification: { channel_id: 'alerts', ...(m.tag ? { tag: String(m.tag) } : {}) },
      },
    },
  };
}

// Same answer shape as webpush.send: { ok, status, gone }.
async function send(sub, message, { env = process.env, fetchImpl = globalThis.fetch, urgency = 'normal' } = {}) {
  const a = serviceAccount(env);
  if (!a) return { ok: false, status: 0, error: 'Firebase not configured' };
  const bearer = await accessToken({ env, fetchImpl });
  const m = typeof message === 'string' ? { body: message } : message;
  const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.project_id)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fcmMessage(sub.token, m, urgency)),
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 401) token = null; // sign in again next time
  let gone = res.status === 404;
  if (res.status === 400) {
    const j = await res.json().catch(() => ({}));
    const text = JSON.stringify(j);
    gone = /UNREGISTERED|registration token/i.test(text);
  }
  return { ok: res.status >= 200 && res.status < 300, status: res.status, gone };
}

module.exports = { send, configured, accessToken, assertion, fcmMessage, serviceAccount, _reset: () => { account = null; accountRaw = null; token = null; } };
