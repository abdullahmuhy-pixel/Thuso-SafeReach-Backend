// core/services/FieldCipher.js — encrypts sensitive fields at rest
// (AES-256-GCM, Node's built-in crypto). Used for identity documents such as
// NIE and passport numbers, which POPIA and GDPR expect to be protected.
//
// Key: DATA_ENCRYPTION_KEY (32 random bytes, base64). Generate one with
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
// If it is not set, a key is derived from JWT_SECRET so development works,
// but production should set its own key (rotating JWT_SECRET must not make
// stored documents unreadable).
const crypto = require('crypto');

function key() {
  const k = process.env.DATA_ENCRYPTION_KEY;
  if (k) {
    const buf = Buffer.from(k, 'base64');
    if (buf.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
    return buf;
  }
  if (!process.env.JWT_SECRET) throw new Error('Set DATA_ENCRYPTION_KEY (or JWT_SECRET) to encrypt data');
  return crypto.createHash('sha256').update('thuso-field-key:' + process.env.JWT_SECRET).digest();
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

function decrypt(stored) {
  const [v, iv, tag, ct] = String(stored).split(':');
  if (v !== 'v1') throw new Error('Unknown cipher format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

const encryptJson = obj => encrypt(JSON.stringify(obj));
const decryptJson = s => JSON.parse(decrypt(s));

module.exports = { encrypt, decrypt, encryptJson, decryptJson };
