// modules/flights/services/priceRules.js — when does a price watch alert?
// Pure function so every rule is unit-tested with real numbers.
//
//   target_reached  price is at or below the traveller's target, and either
//                   no alert was sent yet or the price fell another 2% since
//   new_low         price is at least 5% below the lowest price seen before
//                   (the first check only sets the baseline)
//   Cooldown: after an alert, stay quiet for 12 hours unless the price fell
//   at least another 5% below the price in that alert.
const NEW_LOW_DROP = 0.05;
const TARGET_REPEAT_DROP = 0.02;
const COOLDOWN_MS = 12 * 3600 * 1000;
const COOLDOWN_BREAK_DROP = 0.05;

function decideAlert(watch, price, now = Date.now()) {
  if (price === null || price === undefined || !Number.isFinite(price)) return null;
  const { targetPrice = null, lowestPrice = null, lastAlertPrice = null, lastAlertAt = null } = watch;

  const inCooldown = lastAlertAt && now - new Date(lastAlertAt).getTime() < COOLDOWN_MS;
  if (inCooldown && !(lastAlertPrice !== null && price <= lastAlertPrice * (1 - COOLDOWN_BREAK_DROP))) return null;

  if (targetPrice !== null && price <= targetPrice &&
      (lastAlertPrice === null || price <= lastAlertPrice * (1 - TARGET_REPEAT_DROP))) {
    return { kind: 'target_reached', previousLow: lowestPrice };
  }
  if (lowestPrice !== null && price <= lowestPrice * (1 - NEW_LOW_DROP)) {
    return { kind: 'new_low', previousLow: lowestPrice };
  }
  return null;
}

function alertText(kind, { origin, destination, price, currency, previousLow, depart }) {
  const money = n => `${currency} ${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
  const route = `${origin} to ${destination}`;
  if (kind === 'target_reached') return `${route} on ${depart}: ${money(price)}, at or under your target.`;
  const pct = previousLow ? Math.round((1 - price / previousLow) * 100) : 0;
  return `${route} on ${depart}: new low of ${money(price)}, ${pct}% below the previous lowest ${money(previousLow)}.`;
}

module.exports = { decideAlert, alertText, NEW_LOW_DROP, TARGET_REPEAT_DROP, COOLDOWN_MS, COOLDOWN_BREAK_DROP };
