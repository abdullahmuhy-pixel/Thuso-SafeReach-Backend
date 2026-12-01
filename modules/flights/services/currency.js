// modules/flights/services/currency.js — converts provider prices into the
// traveller's currency. Rates come from FX_RATES in .env as JSON: how many
// units of the brand currency one unit of each foreign currency buys, e.g.
// FX_RATES={"USD":18.1,"EUR":19.6,"GBP":23.0,"NGN":0.0118}
// No silent guessing: if a rate is missing the price is reported as
// unconvertible instead of being shown in the wrong currency.
function parseRates(json) {
  if (!json) return {};
  try {
    const raw = JSON.parse(json);
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (/^[A-Z]{3}$/.test(k) && typeof v === 'number' && v > 0) out[k] = v;
    }
    return out;
  } catch { return {}; }
}

// rates are relative to `base` (the brand currency).
function convert(amount, from, to, { base, rates }) {
  if (from === to) return round2(amount);
  const toBase = from === base ? 1 : rates[from];
  const fromBase = to === base ? 1 : (rates[to] ? 1 / rates[to] : undefined);
  if (!toBase || !fromBase) return null;
  return round2(amount * toBase * fromBase);
}

const round2 = n => Math.round(n * 100) / 100;

module.exports = { parseRates, convert };
