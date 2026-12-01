// core/settings/commission.js — your commission, a percentage added on top of
// what the supplier charges, per product. Set on the desk (Commission).
//   hotels  sent to LiteAPI as the booking "margin": the traveller sees and
//           pays the price with it included, and LiteAPI pays it to you.
const SettingRepository = require('./SettingRepository');

const PRODUCTS = ['hotels'];
const TTL = 60 * 1000;
const cache = new Map();

function fallback(product, env = process.env) {
  if (product === 'hotels' && env.LITEAPI_MARGIN !== undefined && env.LITEAPI_MARGIN !== '') {
    const n = Number(env.LITEAPI_MARGIN);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 50;

async function commission(product, now = Date.now()) {
  const hit = cache.get(product);
  if (hit && now - hit.at < TTL) return hit.value;
  let value;
  try {
    const v = await SettingRepository.get(`commission.${product}`);
    value = valid(v) ? v : fallback(product);
  } catch { value = fallback(product); }
  cache.set(product, { at: now, value });
  return value;
}

async function setCommission(product, percent) {
  if (!PRODUCTS.includes(product)) throw Object.assign(new Error('Unknown product'), { status: 404 });
  if (!valid(percent)) throw Object.assign(new Error('Commission must be a number from 0 to 50 (percent)'), { status: 400 });
  const rounded = Math.round(percent * 100) / 100;
  await SettingRepository.set(`commission.${product}`, rounded);
  cache.delete(product);
  return rounded;
}

module.exports = { commission, setCommission, PRODUCTS, _clear: () => cache.clear() };
