// modules/flights/services/context.js — one shared FlightSearch for the
// routes and the watch sweeper, built from .env on first use.
const FlightSearch = require('./FlightSearch');
const { buildProviders } = require('../providers');

let search = null;

function getSearch() {
  if (!search) search = FlightSearch.fromEnv(process.env, buildProviders(process.env));
  return search;
}

// Tests swap in their own search (fixed fares).
function setSearch(s) { search = s; }

module.exports = { getSearch, setSearch };
