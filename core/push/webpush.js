// core/push/webpush.js — Web Push without a third-party package.
//
// Message encryption: RFC 8291 (Message Encryption for Web Push) with the
// aes128gcm content coding of RFC 8188. Sender identification: VAPID
// (RFC 8292), an ES256 JSON Web Token signed with the server's P-256 key.
//
// Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url, raw P-256) when set.
// Otherwise the key pair is derived from DATA_ENCRYPTION_KEY (or JWT_SECRET)
// with HKDF, so it stays the same across restarts without a new secret.
const crypto = require('crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

const RECORD_SIZE = 4096;
const MAX_PAYLOAD = 3000; // stays well inside the 4096-byte record

let cached = null;

function keyPairFromPrivate(d) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey(); // 65 bytes, uncompressed
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: 'jwk' });
  return { publicKey: pub, privateKey: key, publicKeyB64: b64u(pub) };
}

function vapidKeys(env = process.env) {
  if (cached && cached.env === env) return cached.keys;
  let keys;
  if (env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY) {
    keys = keyPairFromPrivate(fromB64u(env.VAPID_PRIVATE_KEY));
    if (keys.publicKeyB64 !== env.VAPID_PUBLIC_KEY) throw new Error('VAPID_PUBLIC_KEY does not match VAPID_PRIVATE_KEY');
  } else {
    const secret = env.DATA_ENCRYPTION_KEY || env.JWT_SECRET;
    if (!secret) return null;
    for (let i = 0; i < 10 && !keys; i++) {
      const d = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.from('boardright'), Buffer.from(`web-push vapid ${i}`), 32));
      try { keys = keyPairFromPrivate(d); } catch { /* outside the curve order: next */ }
    }
  }
  cached = { env, keys };
  return keys;
}

function vapidHeader(endpoint, keys, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKeyB64}`;
}

// Encrypt one payload for one subscription. Returns the request body.
function encrypt(payload, { p256dh, auth }, { salt = crypto.randomBytes(16), ephemeral } = {}) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('subscription keys are not valid');
  const ecdh = ephemeral || crypto.createECDH('prime256v1');
  if (!ephemeral) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);

  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]); // 0x02: last record, no padding
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, sealed]);
}

function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && fromB64u(s.keys && s.keys.p256dh).length === 65 && fromB64u(s.keys && s.keys.auth).length === 16;
  } catch { return false; }
}

// Send one message. Answers { ok, status, gone } — gone means the browser
// unsubscribed, so the subscription should be deleted.
async function send(subscription, message, { env = process.env, fetchImpl = globalThis.fetch, ttl = 24 * 3600, urgency = 'normal', timeoutMs = 10000 } = {}) {
  const keys = vapidKeys(env);
  if (!keys) return { ok: false, status: 0, error: 'push keys not configured' };
  const payload = typeof message === 'string' ? message : JSON.stringify(message);
  if (Buffer.byteLength(payload) > MAX_PAYLOAD) throw new Error('push message too long');
  const body = encrypt(payload, subscription.keys);
  const subject = env.VAPID_SUBJECT || `mailto:${env.BRAND_SUPPORT_EMAIL || 'support@example.com'}`;
  const res = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidHeader(subscription.endpoint, keys, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgency,
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
}

module.exports = { vapidKeys, vapidHeader, encrypt, send, validSubscription, MAX_PAYLOAD, _reset: () => { cached = null; } };
