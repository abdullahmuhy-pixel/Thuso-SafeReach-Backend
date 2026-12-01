// modules/flights/providers/MockProvider.js — realistic sample fares with no
// API key, for development, demos and tests. Results are deterministic: the
// same route and date always give the same prices. Every offer is labelled
// as sample data so it can never be mistaken for a real fare.
const { leg, offer } = require('./offer');
const { dateRange } = require('../services/time');

const CARRIERS = ['SA', 'KQ', 'ET', 'QR', 'EK', 'FA', 'P4', 'W3', 'TK', 'AF'];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let x = seed || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; };
}

const pad = n => String(n).padStart(2, '0');
function at(date, minutes) {
  const d = new Date(Date.parse(date + 'T00:00:00Z') + minutes * 60000);
  return `${d.toISOString().slice(0, 10)}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;
}

function makeLeg(r, from, to, date, baseMinutes) {
  const stops = r() < 0.35 ? 0 : r() < 0.8 ? 1 : 2;
  const carrier = CARRIERS[Math.floor(r() * CARRIERS.length)];
  const dep = 300 + Math.floor(r() * 16) * 60; // 05:00 - 20:00
  const dur = baseMinutes + stops * (90 + Math.floor(r() * 180));
  const flightNumbers = Array.from({ length: stops + 1 }, () => `${carrier}${100 + Math.floor(r() * 899)}`);
  return leg({ from, to, departAt: at(date, dep), arriveAt: at(date, dep + dur), durationMinutes: dur, stops,
    carriers: [carrier], flightNumbers });
}

class MockProvider {
  constructor() { this.id = 'mock'; this.name = 'Sample fares'; this.demo = true; }

  async search(q) {
    const routeSeed = hash(`${q.origin}-${q.destination}`);
    const base = 2500 + (routeSeed % 9000);               // route base fare in ZAR
    const baseMinutes = 120 + (routeSeed % 540);           // non-stop time, 2h - 11h
    const tripDays = q.return ? Math.round((Date.parse(q.return) - Date.parse(q.depart)) / 86400000) : null;
    const pax = q.adults + q.children + q.infants * 0.1;
    const cabinFactor = { economy: 1, premium_economy: 1.6, business: 3.2, first: 5 }[q.cabin];
    const out = [];
    for (const d of dateRange(q.window.departFrom, q.window.departTo)) {
      const r = rng(hash(`${q.origin}${q.destination}${d}${q.return ? 'R' : 'O'}${q.cabin}`));
      const n = 4 + Math.floor(r() * 4);
      for (let i = 0; i < n; i++) {
        const outbound = makeLeg(r, q.origin, q.destination, d, baseMinutes);
        let inbound = null;
        if (tripDays !== null) {
          const rd = new Date(Date.parse(d) + tripDays * 86400000).toISOString().slice(0, 10);
          inbound = makeLeg(r, q.destination, q.origin, rd, baseMinutes);
        }
        const stopDiscount = 1 - 0.12 * outbound.stops;
        const amount = base * (inbound ? 1.75 : 1) * (0.7 + r() * 0.8) * stopDiscount * cabinFactor * pax;
        out.push(offer({
          id: `${d}-${i}`, source: this.id, amount: Math.round(amount), currency: 'ZAR',
          outbound, inbound, note: 'Sample fare for testing. Not a real price.',
          baggage: { carryOn: 1, checked: r() < 0.6 ? 1 : 0 },
        }));
      }
    }
    return out;
  }

  // Cheapest sample fare per day of a month.
  async calendar({ origin, destination, month, cabin = 'economy' }) {
    const days = [];
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let i = 1; i <= last; i++) {
      const d = `${month}-${pad(i)}`;
      const offers = await this.search({ origin, destination, depart: d, return: null, adults: 1, children: 0,
        infants: 0, cabin, window: { departFrom: d, departTo: d } });
      days.push({ date: d, price: Math.min(...offers.map(o => o.price.amount)), currency: 'ZAR' });
    }
    return days;
  }
}

module.exports = MockProvider;
