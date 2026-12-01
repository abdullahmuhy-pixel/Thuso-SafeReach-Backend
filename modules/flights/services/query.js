// modules/flights/services/query.js — turns raw request input into a checked
// search query. Pure function: same rules for the search API and price watches.
const { isIsoDate, addDays, daysBetween, todayIso } = require('./time');

const CABINS = ['economy', 'premium_economy', 'business', 'first'];
const IATA = /^[A-Z]{3}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MAX_DAYS_AHEAD = 360;
const MAX_FLEX = 3;

function int(v, def) {
  if (v === undefined || v === null || v === '') return def;
  if (typeof v !== 'string' && typeof v !== 'number') return NaN;
  return /^\d+$/.test(String(v)) ? Number(v) : NaN;
}

function parseSearchQuery(input, { now = new Date(), defaultCurrency = 'ZAR' } = {}) {
  const q = input || {};
  const fail = error => ({ ok: false, error });
  const str = v => (typeof v === 'string' ? v.trim() : '');

  const origin = str(q.origin).toUpperCase();
  const destination = str(q.destination).toUpperCase();
  if (!IATA.test(origin)) return fail('origin must be a 3-letter airport or city code, e.g. JNB');
  if (!IATA.test(destination)) return fail('destination must be a 3-letter airport or city code, e.g. LOS');
  if (origin === destination) return fail('origin and destination must differ');

  const depart = str(q.depart);
  if (!isIsoDate(depart)) return fail('depart must be a date in YYYY-MM-DD format');
  const today = todayIso(now);
  if (depart < today) return fail('depart cannot be in the past');
  if (daysBetween(today, depart) > MAX_DAYS_AHEAD) return fail(`depart must be within ${MAX_DAYS_AHEAD} days`);

  let ret = str(q.return) || null;
  if (ret !== null) {
    if (!isIsoDate(ret)) return fail('return must be a date in YYYY-MM-DD format');
    if (ret < depart) return fail('return cannot be before depart');
  }

  const adults = int(q.adults, 1);
  const children = int(q.children, 0);
  const infants = int(q.infants, 0);
  if (![adults, children, infants].every(Number.isInteger)) return fail('passenger counts must be whole numbers');
  if (adults < 1) return fail('at least one adult is required');
  if (adults + children + infants > 9) return fail('at most 9 passengers per search');
  if (infants > adults) return fail('each infant needs an adult');

  const cabin = str(q.cabin) || 'economy';
  if (!CABINS.includes(cabin)) return fail(`cabin must be one of: ${CABINS.join(', ')}`);

  const flex = int(q.flex, 0);
  if (!Number.isInteger(flex) || flex > MAX_FLEX) return fail(`flex must be 0 to ${MAX_FLEX} days`);

  const maxStopsRaw = q.maxStops === undefined || q.maxStops === '' ? null : int(q.maxStops, null);
  if (maxStopsRaw !== null && (!Number.isInteger(maxStopsRaw) || maxStopsRaw > 2)) return fail('maxStops must be 0, 1 or 2');

  const currency = (str(q.currency) || defaultCurrency).toUpperCase();
  if (!CURRENCY.test(currency)) return fail('currency must be a 3-letter code, e.g. ZAR');

  // Flexible dates never reach into the past.
  const departFrom = [addDays(depart, -flex), today].sort().pop();
  return {
    ok: true,
    query: {
      origin, destination, depart, return: ret, adults, children, infants, cabin, flex,
      maxStops: maxStopsRaw, currency,
      window: {
        departFrom,
        departTo: addDays(depart, flex),
        returnFrom: ret ? addDays(ret, -flex) : null,
        returnTo: ret ? addDays(ret, flex) : null,
      },
    },
  };
}

module.exports = { parseSearchQuery, CABINS, MAX_FLEX };
