// modules/flights/services/FlightSearch.js — the search robot.
// Asks every enabled fare source at once, keeps whatever answers in time,
// converts to one currency, removes duplicates, filters and ranks.
// A short in-memory cache stops repeated searches from burning API quota.
const { parseRates, convert } = require('./currency');
const { dedupe, applyFilters, rank } = require('./ranking');

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

class FlightSearch {
  constructor({ providers, baseCurrency = 'ZAR', rates = {}, now = () => Date.now(), cacheTtlMs = CACHE_TTL_MS }) {
    this.providers = providers;
    this.baseCurrency = baseCurrency;
    this.rates = rates;
    this.now = now;
    this.cacheTtlMs = cacheTtlMs;
    this.cache = new Map();
  }

  static fromEnv(env, providers) {
    return new FlightSearch({ providers, baseCurrency: env.BRAND_CURRENCY || 'ZAR', rates: parseRates(env.FX_RATES) });
  }

  get demo() { return this.providers.every(p => p.demo); }

  sources() { return this.providers.map(p => ({ id: p.id, name: p.name, demo: !!p.demo })); }

  cacheKey(q, sort) {
    const { window, ...rest } = q;
    return JSON.stringify({ ...rest, sort });
  }

  async search(q, { sort = 'best', limit = 50 } = {}) {
    const key = this.cacheKey(q, sort);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheTtlMs) return { ...hit.result, cached: true };

    const settled = await Promise.allSettled(this.providers.map(p => p.search(q)));
    const warnings = [];
    let offers = [];
    settled.forEach((s, i) => {
      const p = this.providers[i];
      if (s.status === 'fulfilled') offers.push(...s.value);
      else warnings.push(`${p.name} did not answer (${s.reason && s.reason.message}).`);
    });

    // One currency for comparison; never show a price in a currency it isn't in.
    let dropped = 0;
    offers = offers.flatMap(o => {
      const amount = convert(o.price.amount, o.price.currency, q.currency, { base: this.baseCurrency, rates: this.rates });
      if (amount === null) { dropped++; return []; }
      return [{ ...o, price: { amount, currency: q.currency }, originalPrice: o.price.currency === q.currency ? null : o.price }];
    });
    if (dropped) warnings.push(`${dropped} fare(s) hidden: no exchange rate set for their currency (FX_RATES).`);

    const ranked = rank(applyFilters(dedupe(offers), { maxStops: q.maxStops, window: q.window }), sort);
    const result = {
      query: q,
      demo: this.demo,
      sources: this.sources(),
      count: ranked.length,
      offers: ranked.slice(0, limit),
      cheapest: ranked.find(o => o.tags.includes('cheapest')) || null,
      warnings,
      searchedAt: new Date(this.now()).toISOString(),
      cached: false,
    };
    if (this.cacheTtlMs > 0 && (ranked.length || warnings.length === 0)) {
      if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key, { at: this.now(), result });
    }
    return result;
  }

  // Cheapest fare per day for a month, from the first source that supports it.
  async calendar({ origin, destination, month, currency }) {
    for (const p of this.providers) {
      if (typeof p.calendar !== 'function') continue;
      try {
        const days = await p.calendar({ origin, destination, month, currency });
        const converted = days.flatMap(d => {
          const price = convert(d.price, d.currency, currency, { base: this.baseCurrency, rates: this.rates });
          return price === null ? [] : [{ date: d.date, price, currency }];
        });
        const cheapest = converted.reduce((a, b) => (a && a.price <= b.price ? a : b), null);
        return { source: p.id, demo: !!p.demo, days: converted, cheapest };
      } catch (e) { /* try the next source */ }
    }
    return { source: null, demo: this.demo, days: [], cheapest: null };
  }
}

module.exports = FlightSearch;
