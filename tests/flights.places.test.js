// Airport and city suggestions for the flight search boxes, with a fake network.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers/setup');
const { createPlaces, setPlaces, cleanTerm, searchBuiltIn, BUILT_IN } = require('../modules/flights/services/places');

const LAGOS = [
  { type: 'airport', code: 'LOS', name: 'Murtala Muhammed International Airport', country_code: 'NG', country_name: 'Nigeria', city_code: 'LOS', city_name: 'Lagos' },
  { type: 'city', code: 'LOS', name: 'Lagos', country_code: 'NG', country_name: 'Nigeria' },
  { type: 'country', code: 'NG', name: 'Nigeria' },
  { type: 'airport', code: 'bad', name: 'Broken' },
];
const reply = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

describe('place suggestions', () => {
  it('accept names, not codes or symbols that could reach the supplier', () => {
    assert.equal(cleanTerm('  Cape   Town '), 'Cape Town');
    assert.equal(cleanTerm('São Paulo'), 'São Paulo');
    assert.equal(cleanTerm('L'), null);
    assert.equal(cleanTerm('lag&os'), null);
    assert.equal(cleanTerm('x'.repeat(41)), null);
  });

  it('map the supplier answer and drop countries and broken entries', async () => {
    const urls = [];
    const p = createPlaces({ fetchImpl: async (url, o) => { urls.push(url); return reply(LAGOS)(url, o); } });
    const r = await p.search('lagos');
    assert.equal(r.source, 'aviasales');
    assert.deepEqual(r.places.map(x => `${x.type}:${x.code}`), ['airport:LOS', 'city:LOS']);
    assert.deepEqual(r.places[1], { type: 'city', code: 'LOS', name: 'Lagos', cityCode: 'LOS', city: 'Lagos', countryCode: 'NG', country: 'Nigeria' });
    assert.match(urls[0], /term=lagos/);
    assert.match(urls[0], /types\[\]=city&types\[\]=airport/);
  });

  it('drop matches that only fit in another language', async () => {
    const p = createPlaces({ fetchImpl: reply([...LAGOS, { type: 'city', code: 'IGT', name: 'Magas', country_name: 'Russia' }]) });
    const r = await p.search('lagos');
    assert.deepEqual(r.places.map(x => x.code), ['LOS', 'LOS']);
    const cape = await createPlaces({ fetchImpl: reply([{ type: 'city', code: 'CPT', name: 'Cape Town', country_name: 'South Africa' }]) }).search('town');
    assert.equal(cape.places[0].code, 'CPT'); // a later word of the name counts
  });

  it('cache an answer for the same term', async () => {
    let calls = 0;
    const p = createPlaces({ fetchImpl: async () => { calls += 1; return reply(LAGOS)(); } });
    await p.search('Lagos');
    const again = await p.search(' lagos ');
    assert.equal(calls, 1);
    assert.equal(again.cached, true);
  });

  it('fall back to the built-in list when the supplier is down, without caching it', async () => {
    let calls = 0;
    const p = createPlaces({ fetchImpl: async () => { calls += 1; return reply({}, 503)(); } });
    const r = await p.search('johann');
    assert.equal(r.source, 'built_in');
    assert.equal(r.places[0].code, 'JNB');
    await p.search('johann');
    assert.equal(calls, 2);
  });

  it('put a typed airport code first in the built-in list', () => {
    assert.equal(searchBuiltIn('cpt')[0].code, 'CPT');
    assert.ok(searchBuiltIn('nigeria').every(x => x.countryCode === 'NG'));
    assert.ok(BUILT_IN.every(x => /^[A-Z]{3}$/.test(x.code) && /^[A-Z]{3}$/.test(x.cityCode) && /^[A-Z]{2}$/.test(x.countryCode)));
  });
});

describe('GET /api/flights/places', () => {
  let app;
  before(async () => {
    setPlaces(createPlaces({ fetchImpl: reply(LAGOS) }));
    app = await startApp();
  });
  after(async () => { setPlaces(null); await app.close(); });

  it('suggest airports and cities without signing in', async () => {
    const r = await app.api('GET', '/api/flights/places?q=lag');
    assert.equal(r.status, 200);
    assert.equal(r.body.places[0].code, 'LOS');
  });

  it('answer an empty list for a term that is too short', async () => {
    const r = await app.api('GET', '/api/flights/places?q=l');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.places, []);
  });
});
