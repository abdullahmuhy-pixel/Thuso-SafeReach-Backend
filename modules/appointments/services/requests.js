// modules/appointments/services/requests.js — rules for assisted bookings:
// a traveller asks the agency to book an appointment, an agent books it on
// the official system and records the result. Pure functions, unit tested.
const { byId, COUNTRIES } = require('./serviceCatalog');

const MAX_OPEN_PER_MEMBER = 5;     // individual travellers
const MAX_OPEN_PER_AGENCY = 200;    // agency accounts, across all their clients
const OPEN = ['new', 'in_progress', 'booked'];
const FINAL = ['completed', 'cancelled', 'closed'];

// Who may move a request from one status to another.
const TRANSITIONS = {
  new: ['in_progress', 'cancelled'],
  in_progress: ['booked', 'closed', 'cancelled'],
  booked: ['completed', 'in_progress', 'cancelled'],
  completed: [], cancelled: [], closed: [],
};
const STATUS_LABEL = {
  new: 'Received', in_progress: 'An agent is working on it', booked: 'Appointment booked',
  completed: 'Done', cancelled: 'Cancelled', closed: 'Closed without booking',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const text = (v, max) => (typeof v === 'string' ? v.trim() : '').slice(0, max + 1);

function validateRequest(body, today) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const service = byId(b.serviceId);
  if (!service) return { ok: false, error: 'Unknown service' };
  if (!service.modes.includes('assisted')) {
    return { ok: false, error: service.modes.includes('guide') ? 'You book this service yourself on the official website; see the service page for the steps' : 'This service is not available for booking help' };
  }
  if (COUNTRIES[service.country].status !== 'live') return { ok: false, error: 'This country is not available yet' };
  if (b.consent !== true) return { ok: false, error: 'Please agree to how we handle your request' };
  if (service.restricted && b.acknowledgedRestrictions !== true) {
    return { ok: false, error: 'Please confirm you have read the current restrictions for this service' };
  }

  let location = null;
  if (b.location !== undefined && b.location !== null && b.location !== '') {
    location = text(b.location, 80);
    if (!location || location.length > 80) return { ok: false, error: 'location must be up to 80 characters' };
    if (service.locations.length && !service.locations.includes(location)) return { ok: false, error: 'Choose one of the listed locations' };
  }

  const from = b.preferredFrom || null;
  const to = b.preferredTo || null;
  for (const [k, v] of [['preferredFrom', from], ['preferredTo', to]]) {
    if (v !== null && !isDate(v)) return { ok: false, error: `${k} must be a date (YYYY-MM-DD)` };
    if (v !== null && (v < today || v > addDays(today, 365))) return { ok: false, error: `${k} must be within the next 12 months` };
  }
  if (from && to && to < from) return { ok: false, error: 'preferredTo must be on or after preferredFrom' };

  const notes = b.notes ? text(b.notes, 500) : '';
  if (notes.length > 500) return { ok: false, error: 'notes must be up to 500 characters' };

  return { ok: true, service, request: {
    serviceId: service.id, country: service.country, location, preferredFrom: from, preferredTo: to, notes: notes || null,
  } };
}

// An agent's update: { status?, note?, appointment?, quoteId?, assignToMe? }.
function validateUpdate(current, body, today) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const out = {};
  if (b.status !== undefined) {
    if (!TRANSITIONS[current.status] || !TRANSITIONS[current.status].includes(b.status)) {
      return { ok: false, status: 409, error: `Cannot change a request from ${current.status} to ${b.status}` };
    }
    out.status = b.status;
  }
  if (b.appointment !== undefined) {
    const a = b.appointment && typeof b.appointment === 'object' ? b.appointment : {};
    if (!isDate(a.date) || a.date < today) return { ok: false, error: 'appointment.date must be today or later (YYYY-MM-DD)' };
    if (a.time && !TIME_RE.test(a.time)) return { ok: false, error: 'appointment.time must be HH:MM' };
    const place = text(a.place, 120);
    if (!place || place.length > 120) return { ok: false, error: 'appointment.place is required (up to 120 characters)' };
    const reference = a.reference ? text(a.reference, 60) : null;
    if (reference && reference.length > 60) return { ok: false, error: 'appointment.reference must be up to 60 characters' };
    out.appointment = { date: a.date, time: a.time || null, place, reference };
  }
  const nextStatus = out.status || current.status;
  if (out.status === 'booked' && !out.appointment && !current.appointment) {
    return { ok: false, error: 'Add the appointment date and place when marking it booked' };
  }
  if (out.appointment && !['booked', 'in_progress'].includes(nextStatus)) {
    return { ok: false, error: 'Appointment details can only be added while the request is in progress or booked' };
  }
  if (b.note !== undefined) {
    const n = text(b.note, 500);
    if (!n || n.length > 500) return { ok: false, error: 'note must be 1 to 500 characters' };
    out.note = n;
  }
  if (b.quoteId !== undefined) {
    if (b.quoteId !== null && !/^[a-f0-9]{24}$/i.test(String(b.quoteId))) return { ok: false, error: 'quoteId is not valid' };
    out.quoteId = b.quoteId;
  }
  if (b.assignToMe !== undefined && b.assignToMe !== true) return { ok: false, error: 'assignToMe must be true' };
  if (b.assignToMe) out.assignToMe = true;
  if (!Object.keys(out).length) return { ok: false, error: 'Nothing to update' };
  return { ok: true, update: out };
}

// What the traveller sees: the service name and steps, no internal fields.
function travellerView(r) {
  const o = typeof r.toObject === 'function' ? r.toObject() : { ...r };
  const s = byId(o.serviceId);
  return {
    _id: o._id, serviceId: o.serviceId, serviceName: s ? s.name : o.serviceId, officialUrl: s ? s.officialUrl : null,
    country: o.country, location: o.location, preferredFrom: o.preferredFrom, preferredTo: o.preferredTo, notes: o.notes,
    status: o.status, statusLabel: STATUS_LABEL[o.status], appointment: o.appointment || null, quoteId: o.quoteId || null,
    history: (o.history || []).map(h => ({ at: h.at, status: h.status, note: h.note || null, by: h.by })),
    clientId: o.clientId ? String(o.clientId._id || o.clientId) : null,
    createdAt: o.createdAt, updatedAt: o.updatedAt, canCancel: ['new', 'in_progress'].includes(o.status),
  };
}

module.exports = { validateRequest, validateUpdate, travellerView, isDate, TRANSITIONS, STATUS_LABEL, OPEN, FINAL, MAX_OPEN_PER_MEMBER, MAX_OPEN_PER_AGENCY };
