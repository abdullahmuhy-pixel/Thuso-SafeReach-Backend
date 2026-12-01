// core/config/production.js — is the server set up well enough to run for
// real? checkConfig is pure (unit tested); the server refuses to start in
// production when a required setting is missing, and admins can see the
// readiness report at GET /api/admin/readiness.
const { PATTERNS } = require('../middleware/validators');

function base64Bytes(s) {
  try { return Buffer.from(String(s), 'base64').length; } catch { return 0; }
}

// Returns { errors, warnings, checks } where checks is a list of
// { id, label, ok, required, help } for the readiness screen.
function checkConfig(env = process.env) {
  const checks = [];
  const add = (id, label, ok, required, help) => checks.push({ id, label, ok: !!ok, required, help });

  add('database', 'Database connection (MONGO_URI)', /^mongodb(\+srv)?:\/\//.test(env.MONGO_URI || ''), true,
    'Paste the MongoDB Atlas connection string, with its own database name such as /boardright.');
  add('jwt', 'Sign-in secret (JWT_SECRET, 32+ characters)', (env.JWT_SECRET || '').length >= 32 && !/replace_with/.test(env.JWT_SECRET), true,
    'Use a long random value. The deploy file generates one.');
  add('encryption', 'Document encryption key (DATA_ENCRYPTION_KEY, 32 bytes)', base64Bytes(env.DATA_ENCRYPTION_KEY) === 32, true,
    'Needed to encrypt uploaded documents. Keep a copy somewhere safe: losing it makes stored documents unreadable.');
  add('brand', 'Business name (BRAND_NAME)', !!env.BRAND_NAME, false, 'Shown in the app; defaults to Boardright.');
  add('support', 'Support contact (BRAND_SUPPORT_EMAIL)', /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(env.BRAND_SUPPORT_EMAIL || ''), false,
    'Shown on the privacy policy; both app stores require a contact.');
  add('flights', 'Flight prices (TRAVELPAYOUTS_TOKEN or DUFFEL_TOKEN)', !!(env.TRAVELPAYOUTS_TOKEN || env.DUFFEL_TOKEN), false,
    'Without one, flight search says prices are not connected yet.');
  add('affiliate', 'Travelpayouts partner marker (TRAVELPAYOUTS_MARKER)', !env.TRAVELPAYOUTS_TOKEN || !!env.TRAVELPAYOUTS_MARKER, false,
    'Earns commission when travellers book through flight links.');
  add('hotels', 'Live hotel prices (LITEAPI_KEY)', !!env.LITEAPI_KEY, false,
    'Without it, travellers send hotel requests and an agent finds the prices.');
  add('hotels_live', 'Hotel prices are real, not test prices (LITEAPI_KEY starts with prod_)', !env.LITEAPI_KEY || !/^sand/.test(env.LITEAPI_KEY), false,
    'A sandbox key shows test prices. Switch to the production key before launch.');
  add('payments', 'Card payments (PAYSTACK_SECRET_KEY)', !!env.PAYSTACK_SECRET_KEY, false,
    'Without it, travellers pay by bank transfer (AGENCY_BANK_DETAILS).');
  add('bank', 'Bank details for transfers (AGENCY_BANK_DETAILS)', !!env.AGENCY_BANK_DETAILS || !!env.PAYSTACK_SECRET_KEY, false,
    'Travellers need a way to pay quotes.');
  add('returnUrl', 'App address for payment returns (PUBLIC_APP_URL)', !env.PAYSTACK_SECRET_KEY || /^https:\/\//.test(env.PUBLIC_APP_URL || ''), false,
    'Paystack sends travellers back here after paying.');
  add('app_push', 'Notifications in the Android app (FIREBASE_SERVICE_ACCOUNT)', (() => { try { const a = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}'); return !!(a.client_email && a.private_key && a.project_id); } catch { return false; } })(), false,
    'Firebase > Project settings > Service accounts > Generate new private key; paste the whole file. Browsers get notifications without it.');
  add('worker', 'Appointment slot worker token (APPOINTMENTS_WORKER_TOKEN)', (env.APPOINTMENTS_WORKER_TOKEN || '').length >= 32, false,
    'Only needed when the Spain slot-alert worker runs.');
  add('cors', 'Allowed web addresses (CORS_ORIGIN)', !env.CORS_ORIGIN || /https:\/\/localhost/.test(env.CORS_ORIGIN) && /capacitor:\/\/localhost/.test(env.CORS_ORIGIN), false,
    'If set, it must include https://localhost and capacitor://localhost or the phone apps cannot connect.');

  const errors = checks.filter(c => c.required && !c.ok).map(c => `${c.label}: ${c.help}`);
  const warnings = checks.filter(c => !c.required && !c.ok).map(c => `${c.label}: ${c.help}`);
  return { errors, warnings, checks };
}

// First admin account, created once from settings so no one needs a server
// shell: BOOTSTRAP_ADMIN_PHONE, BOOTSTRAP_ADMIN_PASSWORD (and optional
// BOOTSTRAP_ADMIN_NAME). Does nothing if any admin already exists.
function bootstrapAdminInput(env = process.env) {
  const phone = (env.BOOTSTRAP_ADMIN_PHONE || '').replace(/[\s-]/g, '');
  const password = env.BOOTSTRAP_ADMIN_PASSWORD || '';
  const name = (env.BOOTSTRAP_ADMIN_NAME || 'Boardright Admin').trim();
  if (!phone && !password) return { skip: true };
  if (!PATTERNS.phoneNumber.test(phone)) return { error: 'BOOTSTRAP_ADMIN_PHONE is not a valid phone number (e.g. +27821234567)' };
  if (!PATTERNS.password.test(password)) return { error: 'BOOTSTRAP_ADMIN_PASSWORD must be 8+ characters with a capital letter, a number and one of @ $ ! % * ? &' };
  if (!PATTERNS.fullName.test(name)) return { error: 'BOOTSTRAP_ADMIN_NAME may only contain letters, spaces, apostrophes and hyphens' };
  return { phone, password, name };
}

module.exports = { checkConfig, bootstrapAdminInput };
