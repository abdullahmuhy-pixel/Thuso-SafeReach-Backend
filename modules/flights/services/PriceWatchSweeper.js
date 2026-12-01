// modules/flights/services/PriceWatchSweeper.js — the price robot.
// Every 10 minutes it picks watches that are due, finds today's cheapest fare
// for each, records it, and alerts the traveller when priceRules says so.
// Each watch is re-checked every FLIGHT_WATCH_INTERVAL_HOURS (default 6):
// cached fare data barely moves faster than that, and it keeps API use low.
const { notifyLater } = require('../../../core/push/notify');
const PriceWatchRepository = require('../repositories/PriceWatchRepository');
const PriceAlertRepository = require('../repositories/PriceAlertRepository');
const { getSearch, samplesBlocked } = require('./context');
const { parseSearchQuery } = require('./query');
const { decideAlert, alertText } = require('./priceRules');
const { todayIso, addDays, daysBetween } = require('./time');

const TICK_MS = 10 * 60 * 1000;
const RETRY_AFTER_ERROR_MS = 30 * 60 * 1000;
let timer = null;

function intervalMs(env = process.env) {
  const h = Number(env.FLIGHT_WATCH_INTERVAL_HOURS);
  return (Number.isFinite(h) && h >= 1 ? h : 6) * 3600 * 1000;
}

function watchToQuery(w) {
  return {
    origin: w.origin, destination: w.destination, depart: w.depart, return: w.return || undefined,
    flex: w.flex, adults: w.adults, children: w.children, infants: w.infants, cabin: w.cabin,
    maxStops: w.maxStops === null || w.maxStops === undefined ? undefined : w.maxStops, currency: w.currency,
  };
}

function snapshot(o) {
  if (!o) return null;
  return {
    source: o.source, price: o.price, stops: o.stops, totalDurationMinutes: o.totalDurationMinutes,
    outbound: o.outbound, inbound: o.inbound, deepLink: o.deepLink, note: o.note,
  };
}

async function checkWatch(w, { search = getSearch(), now = new Date() } = {}) {
  const today = todayIso(now);
  const lastDay = addDays(w.depart, w.flex || 0);
  if (lastDay < today) {
    await PriceWatchRepository.update(w._id, { status: 'expired' });
    return { watchId: w._id, expired: true };
  }

  // Depart date passed but the flexible window is still open: search the
  // days that are left.
  const input = watchToQuery(w);
  if (w.depart < today) { input.depart = today; input.flex = daysBetween(today, lastDay); }
  const parsed = parseSearchQuery(input, { now, defaultCurrency: w.currency });
  if (!parsed.ok) {
    await PriceWatchRepository.update(w._id, { nextCheckAt: new Date(now.getTime() + intervalMs()) });
    return { watchId: w._id, error: parsed.error };
  }

  const result = await search.search(parsed.query, { sort: 'cheapest', limit: 1 });
  const cheapest = result.cheapest;
  const price = cheapest ? cheapest.price.amount : null;
  const decision = decideAlert(w, price, now.getTime());

  const isLow = price !== null && (w.lowestPrice === null || w.lowestPrice === undefined || price < w.lowestPrice);
  await PriceWatchRepository.recordCheck(w._id, {
    price, at: now, nextCheckAt: new Date(now.getTime() + intervalMs()),
    ...(isLow ? { lowestPrice: price, lowestAt: now } : {}),
  });

  let alert = null;
  if (decision) {
    alert = await PriceAlertRepository.create({
      userId: w.userId, watchId: w._id, kind: decision.kind, price, currency: w.currency,
      previousLow: decision.previousLow,
      message: alertText(decision.kind, { origin: w.origin, destination: w.destination, price, currency: w.currency,
        previousLow: decision.previousLow, depart: cheapest.outbound.departAt.slice(0, 10) }),
      offer: snapshot(cheapest),
    });
    await PriceWatchRepository.update(w._id, { lastAlertAt: now, lastAlertPrice: price });
    notifyLater([w.userId], { title: `Flight price alert: ${w.origin} to ${w.destination}`, body: alert.message, url: '/app/#/flights/watches', tag: `price-${w._id}` });
  }
  return { watchId: w._id, price, alert };
}

async function sweepOnce(opts = {}) {
  if (!opts.search && samplesBlocked()) return []; // never alert on sample fares in production
  const due = await PriceWatchRepository.findDue(20, opts.now || new Date());
  const results = [];
  for (const w of due) {
    try {
      results.push(await checkWatch(w, opts));
    } catch (err) {
      console.error(`[PriceWatchSweeper] watch ${w._id} failed: ${err.message}`);
      await PriceWatchRepository.update(w._id, { nextCheckAt: new Date(Date.now() + RETRY_AFTER_ERROR_MS) });
      results.push({ watchId: w._id, error: err.message });
    }
  }
  return results;
}

function start() {
  if (timer) return;
  timer = setInterval(() => sweepOnce().catch(e => console.error('[PriceWatchSweeper]', e.message)), TICK_MS);
  console.log('[PriceWatchSweeper] Started — checking due price watches every 10 min');
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { start, stop, sweepOnce, checkWatch, intervalMs, watchToQuery };
