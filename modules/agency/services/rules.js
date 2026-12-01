// modules/agency/services/rules.js — checks for customers, trips, quotes and
// payments. Pure functions, unit-tested.
const { CURRENCIES, LINE_KINDS, MAX_CENTS, toCents, quoteTotals } = require('./money');

const isStr = v => typeof v === 'string';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?\d{9,15}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const TEXT = (max) => v => isStr(v) && v.trim().length > 0 && v.length <= max;
const fail = error => ({ ok: false, error });
const realDate = s => isStr(s) && ISO.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

const TRIP_STATUSES = ['planning', 'booked', 'travelling', 'completed', 'cancelled'];
const ITEM_KINDS = ['flight', 'appointment', 'stay', 'car_rental', 'transfer', 'activity', 'document', 'note'];
const MANUAL_METHODS = ['eft', 'cash', 'card_machine'];

function validateCustomer(b, { partial = false } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Request body must be a JSON object');
  const out = {};
  const want = (k, test, msg, tidy = v => v.trim()) => {
    if (b[k] === undefined) { if (!partial && k === 'fullName') return msg; return null; }
    if (b[k] === null || b[k] === '') { if (k === 'fullName') return msg; out[k] = null; return null; }
    if (!test(b[k])) return msg;
    out[k] = tidy(b[k]);
    return null;
  };
  const errors = [
    want('fullName', TEXT(100), 'fullName is required (up to 100 characters)'),
    want('phoneNumber', v => isStr(v) && PHONE.test(v.replace(/[\s-]/g, '')), 'phoneNumber must be a mobile number such as +27821234567', v => v.replace(/[\s-]/g, '')),
    want('email', v => isStr(v) && EMAIL.test(v.trim()), 'email is not a valid address', v => v.trim().toLowerCase()),
    want('nationality', TEXT(60), 'nationality must be up to 60 characters'),
    want('passportExpiry', realDate, 'passportExpiry must be a date in YYYY-MM-DD format', v => v),
    want('notes', v => isStr(v) && v.length <= 2000, 'notes must be up to 2000 characters'),
  ].filter(Boolean);
  if (errors.length) return fail(errors[0]);
  if (!partial && !out.phoneNumber && !out.email) return fail('Add a phone number or an email address');
  return { ok: true, value: out };
}

function validateTrip(b, { partial = false } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Request body must be a JSON object');
  const out = {};
  if (b.title !== undefined || !partial) { if (!TEXT(120)(b.title)) return fail('title is required (up to 120 characters)'); out.title = b.title.trim(); }
  if (b.destination !== undefined) { if (b.destination !== null && !TEXT(120)(b.destination)) return fail('destination must be up to 120 characters'); out.destination = b.destination ? b.destination.trim() : null; }
  if (b.countryCode !== undefined) { if (b.countryCode !== null && !(isStr(b.countryCode) && /^[A-Z]{2}$/.test(b.countryCode))) return fail('countryCode must be two capital letters, e.g. ES'); out.countryCode = b.countryCode; }
  for (const k of ['startDate', 'endDate']) {
    if (b[k] !== undefined) { if (b[k] !== null && !realDate(b[k])) return fail(`${k} must be a date in YYYY-MM-DD format`); out[k] = b[k]; }
  }
  if (out.startDate && out.endDate && out.endDate < out.startDate) return fail('endDate cannot be before startDate');
  if (b.status !== undefined) { if (!TRIP_STATUSES.includes(b.status)) return fail(`status must be one of ${TRIP_STATUSES.join(', ')}`); out.status = b.status; }
  if (b.notes !== undefined) { if (b.notes !== null && !(isStr(b.notes) && b.notes.length <= 2000)) return fail('notes must be up to 2000 characters'); out.notes = b.notes; }
  return { ok: true, value: out };
}

function validateTripItem(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Request body must be a JSON object');
  if (!ITEM_KINDS.includes(b.kind)) return fail(`kind must be one of ${ITEM_KINDS.join(', ')}`);
  if (!TEXT(160)(b.title)) return fail('title is required (up to 160 characters)');
  if (b.date !== undefined && b.date !== null && !realDate(b.date)) return fail('date must be YYYY-MM-DD');
  if (b.time !== undefined && b.time !== null && !(isStr(b.time) && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time))) return fail('time must be HH:MM');
  if (b.details !== undefined && b.details !== null && !(isStr(b.details) && b.details.length <= 1000)) return fail('details must be up to 1000 characters');
  if (b.reference !== undefined && b.reference !== null && !(isStr(b.reference) && b.reference.length <= 80)) return fail('reference must be up to 80 characters');
  return { ok: true, value: { kind: b.kind, title: b.title.trim(), date: b.date || null, time: b.time || null, details: b.details || null, reference: b.reference || null } };
}

// Lines arrive with prices in currency units ("1250.00" or 1250) and leave in cents.
function validateQuote(b, { defaultVatRate = 0 } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Request body must be a JSON object');
  const currency = b.currency || 'ZAR';
  if (!CURRENCIES.includes(currency)) return fail(`currency must be one of ${CURRENCIES.join(', ')}`);
  if (!Array.isArray(b.lines) || b.lines.length === 0 || b.lines.length > 40) return fail('Add between 1 and 40 lines');
  const lines = [];
  for (const [i, l] of b.lines.entries()) {
    const n = `line ${i + 1}`;
    if (!l || typeof l !== 'object') return fail(`${n} is not valid`);
    if (!LINE_KINDS.includes(l.kind)) return fail(`${n}: kind must be one of ${LINE_KINDS.join(', ')}`);
    if (!TEXT(200)(l.description)) return fail(`${n}: description is required`);
    const quantity = l.quantity === undefined ? 1 : l.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return fail(`${n}: quantity must be 1 to 99`);
    const unitPriceCents = toCents(l.unitPrice);
    if (unitPriceCents === null) return fail(`${n}: unitPrice must be an amount like 1250.00`);
    if (l.kind === 'discount' ? unitPriceCents > 0 : unitPriceCents < 0) return fail(`${n}: ${l.kind === 'discount' ? 'a discount must be negative' : 'only discount lines can be negative'}`);
    if (Math.abs(unitPriceCents * quantity) > MAX_CENTS) return fail(`${n}: amount is too large`);
    lines.push({ kind: l.kind, description: l.description.trim(), quantity, unitPriceCents });
  }
  const vatRate = b.vatRate === undefined ? defaultVatRate : b.vatRate;
  if (typeof vatRate !== 'number' || vatRate < 0 || vatRate > 0.25) return fail('vatRate must be between 0 and 0.25 (for example 0.15)');
  const totals = quoteTotals(lines, vatRate);
  if (totals.totalCents <= 0) return fail('The quote total must be more than zero');
  if (b.validUntil !== undefined && !realDate(b.validUntil)) return fail('validUntil must be a date in YYYY-MM-DD format');
  if (b.notes !== undefined && b.notes !== null && !(isStr(b.notes) && b.notes.length <= 2000)) return fail('notes must be up to 2000 characters');
  return { ok: true, value: { currency, vatRate, ...totals, validUntil: b.validUntil || null, notes: b.notes || null } };
}

// A quote can be answered only while sent and not past its date.
function quoteAnswerable(q, today) {
  if (q.status !== 'sent') return { ok: false, error: `This quote is ${q.status}` };
  if (q.validUntil && q.validUntil < today) return { ok: false, error: 'This quote has expired. Ask your agent for a new one.' };
  return { ok: true };
}

// Booking money state from its payments.
function bookingState(b) {
  const paidCents = (b.payments || []).filter(p => p.status === 'success').reduce((s, p) => s + p.amountCents, 0);
  const balanceCents = Math.max(0, b.totalCents - paidCents);
  let status = b.status;
  if (status !== 'cancelled') status = paidCents >= b.totalCents ? 'paid' : paidCents > 0 ? 'partially_paid' : 'awaiting_payment';
  return { paidCents, balanceCents, status };
}

function validateManualPayment(b, booking) {
  if (!b || typeof b !== 'object') return fail('Request body must be a JSON object');
  if (!MANUAL_METHODS.includes(b.method)) return fail(`method must be one of ${MANUAL_METHODS.join(', ')}`);
  const amountCents = toCents(b.amount);
  if (amountCents === null || amountCents <= 0) return fail('amount must be more than zero, like 1500.00');
  const { balanceCents } = bookingState(booking);
  if (amountCents > balanceCents) return fail('amount is more than the balance due');
  if (b.reference !== undefined && !(isStr(b.reference) && b.reference.length <= 80)) return fail('reference must be up to 80 characters');
  return { ok: true, value: { method: b.method, amountCents, reference: b.reference || null } };
}

module.exports = {
  TRIP_STATUSES, ITEM_KINDS, MANUAL_METHODS,
  validateCustomer, validateTrip, validateTripItem, validateQuote, quoteAnswerable, bookingState, validateManualPayment,
};
