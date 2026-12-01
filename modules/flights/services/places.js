// modules/flights/services/places.js — airport and city suggestions for the
// flight search boxes ("Lag" -> Lagos, Nigeria (LOS)).
//
// Source: the Travelpayouts / Aviasales autocomplete (free, no token). If it
// cannot be reached, a short built-in list of common airports keeps the box
// useful. Results are cached per search term for a day.
const SOURCE = 'https://autocomplete.travelpayouts.com/places2';
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 2000;
const LIMIT = 8;

// type, code, name, city code, city, country code, country
const BUILT_IN = [
  ['city', 'JNB', 'Johannesburg', 'JNB', 'Johannesburg', 'ZA', 'South Africa'],
  ['airport', 'JNB', 'O. R. Tambo International Airport', 'JNB', 'Johannesburg', 'ZA', 'South Africa'],
  ['airport', 'HLA', 'Lanseria International Airport', 'JNB', 'Johannesburg', 'ZA', 'South Africa'],
  ['airport', 'CPT', 'Cape Town International Airport', 'CPT', 'Cape Town', 'ZA', 'South Africa'],
  ['airport', 'DUR', 'King Shaka International Airport', 'DUR', 'Durban', 'ZA', 'South Africa'],
  ['airport', 'PLZ', 'Chief Dawid Stuurman International Airport', 'PLZ', 'Gqeberha', 'ZA', 'South Africa'],
  ['airport', 'BFN', 'Bram Fischer International Airport', 'BFN', 'Bloemfontein', 'ZA', 'South Africa'],
  ['airport', 'ELS', 'King Phalo Airport', 'ELS', 'East London', 'ZA', 'South Africa'],
  ['city', 'LOS', 'Lagos', 'LOS', 'Lagos', 'NG', 'Nigeria'],
  ['airport', 'LOS', 'Murtala Muhammed International Airport', 'LOS', 'Lagos', 'NG', 'Nigeria'],
  ['airport', 'ABV', 'Nnamdi Azikiwe International Airport', 'ABV', 'Abuja', 'NG', 'Nigeria'],
  ['airport', 'PHC', 'Port Harcourt International Airport', 'PHC', 'Port Harcourt', 'NG', 'Nigeria'],
  ['airport', 'KAN', 'Mallam Aminu Kano International Airport', 'KAN', 'Kano', 'NG', 'Nigeria'],
  ['airport', 'ENU', 'Akanu Ibiam International Airport', 'ENU', 'Enugu', 'NG', 'Nigeria'],
  ['airport', 'ACC', 'Kotoka International Airport', 'ACC', 'Accra', 'GH', 'Ghana'],
  ['airport', 'NBO', 'Jomo Kenyatta International Airport', 'NBO', 'Nairobi', 'KE', 'Kenya'],
  ['airport', 'ADD', 'Addis Ababa Bole International Airport', 'ADD', 'Addis Ababa', 'ET', 'Ethiopia'],
  ['airport', 'CAI', 'Cairo International Airport', 'CAI', 'Cairo', 'EG', 'Egypt'],
  ['airport', 'CMN', 'Mohammed V International Airport', 'CAS', 'Casablanca', 'MA', 'Morocco'],
  ['airport', 'KGL', 'Kigali International Airport', 'KGL', 'Kigali', 'RW', 'Rwanda'],
  ['airport', 'DAR', 'Julius Nyerere International Airport', 'DAR', 'Dar es Salaam', 'TZ', 'Tanzania'],
  ['airport', 'HRE', 'Robert Gabriel Mugabe International Airport', 'HRE', 'Harare', 'ZW', 'Zimbabwe'],
  ['airport', 'LUN', 'Kenneth Kaunda International Airport', 'LUN', 'Lusaka', 'ZM', 'Zambia'],
  ['airport', 'GBE', 'Sir Seretse Khama International Airport', 'GBE', 'Gaborone', 'BW', 'Botswana'],
  ['airport', 'WDH', 'Hosea Kutako International Airport', 'WDH', 'Windhoek', 'NA', 'Namibia'],
  ['airport', 'MPM', 'Maputo International Airport', 'MPM', 'Maputo', 'MZ', 'Mozambique'],
  ['airport', 'DSS', 'Blaise Diagne International Airport', 'DKR', 'Dakar', 'SN', 'Senegal'],
  ['airport', 'MRU', 'Sir Seewoosagur Ramgoolam International Airport', 'MRU', 'Mauritius', 'MU', 'Mauritius'],
  ['city', 'LON', 'London', 'LON', 'London', 'GB', 'United Kingdom'],
  ['airport', 'LHR', 'London Heathrow Airport', 'LON', 'London', 'GB', 'United Kingdom'],
  ['airport', 'LGW', 'London Gatwick Airport', 'LON', 'London', 'GB', 'United Kingdom'],
  ['airport', 'MAN', 'Manchester Airport', 'MAN', 'Manchester', 'GB', 'United Kingdom'],
  ['airport', 'MAD', 'Adolfo Suarez Madrid-Barajas Airport', 'MAD', 'Madrid', 'ES', 'Spain'],
  ['airport', 'BCN', 'Barcelona El Prat Airport', 'BCN', 'Barcelona', 'ES', 'Spain'],
  ['city', 'PAR', 'Paris', 'PAR', 'Paris', 'FR', 'France'],
  ['airport', 'CDG', 'Paris Charles de Gaulle Airport', 'PAR', 'Paris', 'FR', 'France'],
  ['airport', 'AMS', 'Amsterdam Airport Schiphol', 'AMS', 'Amsterdam', 'NL', 'Netherlands'],
  ['airport', 'FRA', 'Frankfurt Airport', 'FRA', 'Frankfurt', 'DE', 'Germany'],
  ['airport', 'IST', 'Istanbul Airport', 'IST', 'Istanbul', 'TR', 'Turkey'],
  ['airport', 'DXB', 'Dubai International Airport', 'DXB', 'Dubai', 'AE', 'United Arab Emirates'],
  ['airport', 'DOH', 'Hamad International Airport', 'DOH', 'Doha', 'QA', 'Qatar'],
  ['city', 'NYC', 'New York', 'NYC', 'New York', 'US', 'United States'],
  ['airport', 'JFK', 'John F. Kennedy International Airport', 'NYC', 'New York', 'US', 'United States'],
  ['airport', 'ATL', 'Hartsfield-Jackson Atlanta International Airport', 'ATL', 'Atlanta', 'US', 'United States'],
  ['airport', 'IAD', 'Washington Dulles International Airport', 'WAS', 'Washington', 'US', 'United States'],
  ['airport', 'YYZ', 'Toronto Pearson International Airport', 'YTO', 'Toronto', 'CA', 'Canada'],
].map(([type, code, name, cityCode, city, countryCode, country]) => ({ type, code, name, cityCode, city, countryCode, country }));

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Check a typed term: 2 to 40 letters, spaces, dots, dashes or apostrophes.
function cleanTerm(raw) {
  const t = String(raw || '').trim().replace(/\s+/g, ' ');
  if (t.length < 2 || t.length > 40) return null;
  if (!/^[\p{L}\s.'-]+$/u.test(t)) return null;
  return t;
}

function fromSource(p) {
  if (!p || typeof p.code !== 'string' || !/^[A-Z]{3}$/.test(p.code)) return null;
  if (p.type !== 'city' && p.type !== 'airport') return null;
  return {
    type: p.type,
    code: p.code,
    name: p.name || p.code,
    cityCode: p.type === 'city' ? p.code : (p.city_code || null),
    city: p.type === 'city' ? (p.name || null) : (p.city_name || null),
    countryCode: p.country_code || null,
    country: p.country_name || null,
  };
}

// Built-in match: exact code first, then names that start with the term,
// then names that contain it.
function searchBuiltIn(term) {
  const t = norm(term);
  const score = p => {
    if (norm(p.code) === t) return 0;
    if (norm(p.city).startsWith(t) || norm(p.name).startsWith(t)) return 1;
    if (norm(p.city).includes(t) || norm(p.name).includes(t) || norm(p.country).startsWith(t)) return 2;
    return 9;
  };
  return BUILT_IN.map(p => [score(p), p]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).map(([, p]) => p).slice(0, LIMIT);
}

// The source also matches names in other languages ("lagos" brings Magas and
// Caticlan). Keep places whose English name, city or code matches what was
// typed, unless that leaves nothing.
function relevant(list, term) {
  const t = norm(term);
  const hit = list.filter(p => norm(p.code) === t || [p.name, p.city].some(x => norm(x).split(/[\s,.'-]+/).some(w => w.startsWith(t)) || norm(x).startsWith(t)));
  return hit.length ? hit : list;
}

// A typed IATA code should come first even when the source ranks it lower.
function rank(list, term) {
  const code = term.toUpperCase();
  const seen = new Set();
  const out = [];
  for (const p of [...list.filter(p => p.code === code), ...list]) {
    const key = p.type + p.code;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.slice(0, LIMIT);
}

function createPlaces({ fetchImpl = globalThis.fetch, timeoutMs = 4000, now = () => Date.now() } = {}) {
  const cache = new Map();

  async function search(raw) {
    const term = cleanTerm(raw);
    if (!term) return { places: [], source: 'none' };
    const key = norm(term);
    const hit = cache.get(key);
    if (hit && now() - hit.at < TTL_MS) return { places: hit.places, source: hit.source, cached: true };

    let places = null;
    let source = 'aviasales';
    try {
      const url = `${SOURCE}?locale=en&types[]=city&types[]=airport&term=${encodeURIComponent(term)}`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`autocomplete ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body)) throw new Error('autocomplete: unexpected answer');
      places = rank(relevant(body.map(fromSource).filter(Boolean), term), term);
    } catch (e) {
      console.warn(`[flights] place suggestions unavailable, using the built-in list: ${e.message}`);
      places = rank(searchBuiltIn(term), term);
      source = 'built_in';
    }
    if (source === 'aviasales') {
      if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
      cache.set(key, { at: now(), places, source });
    }
    return { places, source };
  }

  return { search };
}

let shared = null;
const getPlaces = () => (shared ||= createPlaces());
const setPlaces = p => { shared = p; };

module.exports = { createPlaces, getPlaces, setPlaces, cleanTerm, fromSource, searchBuiltIn, BUILT_IN, LIMIT };
