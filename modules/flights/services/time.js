// modules/flights/services/time.js — date helpers on plain YYYY-MM-DD strings.
// Flight dates are local calendar days, so they are handled as strings, never
// as Date objects in a server time zone (that is how off-by-one-day bugs start).
const DAY_MS = 86400000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(s) {
  if (typeof s !== 'string' || !ISO_DATE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const toUtc = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const fromUtc = ms => new Date(ms).toISOString().slice(0, 10);

function addDays(s, n) { return fromUtc(toUtc(s) + n * DAY_MS); }
function daysBetween(a, b) { return Math.round((toUtc(b) - toUtc(a)) / DAY_MS); }
function todayIso(now = new Date()) { return now.toISOString().slice(0, 10); }

// Every day from `from` to `to` inclusive.
function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// Distinct YYYY-MM months touched by a date window.
function monthsIn(from, to) {
  return [...new Set(dateRange(from, to).map(d => d.slice(0, 7)))];
}

// 'PT10H5M', 'P1DT2H30M' -> minutes (Duffel and other ISO 8601 durations).
function isoDurationToMinutes(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(s || '');
  if (!m) return null;
  return (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
}

module.exports = { isIsoDate, addDays, daysBetween, todayIso, dateRange, monthsIn, isoDurationToMinutes };
