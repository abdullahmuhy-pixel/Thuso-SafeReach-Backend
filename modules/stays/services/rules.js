// modules/stays/services/rules.js — hotel and car hire requests: what a
// traveller may ask for, how a request moves, and the one-line summary staff
// and travellers see. Pure functions, unit tested.
const { CURRENCIES, toCents } = require('../../agency/services/money');

const KINDS = ['hotel', 'car'];
const KIND_LABEL = { hotel: 'Hotel', car: 'Car hire' };
const MAX_OPEN_PER_MEMBER = 5;   // individual travellers
const MAX_OPEN_PER_AGENCY = 200; // agency accounts, across all their clients
const MAX_AHEAD_DAYS = 500;      // hotels and rental firms rarely sell further out
const MAX_NIGHTS = 60;
const MAX_RENTAL_DAYS = 90;

const OPEN = ['new', 'in_progress', 'quoted', 'booked'];
const STATUS_LABEL = {
  awaiting_payment: 'Waiting for card payment', new: 'Received', in_progress: 'An agent is looking for options', quoted: 'Quote sent',
  booked: 'Booked', completed: 'Done', cancelled: 'Cancelled', closed: 'Closed',
};
// Staff moves. "quoted" is set only by sending a quote.
const TRANSITIONS = {
  new: ['in_progress', 'closed'],
  in_progress: ['closed'],
  quoted: ['in_progress', 'booked', 'closed'],
  booked: ['completed', 'in_progress'],
  completed: [], cancelled: [], closed: [],
};
const TRAVELLER_CANCELLABLE = ['new', 'in_progress', 'quoted'];
const QUOTABLE = ['new', 'in_progress', 'quoted'];

const HOTEL_WANTS = { breakfast: 'Breakfast included', free_cancellation: 'Free cancellation', pool: 'Pool', parking: 'Parking', airport_shuttle: 'Airport shuttle', accessible: 'Wheelchair accessible', family_room: 'Family room' };
const CAR_TYPES = { any: 'Any car', small: 'Small', compact: 'Compact', midsize: 'Mid-size', suv: 'SUV', van: 'Van or minibus', luxury: 'Luxury' };
const TRANSMISSIONS = { any: 'Any gearbox', automatic: 'Automatic', manual: 'Manual' };
const CAR_EXTRAS = { child_seat: 'Child seat', extra_driver: 'Extra driver', gps: 'GPS', full_cover: 'Full insurance cover' };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const fail = error => ({ ok: false, error });
function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const minutesOf = (date, time) => Date.parse(`${date}T${time}:00Z`) / 60000;
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// Hours past a whole day start another rental day, as rental firms charge.
function rentalDays(pickupDate, pickupTime, returnDate, returnTime) {
  const mins = minutesOf(returnDate, returnTime) - minutesOf(pickupDate, pickupTime);
  return mins > 0 ? Math.ceil(mins / 1440) : 0;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function optionalText(b, key, max) {
  const v = b[key];
  if (v === undefined || v === null || v === '') return { value: null };
  if (typeof v !== 'string' || v.trim().length === 0 || v.trim().length > max) return { error: `${key} must be up to ${max} characters` };
  return { value: v.trim() };
}
function requiredText(b, key, label, min, max) {
  const v = typeof b[key] === 'string' ? b[key].trim() : '';
  if (v.length < min || v.length > max) return { error: `${label} is required (${min} to ${max} characters)` };
  return { value: v };
}
function pickList(v, allowed, key) {
  if (v === undefined || v === null) return { value: [] };
  if (!Array.isArray(v) || v.some(x => !Object.prototype.hasOwnProperty.call(allowed, x))) {
    return { error: `${key} can only contain: ${Object.keys(allowed).join(', ')}` };
  }
  return { value: [...new Set(v)] };
}
function budgetOf(b, per) {
  if (b.budget === undefined || b.budget === null || b.budget === '') return { value: null };
  const amountCents = toCents(b.budget);
  if (amountCents === null || amountCents <= 0 || amountCents > 100_000_000) return { error: 'budget must be an amount like 1500 or 1500.00' };
  const currency = b.budgetCurrency || 'ZAR';
  if (!CURRENCIES.includes(currency)) return { error: `budgetCurrency must be one of ${CURRENCIES.join(', ')}` };
  return { value: { amountCents, currency, per } };
}
function startWithin(date, today, label) {
  if (!isDate(date)) return `${label} must be a date (YYYY-MM-DD)`;
  if (date < today) return `${label} cannot be in the past`;
  if (date > addDays(today, MAX_AHEAD_DAYS)) return `${label} must be within the next ${MAX_AHEAD_DAYS} days`;
  return null;
}

function validateHotel(b, today) {
  const dest = requiredText(b, 'destination', 'Destination (city or town)', 2, 120);
  if (dest.error) return fail(dest.error);
  const area = optionalText(b, 'area', 120);
  if (area.error) return fail(area.error);
  const e = startWithin(b.checkIn, today, 'checkIn');
  if (e) return fail(e);
  if (!isDate(b.checkOut)) return fail('checkOut must be a date (YYYY-MM-DD)');
  const nights = daysBetween(b.checkIn, b.checkOut);
  if (nights < 1) return fail('checkOut must be after checkIn');
  if (nights > MAX_NIGHTS) return fail(`A stay can be up to ${MAX_NIGHTS} nights. For longer stays, send a second request.`);
  const rooms = b.rooms === undefined ? 1 : b.rooms;
  const adults = b.adults === undefined ? 1 : b.adults;
  const children = b.children === undefined ? 0 : b.children;
  if (!intIn(rooms, 1, 9)) return fail('rooms must be 1 to 9');
  if (!intIn(adults, 1, 30)) return fail('adults must be 1 to 30');
  if (!intIn(children, 0, 20)) return fail('children must be 0 to 20');
  if (adults < rooms) return fail('Each room needs at least one adult');
  const minStars = b.minStars === undefined || b.minStars === null || b.minStars === '' ? null : b.minStars;
  if (minStars !== null && !intIn(minStars, 2, 5)) return fail('minStars must be 2, 3, 4 or 5');
  const wants = pickList(b.wants, HOTEL_WANTS, 'wants');
  if (wants.error) return fail(wants.error);
  const budget = budgetOf(b, 'night');
  if (budget.error) return fail(budget.error);
  return { ok: true, hotel: { destination: dest.value, area: area.value, checkIn: b.checkIn, checkOut: b.checkOut, nights, rooms, adults, children, minStars, wants: wants.value }, budget: budget.value };
}

function validateCar(b, today) {
  const pickup = requiredText(b, 'pickupLocation', 'Pick-up place (airport, city or address)', 2, 120);
  if (pickup.error) return fail(pickup.error);
  const drop = optionalText(b, 'dropoffLocation', 120);
  if (drop.error) return fail(drop.error);
  const e = startWithin(b.pickupDate, today, 'pickupDate');
  if (e) return fail(e);
  if (!isDate(b.returnDate)) return fail('returnDate must be a date (YYYY-MM-DD)');
  for (const k of ['pickupTime', 'returnTime']) if (typeof b[k] !== 'string' || !TIME_RE.test(b[k])) return fail(`${k} must be a time like 09:30`);
  const days = rentalDays(b.pickupDate, b.pickupTime, b.returnDate, b.returnTime);
  if (days < 1) return fail('The return must be after the pick-up');
  if (days > MAX_RENTAL_DAYS) return fail(`A rental can be up to ${MAX_RENTAL_DAYS} days`);
  const carType = b.carType || 'any';
  if (!CAR_TYPES[carType]) return fail(`carType must be one of ${Object.keys(CAR_TYPES).join(', ')}`);
  const transmission = b.transmission || 'any';
  if (!TRANSMISSIONS[transmission]) return fail(`transmission must be one of ${Object.keys(TRANSMISSIONS).join(', ')}`);
  if (!intIn(b.driverAge, 18, 99)) return fail('driverAge must be the main driver\'s age, 18 to 99');
  const extras = pickList(b.extras, CAR_EXTRAS, 'extras');
  if (extras.error) return fail(extras.error);
  const budget = budgetOf(b, 'day');
  if (budget.error) return fail(budget.error);
  return { ok: true, car: {
    pickupLocation: pickup.value, dropoffLocation: drop.value, pickupDate: b.pickupDate, pickupTime: b.pickupTime,
    returnDate: b.returnDate, returnTime: b.returnTime, days, carType, transmission, driverAge: b.driverAge, extras: extras.value,
  }, budget: budget.value };
}

function hotelSummary(x) {
  const where = x.area ? `${x.destination} (${x.area})` : x.destination;
  const guests = [plural(x.adults, 'adult'), x.children ? plural(x.children, 'child', 'children') : null].filter(Boolean).join(', ');
  return `Hotel in ${where}, ${dayLabel(x.checkIn)} to ${dayLabel(x.checkOut)}, ${plural(x.nights, 'night')}, ${plural(x.rooms, 'room')}, ${guests}`;
}
function carSummary(x) {
  const route = x.dropoffLocation && x.dropoffLocation.toLowerCase() !== x.pickupLocation.toLowerCase()
    ? `from ${x.pickupLocation} to ${x.dropoffLocation}` : `at ${x.pickupLocation}`;
  const car = [x.carType !== 'any' ? CAR_TYPES[x.carType] : null, x.transmission !== 'any' ? TRANSMISSIONS[x.transmission].toLowerCase() : null].filter(Boolean).join(', ');
  return `Car hire ${route}, ${dayLabel(x.pickupDate)} ${x.pickupTime} to ${dayLabel(x.returnDate)} ${x.returnTime}, ${plural(x.days, 'day')}${car ? `, ${car}` : ''}`;
}

// A hotel the traveller picked from live prices: kept so the agent books the
// same one. The price is what the traveller saw; the quote confirms it.
function validateOffer(o) {
  if (o === undefined || o === null) return { value: null };
  if (typeof o !== 'object' || Array.isArray(o)) return { error: 'offer is not valid' };
  const s = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
  if (o.provider !== 'liteapi') return { error: 'offer.provider is not supported' };
  if (!(typeof o.hotelId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(o.hotelId))) return { error: 'offer.hotelId is not valid' };
  if (!s(o.name, 160)) return { error: 'offer.name is required' };
  const amountCents = toCents(o.amount);
  if (amountCents === null || amountCents <= 0 || amountCents > 10_000_000_000) return { error: 'offer.amount is not valid' };
  if (!CURRENCIES.includes(o.currency)) return { error: 'offer.currency is not supported' };
  for (const k of ['room', 'board']) if (o[k] !== undefined && o[k] !== null && !s(o[k], 160)) return { error: `offer.${k} is too long` };
  return { value: { provider: 'liteapi', hotelId: o.hotelId, name: o.name.trim(), amountCents, currency: o.currency,
    room: o.room ? o.room.trim() : null, board: o.board ? o.board.trim() : null, refundable: o.refundable === true } };
}

// Live price search: the same rules as a hotel request, read from a query string.
function validateSearch(q, today, { currency: defaultCurrency = 'ZAR', nationality: defaultNationality = 'ZA' } = {}) {
  const b = q && typeof q === 'object' ? q : {};
  const n = (v, d) => (v === undefined || v === '' ? d : Number(v));
  const v = validateHotel({ destination: b.destination, checkIn: b.checkIn, checkOut: b.checkOut,
    rooms: n(b.rooms, 1), adults: n(b.adults, 1), children: n(b.children, 0), minStars: b.minStars ? Number(b.minStars) : null }, today);
  if (!v.ok) return v;
  const currency = (b.currency || defaultCurrency).toUpperCase();
  if (!CURRENCIES.includes(currency)) return fail(`currency must be one of ${CURRENCIES.join(', ')}`);
  const nationality = (b.nationality || defaultNationality).toUpperCase();
  if (!/^[A-Z]{2}$/.test(nationality)) return fail('nationality must be a two-letter country code');
  let placeId = null;
  if (b.placeId) {
    if (!(typeof b.placeId === 'string' && /^[A-Za-z0-9_-]{4,200}$/.test(b.placeId))) return fail('placeId is not valid');
    placeId = b.placeId;
  }
  const x = v.hotel;
  return { ok: true, query: { destination: x.destination, placeId, checkIn: x.checkIn, checkOut: x.checkOut, rooms: x.rooms, adults: x.adults, children: x.children, minStars: x.minStars, currency, nationality } };
}

// The whole request body -> what gets stored.
function validateRequest(body, today) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (!KINDS.includes(b.kind)) return fail('kind must be hotel or car');
  if (b.consent !== true) return fail('Please agree to how we handle your request');
  const notes = optionalText(b, 'notes', 1000);
  if (notes.error) return fail(notes.error);
  if (b.kind === 'hotel') {
    const v = validateHotel(b, today);
    if (!v.ok) return v;
    const offer = validateOffer(b.offer);
    if (offer.error) return fail(offer.error);
    return { ok: true, request: { kind: 'hotel', hotel: v.hotel, car: null, offer: offer.value, budget: v.budget, summary: hotelSummary(v.hotel), notes: notes.value } };
  }
  const v = validateCar(b, today);
  if (!v.ok) return v;
  return { ok: true, request: { kind: 'car', hotel: null, car: v.car, offer: null, budget: v.budget, summary: carSummary(v.car), notes: notes.value } };
}

// Staff updates: status, a note, and the booking reference.
function validateUpdate(current, body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const update = {};
  if (b.status !== undefined) {
    if (b.status === 'quoted') return { ok: false, error: 'Send a quote to mark this request as quoted' };
    if (!(TRANSITIONS[current.status] || []).includes(b.status)) {
      return { ok: false, status: 409, error: `A request that is ${STATUS_LABEL[current.status].toLowerCase()} cannot move to ${b.status}` };
    }
    update.status = b.status;
  }
  const note = optionalText(b, 'note', 500);
  if (note.error) return fail(note.error);
  if (note.value) update.note = note.value;
  const reference = optionalText(b, 'reference', 80);
  if (reference.error) return fail(reference.error);
  if (b.reference !== undefined) update.reference = reference.value;
  if (update.status === 'booked' && !(update.reference || current.reference)) return fail('Add the hotel or rental confirmation number when marking it booked');
  if (b.assignToMe === true) update.assignToMe = true;
  if (!Object.keys(update).length) return fail('Nothing to update');
  return { ok: true, update };
}

// The first quote line staff start from.
function suggestedLine(r) {
  if (r.kind === 'hotel' && r.offer) {
    const room = [r.offer.room, r.offer.board].filter(Boolean).join(', ');
    return { kind: 'accommodation', description: `${r.offer.name}${room ? ` (${room})` : ''}: ${r.summary}`.slice(0, 200), quantity: 1,
      unitPrice: (r.offer.amountCents / 100).toFixed(2), currency: r.offer.currency };
  }
  if (r.kind === 'hotel') return { kind: 'accommodation', description: r.summary, quantity: 1 };
  return { kind: 'car_rental', description: r.summary, quantity: 1 };
}

function travellerView(r) {
  const o = r && typeof r.toObject === 'function' ? r.toObject() : { ...r };
  return {
    _id: o._id, kind: o.kind, kindLabel: KIND_LABEL[o.kind], clientId: o.clientId ? String(o.clientId._id || o.clientId) : null,
    hotel: o.hotel || null, car: o.car || null, offer: o.offer || null, budget: o.budget || null, summary: o.summary, notes: o.notes || null,
    status: o.status, statusLabel: STATUS_LABEL[o.status], reference: o.reference || null,
    canCancel: TRAVELLER_CANCELLABLE.includes(o.status),
    history: (o.history || []).map(h => ({ at: h.at, status: h.status, label: STATUS_LABEL[h.status], note: h.note, by: h.by })),
    createdAt: o.createdAt, updatedAt: o.updatedAt,
  };
}

module.exports = {
  KINDS, KIND_LABEL, OPEN, STATUS_LABEL, TRANSITIONS, TRAVELLER_CANCELLABLE, QUOTABLE,
  HOTEL_WANTS, CAR_TYPES, TRANSMISSIONS, CAR_EXTRAS, MAX_OPEN_PER_MEMBER, MAX_OPEN_PER_AGENCY, MAX_NIGHTS, MAX_RENTAL_DAYS,
  rentalDays, daysBetween, dayLabel, hotelSummary, carSummary, validateRequest, validateSearch, validateOffer, validateUpdate, suggestedLine, travellerView,
};
