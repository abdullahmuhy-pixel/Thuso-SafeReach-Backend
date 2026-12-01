// modules/agency/services/paystack.js — card, EFT and bank payments through
// Paystack (South Africa: ZAR; Nigeria: NGN). Amounts are sent in the
// currency's subunit (cents or kobo), which is what we store anyway.
//
// .env: PAYSTACK_SECRET_KEY (sk_test_... or sk_live_...)
//       PAYSTACK_WEBHOOK_SECRET (whsec_..., for the newer Paystack-Signature header)
//       PUBLIC_APP_URL (where travellers return after paying, e.g. https://your-domain/app/)
const crypto = require('crypto');

const API = 'https://api.paystack.co';
let fetchImpl = (...a) => globalThis.fetch(...a);
function setFetch(fn) { fetchImpl = fn || ((...a) => globalThis.fetch(...a)); } // tests

const configured = () => !!process.env.PAYSTACK_SECRET_KEY;

async function call(method, path, body) {
  const res = await fetchImpl(API + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status !== true) throw new Error(data.message || `Paystack error ${res.status}`);
  return data.data;
}

async function initialize({ email, amountCents, currency, reference, callbackUrl, metadata }) {
  const d = await call('POST', '/transaction/initialize', {
    email, amount: amountCents, currency, reference, callback_url: callbackUrl, metadata,
  });
  return { authorizationUrl: d.authorization_url, reference: d.reference };
}

// Returns { paid, amountCents, currency, reference, paidAt }.
async function verify(reference) {
  const d = await call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
  return { paid: d.status === 'success', amountCents: d.amount, currency: d.currency, reference: d.reference, paidAt: d.paid_at || d.paidAt || null };
}

const safeEqualHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

// Accepts the newer Paystack-Signature header (t=..,v1=whk_id:hex over
// "t.rawBody" with the whsec_ signing secret, 5-minute tolerance) and the
// older X-Paystack-Signature (hex HMAC-SHA512 of the raw body with the secret key).
function verifyWebhook(rawBody, headers, { secretKey = process.env.PAYSTACK_SECRET_KEY, signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET, now = Date.now() } = {}) {
  if (!rawBody) return false;
  const modern = headers['paystack-signature'];
  if (modern && signingSecret) {
    const parts = String(modern).split(',').map(p => p.trim());
    const t = (parts.find(p => p.startsWith('t=')) || '').slice(2);
    if (!/^\d+$/.test(t) || Math.abs(now / 1000 - Number(t)) > 300) return false;
    const expected = crypto.createHmac('sha512', signingSecret).update(Buffer.concat([Buffer.from(t + '.'), Buffer.from(rawBody)])).digest('hex');
    return parts.filter(p => p.startsWith('v1=')).some(p => safeEqualHex(p.split(':').pop(), expected));
  }
  const legacy = headers['x-paystack-signature'];
  if (legacy && secretKey) {
    const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
    return safeEqualHex(String(legacy), expected);
  }
  return false;
}

module.exports = { configured, initialize, verify, verifyWebhook, setFetch };
