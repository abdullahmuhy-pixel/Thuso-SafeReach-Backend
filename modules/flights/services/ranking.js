// modules/flights/services/ranking.js — merge offers from several sources,
// drop duplicates, apply filters and tag cheapest / fastest / best.
//
// "Best" balances money and time the way most travellers do: price counts
// most, a long journey and each extra stop cost something.
//   score = price / cheapest + 0.5 * (duration / quickest) + 0.15 * stops
// Lowest score wins.
const W_DURATION = 0.5;
const W_STOP = 0.15;

function dedupeKey(o) {
  const leg = l => (l ? `${l.flightNumbers.join('+') || l.carriers.join('+')}@${l.departAt}` : '-');
  return `${leg(o.outbound)}|${leg(o.inbound)}`;
}

// Same flight from two sources: keep the cheaper and remember both sources.
function dedupe(offers) {
  const byKey = new Map();
  for (const o of offers) {
    const k = dedupeKey(o);
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, { ...o, sources: [o.source] }); continue; }
    const sources = [...new Set([...prev.sources, o.source])];
    byKey.set(k, o.price.amount < prev.price.amount ? { ...o, sources } : { ...prev, sources });
  }
  return [...byKey.values()];
}

function applyFilters(offers, { maxStops = null, window } = {}) {
  return offers.filter(o => {
    if (maxStops !== null && o.stops > maxStops) return false;
    if (window) {
      const d = o.outbound.departAt.slice(0, 10);
      if (d < window.departFrom || d > window.departTo) return false;
      if (window.returnFrom && o.inbound) {
        const r = o.inbound.departAt.slice(0, 10);
        if (r < window.returnFrom || r > window.returnTo) return false;
      }
    }
    return true;
  });
}

function score(o, cheapest, quickest) {
  return o.price.amount / cheapest + W_DURATION * (o.totalDurationMinutes / quickest) + W_STOP * o.stops;
}

// Returns offers sorted by `sort` with tags added. Input offers must already
// share one currency.
function rank(offers, sort = 'best') {
  if (offers.length === 0) return [];
  const cheapest = Math.min(...offers.map(o => o.price.amount));
  const durations = offers.map(o => o.totalDurationMinutes).filter(d => d > 0);
  const quickest = durations.length ? Math.min(...durations) : 1;
  const scored = offers.map(o => ({
    ...o,
    score: Math.round(score(o, cheapest, quickest || 1) * 1000) / 1000,
    tags: [],
  }));
  const pick = (cmp) => scored.reduce((a, b) => (cmp(b, a) < 0 ? b : a));
  pick((a, b) => a.price.amount - b.price.amount || a.totalDurationMinutes - b.totalDurationMinutes).tags.push('cheapest');
  pick((a, b) => a.totalDurationMinutes - b.totalDurationMinutes || a.price.amount - b.price.amount).tags.push('fastest');
  pick((a, b) => a.score - b.score || a.price.amount - b.price.amount).tags.push('best');

  const order = {
    cheapest: (a, b) => a.price.amount - b.price.amount || a.score - b.score,
    fastest: (a, b) => a.totalDurationMinutes - b.totalDurationMinutes || a.price.amount - b.price.amount,
    best: (a, b) => a.score - b.score || a.price.amount - b.price.amount,
  }[sort] || ((a, b) => a.score - b.score);
  return scored.sort(order);
}

module.exports = { dedupe, dedupeKey, applyFilters, rank, score, W_DURATION, W_STOP };
