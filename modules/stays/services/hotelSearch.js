// modules/stays/services/hotelSearch.js — live hotel prices, when a supplier
// key is set. Results are cached for ten minutes per identical search so a
// traveller paging back and forth does not cost a new supplier call.
const { LiteApiProvider } = require('../providers/LiteApiProvider');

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
  const key = JSON.stringify(q);
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return { ...hit.result, cached: true };
  const out = await p.search(q);
  const result = { source: p.name, sandbox: !!p.sandbox, place: out.place, alternatives: out.alternatives || [], hotels: out.hotels, searchedAt: new Date(now).toISOString(), cached: false };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: now, result });
  return result;
}

module.exports = { searchHotels, getProvider, setProvider };
