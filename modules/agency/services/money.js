// modules/agency/services/money.js — all money is whole cents (integers).
// Floating-point rand never touches a total.
const CURRENCIES = ['ZAR', 'NGN', 'USD', 'EUR', 'GBP'];
const LINE_KINDS = ['flight', 'accommodation', 'car_rental', 'appointment_service', 'visa_service', 'document_service', 'insurance', 'transfer', 'activity', 'service_fee', 'discount', 'other'];
const MAX_CENTS = 100_000_000_00; // 100 million in any currency: a typo guard

// "1 234.50", 1234.5, "1234,50" -> 123450 cents. Returns null if not money.
function toCents(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\s ]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return s.startsWith('-') ? -cents : cents;
}

// Line totals, subtotal, VAT (rounded once, on the subtotal) and total.
function quoteTotals(lines, vatRate = 0) {
  const priced = lines.map(l => ({ ...l, totalCents: l.quantity * l.unitPriceCents }));
  const subtotalCents = priced.reduce((s, l) => s + l.totalCents, 0);
  const vatCents = Math.round(subtotalCents * vatRate);
  return { lines: priced, subtotalCents, vatCents, totalCents: subtotalCents + vatCents };
}

function format(cents, currency = 'ZAR') {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '-' : ''}${currency} ${whole}.${String(abs % 100).padStart(2, '0')}`;
}

module.exports = { CURRENCIES, LINE_KINDS, MAX_CENTS, toCents, quoteTotals, format };
