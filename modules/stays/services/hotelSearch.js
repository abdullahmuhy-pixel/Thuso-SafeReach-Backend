// modules/stays/services/hotelSearch.js — live hotel prices, when a supplier
// key is set. Results are cached for ten minutes per identical search so a
// traveller paging back and forth does not cost a new supplier call.
const { LiteApiProvider } = require('../providers/LiteApiProvider');
const { commission } = require('../../../core/settings/commission');

const TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
let provider;
const cache = new Map();

function getProvider(env = process.env) {
  if (provider !== undefined) return provider;
  const margin = env.LITEAPI_MARGIN === undefined || env.LITEAPI_MARGIN === '' ? null : Number(env.LITEAPI_MARGIN);
  provider = env.LITEAPI_KEY ? new LiteApiProvider({ apiKey: env.LITEAPI_KEY, margin: Number.isFinite(margin) ? margin : null }) : null;
  return provider;
}
// Tests swap in a fake supplier.
function setProvider(p) { provider = p; cache.clear(); }

async function searchHotels(q, now = Date.now()) {
  const p = getProvider();
  if (!p) return null;
  p.margin = await commission('hotels'); // your percentage, included in every price shown
  const key = JSON.stringify({ ...q, margin: p.margin });
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return { ...hit.result, cached: true };
  const out = await p.search(q);
  const result = { source: p.name, sandbox: !!p.sandbox, place: out.place, alternatives: out.alternatives || [], hotels: out.hotels, searchedAt: new Date(now).toISOString(), cached: false };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: now, result });
  return result;
}

// A sandbox key gives test prices and test bookings: fine while building,
// never for real travellers (NODE_ENV=production) unless switched on.
const testPricesAllowed = (env = process.env) => env.NODE_ENV !== 'production' || env.ALLOW_TEST_HOTEL_BOOKINGS === 'on';

// The live price of one offer, for an automatic quote. null when no supplier
// is set or the hotel no longer has a room for these dates.
async function priceFor(request, nationality) {
  const p = getProvider();
  if (!p || typeof p.rateFor !== 'function' || !request.offer || !request.hotel) return null;
  if (p.sandbox && !testPricesAllowed()) return null; // never quote test prices to real travellers
  p.margin = await commission('hotels');
  const h = request.hotel;
  return p.rateFor({ hotelId: request.offer.hotelId, checkIn: h.checkIn, checkOut: h.checkOut, rooms: h.rooms || 1, adults: h.adults || 1,
    children: h.children || 0, currency: request.offer.currency, nationality });
}

module.exports = { searchHotels, getProvider, setProvider, priceFor, testPricesAllowed };
