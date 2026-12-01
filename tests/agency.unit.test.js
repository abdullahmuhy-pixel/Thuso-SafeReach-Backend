// Agency module: money in cents, quote maths, input rules, booking state,
// Paystack webhook signatures and report totals. No packages needed.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { toCents, quoteTotals, format } = require('../modules/agency/services/money');
const rules = require('../modules/agency/services/rules');
const { verifyWebhook } = require('../modules/agency/services/paystack');

describe('money', () => {
  it('reads amounts into exact cents', () => {
    assert.equal(toCents('1250'), 125000);
    assert.equal(toCents('1 250.5'), 125050);
    assert.equal(toCents('1250,05'), 125005);
    assert.equal(toCents(19.99), 1999);
    assert.equal(toCents(0.1 + 0.2), 30);        // no floating-point drift
    assert.equal(toCents('-300'), -30000);
    for (const bad of ['12.345', 'abc', '', null, '1e5', NaN]) assert.equal(toCents(bad), null, String(bad));
  });
  it('totals a quote with VAT rounded once on the subtotal', () => {
    const t = quoteTotals([
      { kind: 'flight', quantity: 2, unitPriceCents: 649999 },   // 2 x 6 499.99
      { kind: 'service_fee', quantity: 1, unitPriceCents: 35000 },
      { kind: 'discount', quantity: 1, unitPriceCents: -10001 },
    ], 0.15);
    assert.equal(t.subtotalCents, 1324997);                       // 12 999.98 + 350 - 100.01
    assert.equal(t.vatCents, 198750);                             // 0.15 x 13 249.97 = 1 987.4955 -> 1 987.50
    assert.equal(t.totalCents, 1523747);
    assert.deepEqual(t.lines.map(l => l.totalCents), [1299998, 35000, -10001]);
  });
  it('formats with spaced thousands', () => {
    assert.equal(format(1523747, 'ZAR'), 'ZAR 15 237.47');
    assert.equal(format(-500, 'NGN'), '-NGN 5.00');
  });
});

describe('quote rules', () => {
  const line = (x = {}) => ({ kind: 'flight', description: 'JNB to LOS return', quantity: 1, unitPrice: '8500.00', ...x });
  it('accepts a valid quote and converts prices to cents', () => {
    const v = rules.validateQuote({ currency: 'ZAR', lines: [line(), line({ kind: 'service_fee', description: 'Booking fee', unitPrice: 350 })] }, { defaultVatRate: 0.15 });
    assert.ok(v.ok, v.error);
    assert.equal(v.value.subtotalCents, 885000);
    assert.equal(v.value.vatCents, 132750);
    assert.equal(v.value.totalCents, 1017750);
  });
  for (const [b, msg] of [
    [{ lines: [] }, /1 and 40 lines/],
    [{ currency: 'BTC', lines: [line()] }, /currency/],
    [{ lines: [line({ kind: 'yacht' })] }, /kind/],
    [{ lines: [line({ unitPrice: '12.345' })] }, /unitPrice/],
    [{ lines: [line({ unitPrice: -5 })] }, /only discount/],
    [{ lines: [line({ kind: 'discount', unitPrice: 5 })] }, /must be negative/],
    [{ lines: [line({ quantity: 0 })] }, /quantity/],
    [{ lines: [line({ kind: 'discount', unitPrice: -100 })] }, /more than zero/],
    [{ lines: [line()], vatRate: 0.5 }, /vatRate/],
    [{ lines: [line()], validUntil: '2026-02-30' }, /validUntil/],
  ]) {
    it(`rejects ${JSON.stringify(b).slice(0, 70)}`, () => {
      const v = rules.validateQuote(b);
      assert.equal(v.ok, false);
      assert.match(v.error, msg);
    });
  }
  it('only sent, unexpired quotes can be answered', () => {
    assert.ok(rules.quoteAnswerable({ status: 'sent', validUntil: '2026-12-08' }, '2026-12-08').ok);
    assert.match(rules.quoteAnswerable({ status: 'sent', validUntil: '2026-12-07' }, '2026-12-08').error, /expired/);
    assert.match(rules.quoteAnswerable({ status: 'draft' }, '2026-12-08').error, /draft/);
  });
});

describe('customers and trips', () => {
  it('needs a name and a way to reach the customer', () => {
    assert.match(rules.validateCustomer({ fullName: 'Ada' }).error, /phone number or an email/);
    const v = rules.validateCustomer({ fullName: ' Ada Okafor ', phoneNumber: '+234 803 123 4567', email: 'ADA@Example.com' });
    assert.deepEqual(v.value, { fullName: 'Ada Okafor', phoneNumber: '+2348031234567', email: 'ada@example.com' });
    assert.match(rules.validateCustomer({ fullName: 'A', email: 'x@y.co', passportExpiry: '2027-02-30' }).error, /passportExpiry/);
  });
  it('checks trip dates and items', () => {
    assert.match(rules.validateTrip({ title: 'Madrid', startDate: '2027-01-10', endDate: '2027-01-05' }).error, /before startDate/);
    assert.ok(rules.validateTrip({ status: 'booked' }, { partial: true }).ok);
    assert.match(rules.validateTripItem({ kind: 'spaceship', title: 'x' }).error, /kind/);
    assert.deepEqual(rules.validateTripItem({ kind: 'flight', title: ' KQ761 JNB-NBO ', date: '2027-01-10', time: '10:25' }).value,
      { kind: 'flight', title: 'KQ761 JNB-NBO', date: '2027-01-10', time: '10:25', details: null, reference: null });
  });
});

describe('booking state and manual payments', () => {
  const booking = (payments, status = 'awaiting_payment') => ({ totalCents: 1000000, status, payments });
  it('derives paid, balance and status from successful payments only', () => {
    assert.deepEqual(rules.bookingState(booking([])), { paidCents: 0, balanceCents: 1000000, status: 'awaiting_payment' });
    assert.deepEqual(rules.bookingState(booking([{ status: 'success', amountCents: 400000 }, { status: 'pending', amountCents: 600000 }])),
      { paidCents: 400000, balanceCents: 600000, status: 'partially_paid' });
    assert.equal(rules.bookingState(booking([{ status: 'success', amountCents: 1000000 }])).status, 'paid');
    assert.equal(rules.bookingState(booking([], 'cancelled')).status, 'cancelled');
  });
  it('never accepts more than the balance', () => {
    const b = booking([{ status: 'success', amountCents: 400000 }]);
    assert.match(rules.validateManualPayment({ method: 'eft', amount: '6000.01' }, b).error, /more than the balance/);
    assert.deepEqual(rules.validateManualPayment({ method: 'eft', amount: '6000', reference: 'FNB 123' }, b).value, { method: 'eft', amountCents: 600000, reference: 'FNB 123' });
    assert.match(rules.validateManualPayment({ method: 'crypto', amount: 1 }, b).error, /method/);
  });
});

describe('Paystack webhook signatures', () => {
  const raw = Buffer.from('{"event":"charge.success","data":{"reference":"B-2026-0001-X"}}');
  const now = 1_780_000_000_000;
  const t = String(now / 1000);
  const modernSig = secret => crypto.createHmac('sha512', secret).update(Buffer.concat([Buffer.from(t + '.'), raw])).digest('hex');

  it('accepts the newer Paystack-Signature header', () => {
    const headers = { 'paystack-signature': `t=${t},v1=whk_abc:${modernSig('whsec_test')}` };
    assert.equal(verifyWebhook(raw, headers, { signingSecret: 'whsec_test', now }), true);
  });
  it('accepts either signature during secret rotation', () => {
    const headers = { 'paystack-signature': `t=${t},v1=whk_old:${'0'.repeat(128)},v1=whk_new:${modernSig('whsec_test')}` };
    assert.equal(verifyWebhook(raw, headers, { signingSecret: 'whsec_test', now }), true);
  });
  it('rejects a stale timestamp, a changed body or a wrong secret', () => {
    const headers = { 'paystack-signature': `t=${t},v1=whk_abc:${modernSig('whsec_test')}` };
    assert.equal(verifyWebhook(raw, headers, { signingSecret: 'whsec_test', now: now + 301000 }), false);
    assert.equal(verifyWebhook(Buffer.from(raw.toString().replace('0001', '0002')), headers, { signingSecret: 'whsec_test', now }), false);
    assert.equal(verifyWebhook(raw, headers, { signingSecret: 'whsec_other', now }), false);
  });
  it('accepts the older X-Paystack-Signature with the secret key', () => {
    const sig = crypto.createHmac('sha512', 'sk_test_1').update(raw).digest('hex');
    assert.equal(verifyWebhook(raw, { 'x-paystack-signature': sig }, { secretKey: 'sk_test_1', signingSecret: null }), true);
    assert.equal(verifyWebhook(raw, { 'x-paystack-signature': sig.replace(/.$/, '0') }, { secretKey: 'sk_test_1', signingSecret: null }), false);
    assert.equal(verifyWebhook(raw, {}, { secretKey: 'sk_test_1' }), false);
  });
});
