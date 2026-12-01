// modules/flights/services/context.js — one shared FlightSearch for the
// routes and the watch sweeper, built from .env on first use.
const FlightSearch = require('./FlightSearch');
const { buildProviders } = require('../providers');

let search = null;

function getSearch() {
  if (!search) search = FlightSearch.fromEnv(process.env, buildProviders(process.env));
  return search;
}

// In production, sample fares are never shown as if they were real: with no
// fare source connected (and samples not asked for with FLIGHT_PROVIDERS=mock),
// searches and price watches say flights are not connected yet.
function samplesBlocked(env = process.env) {
  const asked = (env.FLIGHT_PROVIDERS || '').split(',').map(x => x.trim()).includes('mock');
  return env.NODE_ENV === 'production' && getSearch().demo === true && !asked;
}
const NOT_CONNECTED = 'Flight prices are not connected yet. Please check back soon.';

// Tests swap in their own search (fixed fares).
function setSearch(s) { search = s; }

module.exports = { getSearch, setSearch, samplesBlocked, NOT_CONNECTED };
