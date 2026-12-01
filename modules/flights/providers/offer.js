// modules/flights/providers/offer.js — the one shape every fare source is
// turned into, so search, ranking, watches and the app never care where a
// price came from.
//
// Offer {
//   id, source, bookable,            bookable: can the agency book it directly (Duffel)
//   price: { amount, currency },     total for all passengers
//   outbound: Leg, inbound: Leg|null,
//   totalDurationMinutes, stops,     stops = most stops on any leg
//   baggage: { carryOn, checked } | null,
//   deepLink, expiresAt, note
// }
// Leg { from, to, departAt, arriveAt, durationMinutes, stops, carriers[], flightNumbers[] }
function leg({ from, to, departAt, arriveAt = null, durationMinutes = null, stops = 0, carriers = [], flightNumbers = [] }) {
  return { from, to, departAt, arriveAt, durationMinutes, stops, carriers, flightNumbers };
}

function offer({ id, source, bookable = false, amount, currency, outbound, inbound = null,
  baggage = null, deepLink = null, expiresAt = null, note = null }) {
  const legs = [outbound, inbound].filter(Boolean);
  return {
    id: `${source}:${id}`,
    source,
    bookable,
    price: { amount: Math.round(Number(amount) * 100) / 100, currency },
    outbound,
    inbound,
    totalDurationMinutes: legs.reduce((s, l) => s + (l.durationMinutes || 0), 0),
    stops: Math.max(...legs.map(l => l.stops || 0)),
    baggage,
    deepLink,
    expiresAt,
    note,
  };
}

// fetch with a hard timeout so one slow supplier never stalls a search.
async function fetchJson(fetchImpl, url, { timeoutMs = 12000, ...opts } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...opts, signal: ctrl.signal });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return body;
  } finally {
    clearTimeout(t);
  }
}

module.exports = { leg, offer, fetchJson };
