// Flights module: pure logic and provider mapping. Needs no database, no
// network and no npm packages (fetch is stubbed with recorded responses).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const time = require('../modules/flights/services/time');
const { parseSearchQuery } = require('../modules/flights/services/query');
const { parseRates, convert } = require('../modules/flights/services/currency');
const { dedupe, applyFilters, rank } = require('../modules/flights/services/ranking');
const { decideAlert, alertText, COOLDOWN_MS } = require('../modules/flights/services/priceRules');
const FlightSearch = require('../modules/flights/services/FlightSearch');
const { buildProviders, MockProvider, TravelpayoutsProvider, DuffelProvider } = require('../modules/flights/providers');
const { leg, offer } = require('../modules/flights/providers/offer');

const NOW = new Date('2026-12-01T08:00:00Z');

// A small offer factory for ranking tests.
function o(id, amount, minutes, stops = 0, { date = '2027-01-10', currency = 'ZAR', source = 't', fn } = {}) {
  return offer({
    id, source, amount, currency,
    outbound: leg({ from: 'JNB', to: 'LOS', departAt: `${date}T09:00:00`, durationMinutes: minutes, stops,
      carriers: ['XX'], flightNumbers: [fn || `XX${id}`] }),
  });
}

describe('time helpers', () => {
  it('validates real calendar dates only', () => {
    assert.ok(time.isIsoDate('2028-02-29'));
    assert.ok(!time.isIsoDate('2027-02-29'));
    assert.ok(!time.isIsoDate('2027-13-01'));
    assert.ok(!time.isIsoDate('10/01/2027'));
  });
  it('adds days across month and year ends', () => {
    assert.equal(time.addDays('2026-12-30', 3), '2027-01-02');
    assert.equal(time.addDays('2027-03-01', -1), '2027-02-28');
    assert.equal(time.daysBetween('2026-12-01', '2027-01-10'), 40);
  });
  it('lists months touched by a window', () => {
    assert.deepEqual(time.monthsIn('2027-01-30', '2027-02-02'), ['2027-01', '2027-02']);
  });
  it('parses ISO 8601 durations', () => {
    assert.equal(time.isoDurationToMinutes('PT10H5M'), 605);
    assert.equal(time.isoDurationToMinutes('P1DT2H30M'), 1590);
    assert.equal(time.isoDurationToMinutes('PT45M'), 45);
    assert.equal(time.isoDurationToMinutes('nonsense'), null);
  });
});

describe('search query rules', () => {
  const ok = q => parseSearchQuery(q, { now: NOW });
  it('accepts a normal return trip and builds the flexible window', () => {
    const r = ok({ origin: 'jnb', destination: 'los', depart: '2027-01-10', return: '2027-01-24', flex: '2' });
    assert.ok(r.ok, r.error);
    assert.equal(r.query.origin, 'JNB');
    assert.deepEqual(r.query.window, { departFrom: '2027-01-08', departTo: '2027-01-12', returnFrom: '2027-01-22', returnTo: '2027-01-26' });
    assert.equal(r.query.currency, 'ZAR');
    assert.equal(r.query.adults, 1);
  });
  it('never lets a flexible window reach into the past', () => {
    const r = ok({ origin: 'JNB', destination: 'CPT', depart: '2026-12-02', flex: 3 });
    assert.equal(r.query.window.departFrom, '2026-12-01');
    assert.equal(r.query.window.departTo, '2026-12-05');
  });
  for (const [input, msg] of [
    [{ origin: 'JN', destination: 'LOS', depart: '2027-01-10' }, /origin/],
    [{ origin: 'JNB', destination: 'JNB', depart: '2027-01-10' }, /differ/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2026-11-30' }, /past/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-12-01' }, /within 360/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', return: '2027-01-09' }, /before depart/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', adults: 0 }, /adult/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', adults: 5, children: 5 }, /9 passengers/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', adults: 1, infants: 2 }, /infant/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', cabin: 'luxury' }, /cabin/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', flex: 4 }, /flex/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', maxStops: 3 }, /maxStops/],
    [{ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', adults: ['2'] }, /whole numbers/],
    [{ origin: ['JNB'], destination: 'LOS', depart: '2027-01-10' }, /origin/],
  ]) {
    it(`rejects ${JSON.stringify(input)}`, () => {
      const r = ok(input);
      assert.equal(r.ok, false);
      assert.match(r.error, msg);
    });
  }
});

describe('currency conversion', () => {
  const ctx = { base: 'ZAR', rates: parseRates('{"USD":18,"EUR":20,"bad":1,"GBP":-1}') };
  it('reads only valid rates from FX_RATES', () => assert.deepEqual(ctx.rates, { USD: 18, EUR: 20 }));
  it('converts to and from the base currency', () => {
    assert.equal(convert(100, 'USD', 'ZAR', ctx), 1800);
    assert.equal(convert(1800, 'ZAR', 'USD', ctx), 100);
  });
  it('converts between two foreign currencies via the base', () => {
    assert.equal(convert(100, 'EUR', 'USD', ctx), 111.11); // 100*20/18
  });
  it('refuses to guess a missing rate', () => {
    assert.equal(convert(100, 'GBP', 'ZAR', ctx), null);
    assert.equal(convert(100, 'ZAR', 'NGN', ctx), null);
  });
  it('bad JSON means no rates, not a crash', () => assert.deepEqual(parseRates('{oops'), {}));
});

describe('ranking', () => {
  // A: cheapest but slow with 2 stops; B: fastest and dearest; C: balanced.
  const offers = [o('A', 4000, 900, 2), o('B', 9000, 300, 0), o('C', 5000, 420, 1)];
  it('scores with the published formula', () => {
    const r = rank(offers);
    const s = Object.fromEntries(r.map(x => [x.id, x.score]));
    // A: 4000/4000 + 0.5*900/300 + 0.15*2 = 1 + 1.5 + 0.3 = 2.8
    // B: 9000/4000 + 0.5*300/300 + 0      = 2.25 + 0.5    = 2.75
    // C: 5000/4000 + 0.5*420/300 + 0.15   = 1.25 + 0.7 + 0.15 = 2.1
    assert.deepEqual(s, { 't:A': 2.8, 't:B': 2.75, 't:C': 2.1 });
  });
  it('tags cheapest, fastest and best', () => {
    const tags = Object.fromEntries(rank(offers).map(x => [x.id, x.tags]));
    assert.deepEqual(tags, { 't:A': ['cheapest'], 't:B': ['fastest'], 't:C': ['best'] });
  });
  it('sorts by the chosen order', () => {
    assert.deepEqual(rank(offers, 'best').map(x => x.id), ['t:C', 't:B', 't:A']);
    assert.deepEqual(rank(offers, 'cheapest').map(x => x.id), ['t:A', 't:C', 't:B']);
    assert.deepEqual(rank(offers, 'fastest').map(x => x.id), ['t:B', 't:C', 't:A']);
  });
  it('keeps the cheaper copy of the same flight and both sources', () => {
    const d = dedupe([o('1', 5000, 300, 0, { source: 'a', fn: 'SA100' }), o('2', 4800, 300, 0, { source: 'b', fn: 'SA100' })]);
    assert.equal(d.length, 1);
    assert.equal(d[0].price.amount, 4800);
    assert.deepEqual(d[0].sources, ['a', 'b']);
  });
  it('filters by stops and date window', () => {
    const list = [o('x', 1, 100, 0, { date: '2027-01-09' }), o('y', 1, 100, 2, { date: '2027-01-10' }), o('z', 1, 100, 1, { date: '2027-01-13' })];
    const out = applyFilters(list, { maxStops: 1, window: { departFrom: '2027-01-08', departTo: '2027-01-12' } });
    assert.deepEqual(out.map(x => x.id), ['t:x']);
  });
  it('handles an empty list', () => assert.deepEqual(rank([]), []));
});

describe('price alert rules', () => {
  const t0 = Date.parse('2026-12-01T08:00:00Z');
  it('first check only sets the baseline', () => {
    assert.equal(decideAlert({ lowestPrice: null }, 5000, t0), null);
  });
  it('alerts on a new low of at least 5%', () => {
    assert.equal(decideAlert({ lowestPrice: 5000 }, 4760, t0), null);            // 4.8% lower
    assert.deepEqual(decideAlert({ lowestPrice: 5000 }, 4750, t0), { kind: 'new_low', previousLow: 5000 }); // exactly 5%
  });
  it('alerts when the target is reached, then only on a further 2% drop', () => {
    assert.equal(decideAlert({ targetPrice: 4000, lowestPrice: 4200 }, 4100, t0), null);           // above target, only 2.4% lower
    assert.equal(decideAlert({ targetPrice: 4000, lowestPrice: 5000 }, 4000, t0).kind, 'target_reached');
    const after = { targetPrice: 4000, lowestPrice: 4000, lastAlertPrice: 4000, lastAlertAt: new Date(t0 - COOLDOWN_MS - 1) };
    assert.equal(decideAlert(after, 3950, t0), null);                           // 1.25% lower
    assert.equal(decideAlert(after, 3920, t0).kind, 'target_reached');           // 2% lower
  });
  it('stays quiet for 12 hours after an alert unless the price falls 5% more', () => {
    const recent = { lowestPrice: 4000, lastAlertPrice: 4000, lastAlertAt: new Date(t0 - 3600 * 1000) };
    assert.equal(decideAlert(recent, 3850, t0), null);                          // 3.75% lower, in cooldown
    assert.equal(decideAlert(recent, 3800, t0).kind, 'new_low');                // 5% lower breaks cooldown
  });
  it('ignores missing prices', () => assert.equal(decideAlert({ lowestPrice: 5000 }, null, t0), null));
  it('writes plain messages with spaced thousands', () => {
    assert.equal(alertText('new_low', { origin: 'JNB', destination: 'LOS', price: 4750, currency: 'ZAR', previousLow: 5000, depart: '2027-01-10' }),
      'JNB to LOS on 2027-01-10: new low of ZAR 4 750, 5% below the previous lowest ZAR 5 000.');
    assert.equal(alertText('target_reached', { origin: 'JNB', destination: 'CPT', price: 1299, currency: 'ZAR', depart: '2027-02-01' }),
      'JNB to CPT on 2027-02-01: ZAR 1 299, at or under your target.');
  });
});

describe('sample fare provider', () => {
  const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', return: '2027-01-20', flex: 1 }, { now: NOW }).query;
  it('is deterministic and labelled as sample data', async () => {
    const a = await new MockProvider().search(q);
    const b = await new MockProvider().search(q);
    assert.deepEqual(a, b);
    assert.ok(a.length >= 12); // 3 days x at least 4 offers
    assert.ok(a.every(x => x.note.includes('Not a real price') && x.price.currency === 'ZAR'));
    assert.ok(a.every(x => x.inbound && x.inbound.from === 'LOS'));
  });
  it('builds a month calendar with one price per day', async () => {
    const cal = await new MockProvider().calendar({ origin: 'JNB', destination: 'CPT', month: '2027-02' });
    assert.equal(cal.length, 28);
    assert.ok(cal.every(d => d.price > 0));
  });
});

function stubFetch(responses) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const r = responses.shift();
    return { ok: r.status === undefined || r.status < 400, status: r.status || 200, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}

describe('Travelpayouts provider', () => {
  const row = {
    origin: 'JNB', destination: 'LOS', origin_airport: 'JNB', destination_airport: 'LOS', price: 7350,
    airline: 'KQ', flight_number: '761', departure_at: '2027-01-10T10:25:00+02:00', return_at: '2027-01-24T02:10:00+01:00',
    transfers: 1, return_transfers: 1, duration_to: 640, duration_back: 655, link: '/search/JNB1001LOS24011?t=abc',
  };
  it('maps rows to offers, scales to the party and adds the affiliate marker', async () => {
    const fetch = stubFetch([{ body: { success: true, currency: 'zar', data: [row] } }]);
    const p = new TravelpayoutsProvider({ token: 'T', marker: '12345', fetchImpl: fetch });
    const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', return: '2027-01-24', adults: 2 }, { now: NOW }).query;
    const [x] = await p.search(q);
    assert.equal(x.price.amount, 14700);
    assert.equal(x.price.currency, 'ZAR');
    assert.equal(x.totalDurationMinutes, 1295);
    assert.equal(x.stops, 1);
    assert.equal(x.outbound.flightNumbers[0], 'KQ761');
    assert.equal(x.deepLink, 'https://www.aviasales.com/search/JNB1001LOS24011?t=abc&marker=12345');
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.searchParams.get('departure_at'), '2027-01-10');
    assert.equal(url.searchParams.get('return_at'), '2027-01-24');
    assert.equal(url.searchParams.get('currency'), 'zar');
    assert.equal(fetch.calls[0].opts.headers['X-Access-Token'], 'T');
  });
  it('asks by month when dates are flexible (one call per month pair)', async () => {
    const fetch = stubFetch([{ body: { success: true, data: [] } }, { body: { success: true, data: [] } }]);
    const p = new TravelpayoutsProvider({ token: 'T', fetchImpl: fetch });
    const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-30', flex: 2 }, { now: NOW }).query;
    await p.search(q);
    assert.deepEqual(fetch.calls.map(c => new URL(c.url).searchParams.get('departure_at')), ['2027-01', '2027-02']);
  });
  it('builds a calendar from the cheapest fare per day', async () => {
    const fetch = stubFetch([{ body: { success: true, currency: 'zar', data: [
      { ...row, price: 8000, departure_at: '2027-01-10T10:00:00+02:00' },
      { ...row, price: 7000, departure_at: '2027-01-10T18:00:00+02:00' },
      { ...row, price: 6500, departure_at: '2027-01-11T08:00:00+02:00' },
    ] } }]);
    const days = await new TravelpayoutsProvider({ token: 'T', fetchImpl: fetch }).calendar({ origin: 'JNB', destination: 'LOS', month: '2027-01', currency: 'ZAR' });
    assert.deepEqual(days, [{ date: '2027-01-10', price: 7000, currency: 'ZAR' }, { date: '2027-01-11', price: 6500, currency: 'ZAR' }]);
  });
  it('turns an API error into a thrown error', async () => {
    const p = new TravelpayoutsProvider({ token: 'T', fetchImpl: stubFetch([{ status: 401, body: { error: 'bad token' } }]) });
    const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-10' }, { now: NOW }).query;
    await assert.rejects(p.search(q), /HTTP 401/);
  });
});

describe('Duffel provider', () => {
  const duffelOffer = {
    id: 'off_123', total_amount: '412.30', total_currency: 'USD', expires_at: '2026-12-01T09:00:00Z',
    owner: { name: 'Kenya Airways', iata_code: 'KQ' },
    slices: [{
      duration: 'PT10H40M',
      segments: [
        { origin: { iata_code: 'JNB' }, destination: { iata_code: 'NBO' }, departing_at: '2027-01-10T10:25:00', arriving_at: '2027-01-10T16:10:00',
          marketing_carrier: { iata_code: 'KQ' }, marketing_carrier_flight_number: '761',
          passengers: [{ baggages: [{ type: 'checked', quantity: 1 }, { type: 'carry_on', quantity: 1 }] }] },
        { origin: { iata_code: 'NBO' }, destination: { iata_code: 'LOS' }, departing_at: '2027-01-10T17:30:00', arriving_at: '2027-01-10T20:05:00',
          marketing_carrier: { iata_code: 'KQ' }, marketing_carrier_flight_number: '532' },
      ],
    }],
  };
  it('sends a correct offer request and maps the answer', async () => {
    const fetch = stubFetch([{ body: { data: { offers: [duffelOffer] } } }]);
    const p = new DuffelProvider({ token: 'duffel_test_x', fetchImpl: fetch });
    const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-10', adults: 2, children: 1, maxStops: 1 }, { now: NOW }).query;
    const [x] = await p.search(q);
    const sent = JSON.parse(fetch.calls[0].opts.body).data;
    assert.equal(sent.passengers.length, 3);
    assert.equal(sent.max_connections, 1);
    assert.equal(sent.cabin_class, 'economy');
    assert.equal(fetch.calls[0].opts.headers['Duffel-Version'], 'v2');
    assert.equal(x.id, 'duffel:off_123');
    assert.equal(x.bookable, true);
    assert.deepEqual(x.price, { amount: 412.3, currency: 'USD' });
    assert.equal(x.outbound.durationMinutes, 640);
    assert.equal(x.stops, 1);
    assert.deepEqual(x.outbound.flightNumbers, ['KQ761', 'KQ532']);
    assert.deepEqual(x.baggage, { carryOn: 1, checked: 1 });
    assert.equal(x.note, 'Sold by Kenya Airways');
  });
});

describe('FlightSearch (the robot)', () => {
  const q = parseSearchQuery({ origin: 'JNB', destination: 'LOS', depart: '2027-01-10' }, { now: NOW }).query;
  const fixed = (id, list, extra = {}) => ({ id, name: id, demo: false, search: async () => list, ...extra });

  it('merges sources, converts currency, ranks and reports the cheapest', async () => {
    const s = new FlightSearch({
      providers: [fixed('a', [o('1', 6000, 600, 1)]), fixed('b', [o('2', 300, 500, 0, { currency: 'USD' })])],
      rates: { USD: 18 },
    });
    const r = await s.search(q, { sort: 'cheapest' });
    assert.equal(r.count, 2);
    assert.equal(r.cheapest.price.amount, 5400);           // 300 USD x 18
    assert.deepEqual(r.cheapest.originalPrice, { amount: 300, currency: 'USD' });
    assert.equal(r.demo, false);
    assert.deepEqual(r.warnings, []);
  });
  it('keeps going when one source fails, and says so', async () => {
    const s = new FlightSearch({ providers: [fixed('ok', [o('1', 5000, 600)]), fixed('down', [], { search: async () => { throw new Error('timeout'); } })] });
    const r = await s.search(q);
    assert.equal(r.count, 1);
    assert.match(r.warnings[0], /down did not answer \(timeout\)/);
  });
  it('hides fares it cannot convert instead of showing a wrong currency', async () => {
    const s = new FlightSearch({ providers: [fixed('a', [o('1', 300, 600, 0, { currency: 'GBP' })])] });
    const r = await s.search(q);
    assert.equal(r.count, 0);
    assert.match(r.warnings[0], /FX_RATES/);
  });
  it('caches identical searches for 10 minutes', async () => {
    let calls = 0;
    let clock = 0;
    const s = new FlightSearch({ providers: [fixed('a', [], { search: async () => { calls++; return [o('1', 5000, 600)]; } })], now: () => clock });
    await s.search(q);
    clock = 9 * 60 * 1000;
    assert.equal((await s.search(q)).cached, true);
    clock = 11 * 60 * 1000;
    assert.equal((await s.search(q)).cached, false);
    assert.equal(calls, 2);
  });
  it('flags results as demo when only sample fares are on', async () => {
    const r = await new FlightSearch({ providers: [new MockProvider()] }).search(q);
    assert.equal(r.demo, true);
    assert.ok(r.cheapest.tags.includes('cheapest'));
    assert.equal(r.cheapest.price.amount, Math.min(...r.offers.map(x => x.price.amount)));
  });
});

describe('provider selection from .env', () => {
  const ids = env => buildProviders(env).map(p => p.id);
  it('uses sample fares when no keys are set', () => assert.deepEqual(ids({}), ['mock']));
  it('uses every source that has a key', () => {
    assert.deepEqual(ids({ TRAVELPAYOUTS_TOKEN: 'a', DUFFEL_TOKEN: 'b' }), ['travelpayouts', 'duffel']);
  });
  it('FLIGHT_PROVIDERS narrows the list', () => {
    assert.deepEqual(ids({ TRAVELPAYOUTS_TOKEN: 'a', DUFFEL_TOKEN: 'b', FLIGHT_PROVIDERS: 'duffel' }), ['duffel']);
  });
});
