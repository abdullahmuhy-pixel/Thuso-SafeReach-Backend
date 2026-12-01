// Web Push encryption and VAPID, checked by decrypting as a browser would
// (RFC 8291 / RFC 8188) and verifying the VAPID signature.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const wp = require('../core/push/webpush');

const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

function browser() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}

// What the browser does with the body it receives.
function decrypt(body, b) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const sealed = body.subarray(21 + idlen);
  const uaPublic = b.ecdh.getPublicKey();
  const secret = b.ecdh.computeSecret(asPublic);
  const ikm = hmac(hmac(b.auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
  return { rs, idlen, text: plain.subarray(0, -1).toString() };
}

const ENV = { DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), BRAND_SUPPORT_EMAIL: 'help@example.com' };

describe('Web Push', () => {
  it('encrypt a message the browser can read', () => {
    const b = browser();
    const msg = JSON.stringify({ title: 'Slots open', body: 'Madrid, fingerprints', url: '/app/#/appointments' });
    const out = decrypt(wp.encrypt(msg, b.keys), b);
    assert.equal(out.text, msg);
    assert.equal(out.rs, 4096);
    assert.equal(out.idlen, 65);
  });

  it('match the worked example in RFC 8291 section 5 byte for byte', () => {
    const as = crypto.createECDH('prime256v1');
    as.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
    assert.equal(as.getPublicKey().toString('base64url'), 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const body = wp.encrypt(Buffer.from('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24', 'base64url'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), ephemeral: as });
    assert.equal(body.toString('base64url'),
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
      'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
      'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('refuse subscription keys of the wrong size', () => {
    assert.throws(() => wp.encrypt('x', { p256dh: 'AAAA', auth: 'AAAA' }), /not valid/);
    assert.equal(wp.validSubscription({ endpoint: 'http://push.example/x', keys: browser().keys }), false);
    assert.equal(wp.validSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: browser().keys }), true);
  });

  it('derive the same server key every time from the data key', () => {
    wp._reset();
    const a = wp.vapidKeys(ENV).publicKeyB64;
    wp._reset();
    assert.equal(wp.vapidKeys({ ...ENV }).publicKeyB64, a);
    assert.equal(Buffer.from(a, 'base64url').length, 65);
    wp._reset();
    assert.notEqual(wp.vapidKeys({ DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') }).publicKeyB64, a);
  });

  it('sign a VAPID token the push service can verify', () => {
    wp._reset();
    const keys = wp.vapidKeys(ENV);
    const header = wp.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:help@example.com', Date.UTC(2026, 11, 1));
    const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, keys.publicKeyB64);
    const [h, p, s] = token.split('.');
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    assert.equal(claims.aud, 'https://fcm.googleapis.com');
    assert.equal(claims.sub, 'mailto:help@example.com');
    assert.equal(claims.exp, Date.UTC(2026, 11, 1) / 1000 + 12 * 3600);
    const pub = Buffer.from(k, 'base64url');
    const jwk = { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') };
    assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  });

  it('post to the push service and report gone subscriptions', async () => {
    wp._reset();
    const b = browser();
    let seen;
    const fetchImpl = async (url, o) => { seen = { url, ...o }; return { status: 410 }; };
    const r = await wp.send({ endpoint: 'https://push.example.com/sub/1', keys: b.keys }, { title: 'Hi' }, { env: ENV, fetchImpl });
    assert.deepEqual({ ok: r.ok, gone: r.gone }, { ok: false, gone: true });
    assert.equal(seen.headers['Content-Encoding'], 'aes128gcm');
    assert.match(seen.headers.Authorization, /^vapid t=/);
    assert.equal(decrypt(seen.body, b).text, '{"title":"Hi"}');
  });

  it('do nothing without any key to sign with', async () => {
    wp._reset();
    const r = await wp.send({ endpoint: 'https://push.example.com/1', keys: browser().keys }, 'x', { env: {}, fetchImpl: async () => { throw new Error('should not send'); } });
    assert.equal(r.ok, false);
  });
});
