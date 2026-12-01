// modules/flights/providers/TravelpayoutsProvider.js — cheapest known fares
// from the Aviasales Data API (Travelpayouts affiliate network).
//
// What this data is: prices that Aviasales users found in roughly the last 48
// hours, not a live quote. Perfect for "cheapest day/month" and price watches;
// the traveller confirms the live price on the booking link, which carries
// the affiliate marker so the agency earns commission.
//
// .env: TRAVELPAYOUTS_TOKEN, TRAVELPAYOUTS_MARKER
// Docs: https://support.travelpayouts.com/hc/en-us/articles/203956163
const { leg, offer, fetchJson } = require('./offer');
const { monthsIn } = require('../services/time');

const BASE = 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';
const LINK_BASE = 'https://www.aviasales.com';

class TravelpayoutsProvider {
  constructor({ token, marker = '', fetchImpl = globalThis.fetch } = {}) {
    if (!token) throw new Error('TravelpayoutsProvider needs a token');
    this.id = 'travelpayouts';
    this.name = 'Aviasales (recent fares)';
    this.demo = false;
    this.token = token;
    this.marker = marker;
    this.fetch = fetchImpl;
  }

  async request(params) {
    const url = new URL(BASE);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const body = await fetchJson(this.fetch, url.toString(), { headers: { 'X-Access-Token': this.token } });
    if (!body || body.success === false) throw new Error((body && body.error) || 'Travelpayouts request failed');
    return { rows: body.data || [], currency: (body.currency || params.currency).toUpperCase() };
  }

  link(row) {
    if (!row.link) return null;
    const u = new URL(row.link, LINK_BASE);
    if (this.marker) u.searchParams.set('marker', this.marker);
    return u.toString();
  }

  toOffer(row, currency, q) {
    const outbound = leg({
      from: row.origin_airport || row.origin, to: row.destination_airport || row.destination,
      departAt: row.departure_at, durationMinutes: row.duration_to ?? row.duration ?? null,
      stops: row.transfers ?? 0, carriers: row.airline ? [row.airline] : [],
      flightNumbers: row.flight_number ? [`${row.airline || ''}${row.flight_number}`] : [],
    });
    const inbound = row.return_at ? leg({
      from: row.destination_airport || row.destination, to: row.origin_airport || row.origin,
      departAt: row.return_at, durationMinutes: row.duration_back ?? null,
      stops: row.return_transfers ?? 0, carriers: row.airline ? [row.airline] : [],
    }) : null;
    // Data API prices are per adult; scale to the party (children counted as
    // adults, infants at 10%) and say so, since the live price may differ.
    const pax = q.adults + q.children + q.infants * 0.1;
    return offer({
      id: `${row.departure_at}-${row.airline}${row.flight_number || ''}-${row.return_at || ''}`,
      source: this.id, amount: row.price * pax, currency, outbound, inbound,
      deepLink: this.link(row),
      note: 'Recently found fare. Confirm the live price on the booking page.',
    });
  }

  // One request per departure month covers a whole flexible-date window.
  async search(q) {
    const oneWay = !q.return;
    const returnMonths = q.return ? monthsIn(q.window.returnFrom, q.window.returnTo) : [null];
    const out = [];
    for (const dm of monthsIn(q.window.departFrom, q.window.departTo)) {
      for (const rm of returnMonths) {
        const { rows, currency } = await this.request({
          origin: q.origin, destination: q.destination,
          departure_at: q.flex ? dm : q.depart,
          return_at: oneWay ? undefined : (q.flex ? rm : q.return),
          one_way: oneWay, direct: q.maxStops === 0, currency: q.currency.toLowerCase(),
          sorting: 'price', unique: false, limit: 1000, page: 1,
        });
        out.push(...rows.map(r => this.toOffer(r, currency, q)));
      }
    }
    return out;
  }

  async calendar({ origin, destination, month, currency }) {
    const { rows, currency: cur } = await this.request({
      origin, destination, departure_at: month, one_way: true, currency: currency.toLowerCase(),
      sorting: 'price', unique: false, limit: 1000, page: 1,
    });
    const best = new Map();
    for (const r of rows) {
      const d = String(r.departure_at).slice(0, 10);
      if (!best.has(d) || r.price < best.get(d)) best.set(d, r.price);
    }
    return [...best.entries()].sort().map(([date, price]) => ({ date, price, currency: cur }));
  }
}

module.exports = TravelpayoutsProvider;
