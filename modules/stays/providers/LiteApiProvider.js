// modules/stays/providers/LiteApiProvider.js — live hotel prices from LiteAPI
// (Nuitee). Server-side only: the key never reaches the app.
//   LITEAPI_KEY   sand_... (test prices) or prod_... (real prices)
//   LITEAPI_MARGIN  optional markup percentage on top of LiteAPI's rates
// Docs: https://docs.liteapi.travel (search places -> rates -> hotel details).
const BASE = 'https://api.liteapi.travel/v3.0';
const BOOK = 'https://book.liteapi.travel/v3.0'; // prebook and book
const DETAIL_LIMIT = 15;       // hotels we look up names and photos for, when rates come back without them
const RESULT_LIMIT = 30;

class LiteApiProvider {
  constructor({ apiKey, margin = null, fetchImpl = globalThis.fetch, timeoutMs = 15000, preferredCountries = ['NG', 'ZA', 'GB', 'ES'] } = {}) {
    this.apiKey = apiKey;
    this.margin = Number.isFinite(margin) ? margin : null;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.id = 'liteapi';
    this.name = 'LiteAPI';
    this.sandbox = /^sand/.test(apiKey || '');
    this.places = new Map();
    this.preferredCountries = preferredCountries;
  }

  async call(path, { method = 'GET', body, base = BASE } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetch(base + path, {
        method, signal: ctrl.signal,
        headers: { 'X-API-Key': this.apiKey, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 204) return { data: [] };
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json && json.error && (json.error.message || json.error.description);
        const err = new Error(`LiteAPI ${res.status}${msg ? ': ' + msg : ''}`);
        err.status = res.status;
        throw err;
      }
      return json;
    } finally { clearTimeout(timer); }
  }

  // Place lookups are billed per call (about $0.01) and a city's place ID does
  // not change, so each destination is looked up once per server start.
  async findPlaces(text) {
    const key = text.trim().toLowerCase();
    if (this.places.has(key)) return this.places.get(key);
    const r = await this.call('/data/places?textQuery=' + encodeURIComponent(text));
    const list = (r.data || []).filter(p => p && p.placeId).slice(0, 6)
      .map(p => ({ placeId: p.placeId, name: p.displayName, address: p.formattedAddress || null }));
    if (this.places.size >= 2000) this.places.delete(this.places.keys().next().value);
    this.places.set(key, list);
    return list;
  }

  // "Lagos" matches Lagos, Nigeria and Lagos de Moreno, Mexico: prefer the
  // traveller's own country, then the countries the business serves.
  rankPlaces(list, nationality) {
    const prefer = [nationality, ...this.preferredCountries].filter(Boolean);
    const score = p => {
      const where = `${p.address || ''} ${p.name || ''}`.toLowerCase();
      const i = prefer.findIndex(code => (COUNTRY_NAMES[code] || []).some(n => where.includes(n)));
      return i === -1 ? prefer.length : i;
    };
    return list.map((p, i) => ({ p, i, s: score(p) })).sort((a, b) => a.s - b.s || a.i - b.i).map(x => x.p);
  }

  // q: { destination, checkIn, checkOut, rooms, adults, children, minStars, currency, nationality }
  async search(q) {
    const found = this.rankPlaces(await this.findPlaces(q.destination), q.nationality);
    const place = (q.placeId && found.find(p => p.placeId === q.placeId)) || found[0] || null;
    const alternatives = found.filter(p => p !== place).slice(0, 4);
    if (!place) return { place: null, alternatives: [], hotels: [] };
    const body = {
      placeId: place.placeId, checkin: q.checkIn, checkout: q.checkOut, occupancies: occupancies(q),
      currency: q.currency, guestNationality: q.nationality, maxRatesPerHotel: 1, includeHotelData: true,
      limit: 100, timeout: 8,
    };
    if (q.minStars) body.starRating = starsFrom(q.minStars);
    if (this.margin !== null) body.margin = this.margin;
    const r = await this.call('/hotels/rates', { method: 'POST', body });
    const info = new Map((r.hotels || []).map(h => [h.id, h]));
    let offers = (r.data || []).map(cheapestOffer).filter(Boolean).sort((a, b) => a.amount - b.amount);

    // Rates for a place can come back without names and photos: look up the cheapest ones.
    const missing = offers.slice(0, DETAIL_LIMIT).filter(o => !info.has(o.hotelId));
    await Promise.all(missing.map(async o => {
      try { const d = await this.call(`/data/hotel?hotelId=${encodeURIComponent(o.hotelId)}&timeout=4`); if (d && d.data) info.set(o.hotelId, d.data); } catch { /* list it without details */ }
    }));
    offers = offers.filter(o => info.has(o.hotelId));
    const nights = nightsBetween(q.checkIn, q.checkOut);
    const hotels = offers.slice(0, RESULT_LIMIT).map(o => {
      const h = info.get(o.hotelId) || {};
      const stars = num(h.starRating ?? h.stars);
      return {
        id: o.hotelId, name: h.name || 'Hotel', address: [h.address, h.city].filter(Boolean).join(', ') || null,
        stars, rating: num(h.rating), photo: h.main_photo || (h.hotelImages && h.hotelImages[0] && h.hotelImages[0].url) || null,
        price: { amount: o.amount, currency: o.currency }, perNight: nights > 0 ? Math.round((o.amount / nights) * 100) / 100 : null,
        room: o.room, board: o.board, refundable: o.refundable, freeCancelUntil: o.cancelUntil, taxesIncluded: o.taxesIncluded,
      };
    }).filter(hh => !q.minStars || hh.stars === null || hh.stars >= q.minStars);
    return { place, alternatives, hotels };
  }

  // Today's price for one hotel and stay, checked on the server before a
  // quote is made (the price a traveller sends is never trusted).
  // q: { hotelId, checkIn, checkOut, rooms, adults, children, currency, nationality }
  async rateFor(q) {
    const body = {
      hotelIds: [q.hotelId], checkin: q.checkIn, checkout: q.checkOut, occupancies: occupancies(q),
      currency: q.currency, guestNationality: q.nationality, maxRatesPerHotel: 1, timeout: 8,
    };
    if (this.margin !== null) body.margin = this.margin;
    const r = await this.call('/hotels/rates', { method: 'POST', body });
    const row = (r.data || []).find(h => h.hotelId === q.hotelId) || (r.data || [])[0];
    return row ? cheapestOffer(row) : null;
  }

  // Booking: hold the offer at its current price, then confirm it. Payment is
  // taken from the agency's account with LiteAPI (ACC_CREDIT_CARD); in the
  // sandbox nothing is charged.
  // usePaymentSdk: the traveller pays LiteAPI by card in the app (LiteAPI's
  // payment form); the answer then carries secretKey and transactionId.
  async prebook(offerId, { usePaymentSdk = false } = {}) {
    const r = await this.call('/rates/prebook', { method: 'POST', base: BOOK, body: { offerId, usePaymentSdk } });
    const d = r.data || {};
    if (!d.prebookId) throw new Error('LiteAPI prebook: no prebookId');
    const refundable = ((d.roomTypes || [])[0] || {}).rates && ((d.roomTypes[0].rates[0] || {}).cancellationPolicies || {}).refundableTag === 'RFN';
    return { prebookId: d.prebookId, price: Number(d.price), currency: d.currency, priceDifferencePercent: Number(d.priceDifferencePercent) || 0,
      secretKey: d.secretKey || null, transactionId: d.transactionId || null, refundable: !!refundable };
  }

  // payment: { method: 'TRANSACTION_ID', transactionId } after the traveller
  // paid by card, or the agency's own card on the LiteAPI account.
  async book({ prebookId, holder, guests, clientReference, payment = { method: 'ACC_CREDIT_CARD' } }) {
    const r = await this.call('/rates/book', { method: 'POST', base: BOOK, body: { prebookId, clientReference, holder, guests, payment } });
    const d = r.data || {};
    return { bookingId: d.bookingId || null, status: d.status || null, hotelConfirmationCode: d.hotelConfirmationCode || null, price: Number(d.price), currency: d.currency, sandbox: !!r.sandbox };
  }
}

// Spread the guests over the rooms: every room gets at least one adult.
function occupancies({ rooms = 1, adults = 1, children = 0 }) {
  const list = Array.from({ length: rooms }, () => ({ adults: 0, children: [] }));
  for (let i = 0; i < adults; i++) list[i % rooms].adults++;
  for (let i = 0; i < children; i++) list[i % rooms].children.push(8); // ages are asked by the agent when booking
  return list.map(o => (o.children.length ? o : { adults: o.adults }));
}

// The cheapest room offer for one hotel. An offer (room type) can hold one rate
// per room; its price is the offer total if given, else the sum of its rates.
function cheapestOffer(h) {
  let best = null;
  for (const rt of h.roomTypes || []) {
    const rates = rt.rates || [];
    if (!rates.length) continue;
    const totals = rates.map(r => r.retailRate && r.retailRate.total && r.retailRate.total[0]).filter(Boolean);
    if (!totals.length) continue;
    const amount = rt.offerRetailRate && Number.isFinite(rt.offerRetailRate.amount) ? rt.offerRetailRate.amount : totals.reduce((s, t) => s + t.amount, 0);
    const currency = (rt.offerRetailRate && rt.offerRetailRate.currency) || totals[0].currency;
    if (!Number.isFinite(amount)) continue;
    if (!best || amount < best.amount) {
      const r0 = rates[0];
      const cp = r0.cancellationPolicies || {};
      const until = (cp.cancelPolicyInfos || []).map(c => c.cancelTime).filter(Boolean).sort()[0] || null;
      best = {
        hotelId: h.hotelId, offerId: rt.offerId || null, amount: Math.round(amount * 100) / 100, currency, room: r0.name || null, board: r0.boardName || null,
        refundable: cp.refundableTag === 'RFN', cancelUntil: cp.refundableTag === 'RFN' ? until : null,
        taxesIncluded: !(r0.retailRate.taxesAndFees || []).some(t => t && t.included === false),
      };
    }
  }
  return best;
}

// How countries appear in LiteAPI place addresses, for ranking places.
const COUNTRY_NAMES = {
  NG: ['nigeria'], ZA: ['south africa'], GB: ['united kingdom', ' uk', 'england', 'scotland', 'wales'], ES: ['spain', 'españa'],
  GH: ['ghana'], KE: ['kenya'], US: ['united states', ' usa'], FR: ['france'], DE: ['germany'], PT: ['portugal'],
  AE: ['united arab emirates', ' uae'], IN: ['india'], CN: ['china'], EG: ['egypt'], MA: ['morocco'], CA: ['canada'],
};

// 4 -> [4, 4.5, 5]: LiteAPI matches star ratings exactly, to the half star.
function starsFrom(min) { const out = []; for (let v = min; v <= 5; v += 0.5) out.push(v); return out; }

const num = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const nightsBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

module.exports = { LiteApiProvider, occupancies, cheapestOffer, starsFrom };
