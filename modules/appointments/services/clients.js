// modules/appointments/services/clients.js — checks for agency client details.
const MAX_CLIENTS = 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

function validateClient(body, { partial = false } = {}) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const out = {};
  const text = (k, max, min = 0) => {
    if (b[k] === undefined) return null;
    if (b[k] === null || b[k] === '') { if (min) return `${k} is required`; out[k] = null; return null; }
    if (typeof b[k] !== 'string') return `${k} must be text`;
    const v = b[k].trim();
    if (v.length < min || v.length > max) return `${k} must be ${min ? min + ' to ' : 'up to '}${max} characters`;
    out[k] = v;
    return null;
  };
  if (!partial && (typeof b.fullName !== 'string' || !b.fullName.trim())) return { ok: false, error: 'Enter the client\'s full name' };
  const errors = [text('fullName', 100, 2), text('phoneNumber', 20), text('email', 120), text('reference', 40), text('notes', 500)].filter(Boolean);
  if (errors.length) return { ok: false, error: errors[0] };
  if (out.phoneNumber && !PHONE_RE.test(out.phoneNumber)) return { ok: false, error: 'Enter a valid phone number' };
  if (out.email && !EMAIL_RE.test(out.email)) return { ok: false, error: 'Enter a valid email address' };
  if (!partial && b.consent !== true) return { ok: false, error: 'Confirm that you have the client\'s permission to share their details and documents' };
  if (partial && !Object.keys(out).length) return { ok: false, error: 'Nothing to update' };
  return { ok: true, client: out };
}

module.exports = { validateClient, MAX_CLIENTS };
