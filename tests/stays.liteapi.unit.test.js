// Live hotel prices from LiteAPI, with a fake network.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { LiteApiProvider, occupancies, cheapestOffer, starsFrom } = require('../modules/stays/providers/LiteApiProvider');
const rules = require('../modules/stays/services/rules');

const rate = (amount, extra = {}) => ({ name: 'Deluxe Room', boardName: 'Breakfast included', retailRate: { total: [{ amount, currency: 'NGN' }], taxesAndFees: [{ included: true }] },
  cancellationPolicies: { refundableTag: 'RFN', cancelPolicyInfos: [{ cancelTime: '2027-01-10 12:00:00' }] }, ...extra });

describe('LiteAPI helpers', () => {
  it('spread guests over rooms, one adult per room at least', () => {
    assert.deepEqual(occupancies({ rooms: 1, adults: 2, children: 0 }), [{ adults: 2 }]);
    assert.deepEqual(occupancies({ rooms: 2, adults: 3, children: 1 }), [{ adults: 2, children: [8] }, { adults: 1 }]);
  });
  it('ask for every star rating from the minimum up', () => {
    assert.deepEqual(starsFrom(4), [4, 4.5, 5]);
    assert.deepEqual(starsFrom(3), [3, 3.5, 4, 4.5, 5]);
  });
  it('pick the cheapest room offer, adding up per-room rates', () => {
    const o = cheapestOffer({ hotelId: 'lp1', roomTypes: [
      { offerId: 'a', rates: [rate(300000), rate(300000)] },
      { offerId: 'b', rates: [rate(250000, { cancellationPolicies: { refundableTag: 'NRFN' } }), rate(250000, { cancellationPolicies: { refundableTag: 'NRFN' } })] },
    ] });
    assert.equal(o.amount, 500000);
    assert.equal(o.refundable, false);
    assert.equal(o.cancelUntil, null);
  });
  it('prefer the offer total when LiteAPI gives one', () => {
    const o = cheapestOffer({ hotelId: 'lp1', roomTypes: [{ offerRetailRate: { amount: 451234.5, currency: 'NGN' }, rates: [rate(450000)] }] });
    assert.equal(o.amount, 451234.5);
    assert.equal(o.refundable, true);
    assert.equal(o.cancelUntil, '2027-01-10 12:00:00');
    assert.equal(o.board, 'Breakfast included');
  });
  it('ignore hotels without usable rates', () => {
    assert.equal(cheapestOffer({ hotelId: 'x', roomTypes: [{ rates: [] }] }), null);
    assert.equal(cheapestOffer({ hotelId: 'x' }), null);
  });
});

describe('LiteAPI search', () => {
  function fakeFetch(log) {
    return async (url, opts) => {
      log.push({ url, body: opts.body ? JSON.parse(opts.body) : null, key: opts.headers['X-API-Key'] });
      const json = d => ({ ok: true, status: 200, json: async () => d });
      if (url.includes('/data/places')) return json({ data: [{ placeId: 'P1', displayName: 'Lagos', formattedAddress: 'Nigeria' }] });
      if (url.includes('/hotels/rates')) return json({ data: [
        { hotelId: 'h1', roomTypes: [{ rates: [rate(900000)] }] },
        { hotelId: 'h2', roomTypes: [{ rates: [rate(450000)] }] },
        { hotelId: 'h3', roomTypes: [{ rates: [rate(600000)] }] },
      ], hotels: [{ id: 'h2', name: 'Eko Hotel', main_photo: 'https://img/h2.jpg', address: 'Adetokunbo Ademola St', rating: 8.4 }] });
      if (url.includes('/data/hotel?hotelId=h1')) return json({ data: { id: 'h1', name: 'Federal Palace', starRating: 5, city: 'Lagos' } });
      if (url.includes('/data/hotel?hotelId=h3')) return { ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) };
      return { ok: false, status: 404, json: async () => ({}) };
    };
  }
  const q = { destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15', rooms: 1, adults: 2, children: 0, minStars: null, currency: 'NGN', nationality: 'NG' };

  it('finds the place, prices hotels cheapest first and fills in missing names', async () => {
    const log = [];
    const p = new LiteApiProvider({ apiKey: 'sand_test', fetchImpl: fakeFetch(log) });
    assert.equal(p.sandbox, true);
    const r = await p.search(q);
    assert.equal(r.place.placeId, 'P1');
    assert.deepEqual(r.hotels.map(h => h.id), ['h2', 'h1']); // h3 has no details: left out
    assert.equal(r.hotels[0].name, 'Eko Hotel');
    assert.equal(r.hotels[0].price.amount, 450000);
    assert.equal(r.hotels[0].perNight, 150000); // 3 nights
    assert.equal(r.hotels[1].stars, 5);
    const body = log.find(l => l.url.includes('/hotels/rates')).body;
    assert.deepEqual(body.occupancies, [{ adults: 2 }]);
    assert.equal(body.guestNationality, 'NG');
    assert.equal(body.maxRatesPerHotel, 1);
    assert.ok(log.every(l => l.key === 'sand_test'));
  });

  it('filters by stars and passes a margin', async () => {
    const log = [];
    const p = new LiteApiProvider({ apiKey: 'prod_x', margin: 12, fetchImpl: fakeFetch(log) });
    const r = await p.search({ ...q, minStars: 4 });
    const body = log.find(l => l.url.includes('/hotels/rates')).body;
    assert.deepEqual(body.starRating, [4, 4.5, 5]);
    assert.equal(body.margin, 12);
    assert.ok(r.hotels.every(h => h.stars === null || h.stars >= 4));
  });

  it('looks each destination up once, since place lookups are billed', async () => {
    const log = [];
    const p = new LiteApiProvider({ apiKey: 'sand_test', fetchImpl: fakeFetch(log) });
    await p.search(q); await p.search({ ...q, checkIn: '2027-02-01', checkOut: '2027-02-03' }); await p.search({ ...q, destination: ' lagos ' });
    assert.equal(log.filter(l => l.url.includes('/data/places')).length, 1);
  });

  it('prefers the place in the countries we serve, and offers the others', async () => {
    const places = [
      { placeId: 'MX1', displayName: 'Lagos de Moreno', formattedAddress: 'Jalisco, Mexico' },
      { placeId: 'PT1', displayName: 'Lagos', formattedAddress: 'Portugal' },
      { placeId: 'NG1', displayName: 'Lagos', formattedAddress: 'Lagos, Nigeria' },
    ];
    const log = [];
    const base = fakeFetch(log);
    const f = async (url, opts) => (url.includes('/data/places') ? { ok: true, status: 200, json: async () => ({ data: places }) } : base(url, opts));
    const p = new LiteApiProvider({ apiKey: 'sand_test', fetchImpl: f });
    const r = await p.search({ ...q, nationality: 'ZA' });
    assert.equal(r.place.placeId, 'NG1');
    assert.deepEqual(r.alternatives.map(a => a.placeId), ['MX1', 'PT1']);
    assert.equal(log.find(l => l.url.includes('/hotels/rates')).body.placeId, 'NG1');
    const pt = await p.search({ ...q, placeId: 'PT1' });
    assert.equal(pt.place.placeId, 'PT1');
    assert.equal(log.filter(l => l.url.includes('/hotels/rates')).pop().body.placeId, 'PT1');
    // The traveller's own country comes first.
    assert.equal(p.rankPlaces(places.map(x => ({ placeId: x.placeId, name: x.displayName, address: x.formattedAddress })), 'PT')[0].placeId, 'PT1');
  });

  it('reports supplier errors', async () => {
    const p = new LiteApiProvider({ apiKey: 'bad', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 401, message: 'unauthorized' } }) }) });
    await assert.rejects(p.search(q), /LiteAPI 401: unauthorized/);
  });
});

describe('search and offer rules', () => {
  const T = '2027-01-10';
  it('read a search from a query string', () => {
    const v = rules.validateSearch({ destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15', adults: '2', currency: 'ngn' }, T);
    assert.equal(v.ok, true, v.error);
    assert.deepEqual(v.query, { destination: 'Lagos', placeId: null, checkIn: '2027-01-12', checkOut: '2027-01-15', rooms: 1, adults: 2, children: 0, minStars: null, currency: 'NGN', nationality: 'ZA' });
    assert.equal(rules.validateSearch({ destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15', currency: 'JPY' }, T).ok, false);
    assert.equal(rules.validateSearch({ destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15', nationality: 'Nigeria' }, T).ok, false);
    assert.equal(rules.validateSearch({ destination: 'Lagos', checkIn: '2027-01-15', checkOut: '2027-01-12' }, T).ok, false);
  });
  it('keep a picked hotel with its price in cents', () => {
    const v = rules.validateRequest({ kind: 'hotel', consent: true, destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15',
      offer: { provider: 'liteapi', hotelId: 'lp24373', name: 'Eko Hotel', amount: 450000.5, currency: 'NGN', room: 'Deluxe', board: 'Breakfast', refundable: true } }, T);
    assert.equal(v.ok, true, v.error);
    assert.deepEqual(v.request.offer, { provider: 'liteapi', hotelId: 'lp24373', name: 'Eko Hotel', amountCents: 45000050, currency: 'NGN', room: 'Deluxe', board: 'Breakfast', refundable: true });
    const line = rules.suggestedLine({ kind: 'hotel', summary: v.request.summary, offer: v.request.offer });
    assert.equal(line.unitPrice, '450000.50');
    assert.match(line.description, /^Eko Hotel \(Deluxe, Breakfast\): Hotel in Lagos/);
  });
  it('refuse a broken offer', () => {
    const base = { kind: 'hotel', consent: true, destination: 'Lagos', checkIn: '2027-01-12', checkOut: '2027-01-15' };
    const good = { provider: 'liteapi', hotelId: 'lp1', name: 'X', amount: 100, currency: 'NGN' };
    for (const [offer, msg] of [[{ ...good, provider: 'other' }, /provider/], [{ ...good, hotelId: 'a b' }, /hotelId/], [{ ...good, amount: -1 }, /amount/], [{ ...good, currency: 'XYZ' }, /currency/], [{ ...good, name: '' }, /name/]]) {
      const v = rules.validateRequest({ ...base, offer }, T);
      assert.equal(v.ok, false); assert.match(v.error, msg);
    }
  });
});
