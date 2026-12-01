// modules/flights/providers/DuffelProvider.js — live, bookable offers from
// Duffel. These are real airline prices the agency can sell (booking flow is
// the agency module's job; this provider only searches).
//
// Each date costs one offer request, so flexible dates are NOT fanned out
// here: Duffel prices the exact dates and the cheaper cached sources cover
// the flexible window.
//
// .env: DUFFEL_TOKEN (test tokens start duffel_test_)
// Docs: https://duffel.com/docs/api/offer-requests
const { leg, offer, fetchJson } = require('./offer');
const { isoDurationToMinutes } = require('../services/time');

const URL_OFFERS = 'https://api.duffel.com/air/offer_requests?return_offers=true&supplier_timeout=15000';

class DuffelProvider {
  constructor({ token, fetchImpl = globalThis.fetch, maxOffers = 50 } = {}) {
    if (!token) throw new Error('DuffelProvider needs a token');
    this.id = 'duffel';
    this.name = 'Duffel (live airline prices)';
    this.demo = false;
    this.token = token;
    this.fetch = fetchImpl;
    this.maxOffers = maxOffers;
  }

  body(q) {
    const slices = [{ origin: q.origin, destination: q.destination, departure_date: q.depart }];
    if (q.return) slices.push({ origin: q.destination, destination: q.origin, departure_date: q.return });
    const passengers = [
      ...Array(q.adults).fill({ type: 'adult' }),
      ...Array(q.children).fill({ age: 8 }),
      ...Array(q.infants).fill({ type: 'infant_without_seat' }),
    ];
    const data = { slices, passengers, cabin_class: q.cabin };
    if (q.maxStops !== null && q.maxStops !== undefined) data.max_connections = q.maxStops;
    return { data };
  }

  static toLeg(slice) {
    const segs = slice.segments || [];
    const first = segs[0] || {};
    const last = segs[segs.length - 1] || {};
    return leg({
      from: first.origin?.iata_code, to: last.destination?.iata_code,
      departAt: first.departing_at, arriveAt: last.arriving_at,
      durationMinutes: isoDurationToMinutes(slice.duration),
      stops: Math.max(0, segs.length - 1),
      carriers: [...new Set(segs.map(s => s.marketing_carrier?.iata_code).filter(Boolean))],
      flightNumbers: segs.map(s => `${s.marketing_carrier?.iata_code || ''}${s.marketing_carrier_flight_number || ''}`),
    });
  }

  static baggage(o) {
    const bags = o.slices?.[0]?.segments?.[0]?.passengers?.[0]?.baggages || [];
    const count = t => bags.filter(b => b.type === t).reduce((s, b) => s + (b.quantity || 0), 0);
    return bags.length ? { carryOn: count('carry_on'), checked: count('checked') } : null;
  }

  async search(q) {
    const res = await fetchJson(this.fetch, URL_OFFERS, {
      method: 'POST',
      timeoutMs: 25000,
      headers: {
        Authorization: `Bearer ${this.token}`, 'Duffel-Version': 'v2',
        'Content-Type': 'application/json', Accept: 'application/json',
      },
      body: JSON.stringify(this.body(q)),
    });
    const offers = (res?.data?.offers || []).slice(0, this.maxOffers);
    return offers.map(o => offer({
      id: o.id, source: this.id, bookable: true,
      amount: Number(o.total_amount), currency: o.total_currency,
      outbound: DuffelProvider.toLeg(o.slices[0]),
      inbound: o.slices[1] ? DuffelProvider.toLeg(o.slices[1]) : null,
      baggage: DuffelProvider.baggage(o),
      expiresAt: o.expires_at || null,
      note: o.owner?.name ? `Sold by ${o.owner.name}` : null,
    }));
  }
}

module.exports = DuffelProvider;
