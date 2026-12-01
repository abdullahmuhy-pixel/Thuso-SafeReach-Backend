// modules/flights/providers/index.js — which fare sources are switched on.
// FLIGHT_PROVIDERS=travelpayouts,duffel (default: every source whose key is
// set). With no keys at all, the sample-fare provider runs and every result
// is flagged demo:true so the app can say "sample prices".
const MockProvider = require('./MockProvider');
const TravelpayoutsProvider = require('./TravelpayoutsProvider');
const DuffelProvider = require('./DuffelProvider');

function buildProviders(env = process.env, { fetchImpl } = {}) {
  const wanted = (env.FLIGHT_PROVIDERS || '').split(',').map(s => s.trim()).filter(Boolean);
  const want = id => wanted.length === 0 || wanted.includes(id);
  const list = [];
  if (want('travelpayouts') && env.TRAVELPAYOUTS_TOKEN) {
    list.push(new TravelpayoutsProvider({ token: env.TRAVELPAYOUTS_TOKEN, marker: env.TRAVELPAYOUTS_MARKER, fetchImpl }));
  }
  if (want('duffel') && env.DUFFEL_TOKEN) {
    list.push(new DuffelProvider({ token: env.DUFFEL_TOKEN, fetchImpl }));
  }
  if (list.length === 0 || wanted.includes('mock')) list.push(new MockProvider());
  return list;
}

module.exports = { buildProviders, MockProvider, TravelpayoutsProvider, DuffelProvider };
