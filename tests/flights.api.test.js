// Flights module over real HTTP: search, calendar, price watches, the price
// robot (sweeper) and the alert inbox. No API keys are set, so the sample
// fare provider answers searches; robot tests swap in fixed prices.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');
const { setSearch } = require('../modules/flights/services/context');
const FlightSearch = require('../modules/flights/services/FlightSearch');
const { sweepOnce } = require('../modules/flights/services/PriceWatchSweeper');
const { leg, offer } = require('../modules/flights/providers/offer');
const { addDays, todayIso } = require('../modules/flights/services/time');

const DEPART = addDays(todayIso(), 30);
const RETURN = addDays(todayIso(), 44);

// A provider whose price we control, to drive the robot.
function fixedPrice() {
  const p = {
    id: 'fixed', name: 'fixed', demo: false, price: 5000,
    async search(q) {
      return [offer({ id: String(p.price), source: 'fixed', amount: p.price, currency: 'ZAR',
        outbound: leg({ from: q.origin, to: q.destination, departAt: `${q.depart}T10:00:00`, durationMinutes: 300, carriers: ['SA'], flightNumbers: ['SA1'] }) })];
    },
  };
  return p;
}

let app;
before(async () => { app = await startApp(); });
after(async () => { setSearch(null); await app.close(); });
beforeEach(() => { fakes.reset(); setSearch(null); });

describe('public search', () => {
  it('lists sources and says when prices are samples', async () => {
    const r = await app.api('GET', '/api/flights/sources');
    assert.equal(r.status, 200);
    assert.equal(r.body.demo, true);
    assert.deepEqual(r.body.sources.map(s => s.id), ['mock']);
  });

  it('finds, ranks and tags fares without signing in', async () => {
    const r = await app.api('GET', `/api/flights/search?origin=jnb&destination=los&depart=${DEPART}&return=${RETURN}&flex=1&sort=cheapest`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.demo, true);
    assert.ok(r.body.count > 0);
    const prices = r.body.offers.map(o => o.price.amount);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
    assert.equal(r.body.cheapest.price.amount, prices[0]);
    for (const tag of ['cheapest', 'fastest', 'best']) assert.equal(r.body.offers.filter(o => o.tags.includes(tag)).length, 1);
    assert.equal(r.body.query.origin, 'JNB');
  });

  it('respects maxStops', async () => {
    const r = await app.api('GET', `/api/flights/search?origin=JNB&destination=LOS&depart=${DEPART}&maxStops=0`);
    assert.equal(r.status, 200);
    assert.ok(r.body.offers.every(o => o.stops === 0));
  });

  it('rejects bad searches with a clear message', async () => {
    const r = await app.api('GET', '/api/flights/search?origin=JNB&destination=JNB&depart=2020-01-01');
    assert.equal(r.status, 400);
    assert.match(r.body.error, /differ/);
  });

  it('gives a cheapest-day calendar for a month', async () => {
    const month = DEPART.slice(0, 7);
    const r = await app.api('GET', `/api/flights/calendar?origin=JNB&destination=CPT&month=${month}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.days.length >= 28);
    assert.equal(r.body.cheapest.price, Math.min(...r.body.days.map(d => d.price)));
    const bad = await app.api('GET', '/api/flights/calendar?origin=JNB&destination=CPT&month=2020-01');
    assert.equal(bad.status, 400);
  });
});

describe('price watches', () => {
  const body = (extra = {}) => ({ origin: 'JNB', destination: 'LOS', depart: DEPART, return: RETURN, targetPrice: 4000, ...extra });

  it('need a signed-in user', async () => {
    assert.equal((await app.api('POST', '/api/flights/watches', { body: body() })).status, 401);
    assert.equal((await app.api('GET', '/api/flights/watches')).status, 401);
  });

  it('are created with an immediate first price check', async () => {
    const p = fixedPrice();
    setSearch(new FlightSearch({ providers: [p], cacheTtlMs: 0 }));
    const { token } = await addUser();
    const r = await app.api('POST', '/api/flights/watches', { token, body: body() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.firstCheck.price, 5000);
    assert.equal(r.body.watch.lowestPrice, 5000);
    assert.equal(r.body.watch.targetPrice, 4000);
    assert.equal(state.priceAlerts.length, 0); // first check only sets the baseline
    const list = await app.api('GET', '/api/flights/watches', { token });
    assert.equal(list.body.watches.length, 1);
    assert.equal(list.body.watches[0].history, undefined); // list stays light
  });

  it('validate input', async () => {
    const { token } = await addUser();
    assert.equal((await app.api('POST', '/api/flights/watches', { token, body: body({ targetPrice: -5 }) })).status, 400);
    assert.equal((await app.api('POST', '/api/flights/watches', { token, body: body({ cabin: 'luxury' }) })).status, 400);
    assert.equal((await app.api('POST', '/api/flights/watches', { token, raw: '[1]' })).status, 400);
  });

  it('are private to their owner', async () => {
    const owner = await addUser();
    const other = await addUser();
    const w = (await app.api('POST', '/api/flights/watches', { token: owner.token, body: body() })).body.watch;
    for (const [m, extra] of [['GET', {}], ['PATCH', { body: { status: 'paused' } }], ['DELETE', {}]]) {
      const r = await app.api(m, `/api/flights/watches/${w._id}`, { token: other.token, ...extra });
      assert.equal(r.status, 404, m);
    }
  });

  it('can be paused, retargeted, resumed and deleted', async () => {
    const { token } = await addUser();
    const w = (await app.api('POST', '/api/flights/watches', { token, body: body() })).body.watch;
    let r = await app.api('PATCH', `/api/flights/watches/${w._id}`, { token, body: { status: 'paused', targetPrice: 3500 } });
    assert.equal(r.status, 200);
    assert.equal(r.body.watch.status, 'paused');
    assert.equal(r.body.watch.targetPrice, 3500);
    r = await app.api('PATCH', `/api/flights/watches/${w._id}`, { token, body: { status: 'expired' } });
    assert.equal(r.status, 400);
    r = await app.api('PATCH', `/api/flights/watches/${w._id}`, { token, body: { status: 'active' } });
    assert.equal(r.body.watch.status, 'active');
    r = await app.api('DELETE', `/api/flights/watches/${w._id}`, { token });
    assert.equal(r.status, 204);
    assert.equal(state.priceWatches.length, 0);
  });

  it('are limited to 10 active per traveller', async () => {
    setSearch(new FlightSearch({ providers: [fixedPrice()], cacheTtlMs: 0 }));
    const { token } = await addUser();
    for (let i = 0; i < 10; i++) {
      assert.equal((await app.api('POST', '/api/flights/watches', { token, body: body() })).status, 201);
    }
    const r = await app.api('POST', '/api/flights/watches', { token, body: body() });
    assert.equal(r.status, 409);
  });
});

describe('the price robot', () => {
  const makeDue = () => state.priceWatches.forEach(w => { w.nextCheckAt = new Date(Date.now() - 1000); });

  it('alerts on a big drop, stays quiet on a small one, and fills the inbox', async () => {
    const p = fixedPrice();
    setSearch(new FlightSearch({ providers: [p], cacheTtlMs: 0 }));
    const { token } = await addUser();
    await app.api('POST', '/api/flights/watches', { token, body: { origin: 'JNB', destination: 'CPT', depart: DEPART } });

    p.price = 4900; makeDue(); await sweepOnce();    // 2% lower: no alert
    assert.equal(state.priceAlerts.length, 0);

    p.price = 4500; makeDue(); await sweepOnce();    // 8.2% below the 4900 low: alert
    assert.equal(state.priceAlerts.length, 1);
    assert.equal(state.priceAlerts[0].kind, 'new_low');
    assert.match(state.priceAlerts[0].message, /new low of ZAR 4 500, 8% below the previous lowest ZAR 4 900/);

    const w = state.priceWatches[0];
    assert.equal(w.lowestPrice, 4500);
    assert.deepEqual(w.history.map(h => h.price), [5000, 4900, 4500]);
    assert.ok(w.nextCheckAt > new Date(Date.now() + 5 * 3600 * 1000)); // next check ~6 h away

    const inbox = await app.api('GET', '/api/flights/alerts?unread=true', { token });
    assert.equal(inbox.body.alerts.length, 1);
    const read = await app.api('PATCH', `/api/flights/alerts/${inbox.body.alerts[0]._id}/read`, { token });
    assert.equal(read.body.alert.read, true);
    assert.equal((await app.api('GET', '/api/flights/alerts?unread=true', { token })).body.alerts.length, 0);
  });

  it('alerts when the target is reached', async () => {
    const p = fixedPrice();
    setSearch(new FlightSearch({ providers: [p], cacheTtlMs: 0 }));
    const { token } = await addUser();
    await app.api('POST', '/api/flights/watches', { token, body: { origin: 'JNB', destination: 'LOS', depart: DEPART, targetPrice: 4950 } });
    p.price = 4950; makeDue(); await sweepOnce();
    assert.equal(state.priceAlerts.length, 1);
    assert.equal(state.priceAlerts[0].kind, 'target_reached');
  });

  it('expires watches whose travel dates have passed', async () => {
    const { user } = await addUser();
    state.priceWatches.push({ _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', userId: user._id, origin: 'JNB', destination: 'LOS',
      depart: addDays(todayIso(), -5), return: null, flex: 2, adults: 1, children: 0, infants: 0, cabin: 'economy',
      maxStops: null, currency: 'ZAR', status: 'active', nextCheckAt: new Date(0), lowestPrice: null, history: [] });
    const [res] = await sweepOnce();
    assert.equal(res.expired, true);
    assert.equal(state.priceWatches[0].status, 'expired');
  });

  it('keeps checking the days left in a flexible window', async () => {
    const p = fixedPrice();
    setSearch(new FlightSearch({ providers: [p], cacheTtlMs: 0 }));
    const { user } = await addUser();
    state.priceWatches.push({ _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', userId: user._id, origin: 'JNB', destination: 'LOS',
      depart: addDays(todayIso(), -1), return: null, flex: 3, adults: 1, children: 0, infants: 0, cabin: 'economy',
      maxStops: null, currency: 'ZAR', status: 'active', nextCheckAt: new Date(0), lowestPrice: null, history: [] });
    const [res] = await sweepOnce();
    assert.equal(res.price, 5000);
  });
});

describe('platform', () => {
  it('lists flights as an enabled module', async () => {
    const r = await app.api('GET', '/api/platform');
    assert.ok(r.body.modules.some(m => m.id === 'flights'));
  });
});
