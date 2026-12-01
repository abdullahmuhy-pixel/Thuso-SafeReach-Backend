// modules/appointments/services/rules.js — pure rules for appointment watches:
// checking what a traveller submits, filtering slots, spotting what changed,
// and deciding which alerts to send. No database here, so every rule is tested.
const { PROVIDERS, checklist } = require('../catalog');

const STATUSES = ['no_slots', 'available', 'captcha', 'blocked', 'maintenance', 'layout_changed', 'error'];
const ANSWERS = ['no_slots', 'available'];
const NAME = /^[\p{L}\s'.-]{2,80}$/u;
const COUNTRY = /^[\p{L}\s'.-]{2,40}$/u;
const DOC = /^[A-Z0-9]{5,15}$/;
const PHONE = /^\+?\d{9,15}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const OFFICE = /^[\p{L}\p{N}\s,.'()/-]{2,80}$/u;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isStr = v => typeof v === 'string';
const strList = (v, re, max = 10) => Array.isArray(v) && v.length <= max && v.every(x => isStr(x) && re.test(x));

function validateFilters(f) {
  if (f === undefined || f === null) return { ok: true, value: {} };
  if (typeof f !== 'object' || Array.isArray(f)) return { ok: false, error: 'filters must be an object' };
  const out = {};
  if (f.officesInclude !== undefined) {
    if (!strList(f.officesInclude, OFFICE)) return { ok: false, error: 'filters.officesInclude must be a list of office names' };
    out.officesInclude = f.officesInclude;
  }
  if (f.officesExclude !== undefined) {
    if (!strList(f.officesExclude, OFFICE)) return { ok: false, error: 'filters.officesExclude must be a list of office names' };
    out.officesExclude = f.officesExclude;
  }
  if (f.withinDays !== undefined) {
    if (!Number.isInteger(f.withinDays) || f.withinDays < 1 || f.withinDays > 180) return { ok: false, error: 'filters.withinDays must be 1 to 180' };
    out.withinDays = f.withinDays;
  }
  if (f.weekdays !== undefined) {
    if (!Array.isArray(f.weekdays) || !f.weekdays.length || !f.weekdays.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) {
      return { ok: false, error: 'filters.weekdays must be numbers 0 (Monday) to 6 (Sunday)' };
    }
    out.weekdays = [...new Set(f.weekdays)].sort();
  }
  for (const k of ['timeFrom', 'timeTo']) {
    if (f[k] !== undefined) {
      if (!isStr(f[k]) || !HHMM.test(f[k])) return { ok: false, error: `filters.${k} must be HH:MM` };
      out[k] = f[k];
    }
  }
  return { ok: true, value: out };
}

const needsDates = f => ['withinDays', 'weekdays', 'timeFrom', 'timeTo'].some(k => f[k] !== undefined);

// Returns { ok, watch: { provider, province, procedure, office, depth, filters, label }, identity } or { ok:false, error }.
function validateWatchInput(b, { now = new Date() } = {}) {
  const fail = error => ({ ok: false, error });
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Request body must be a JSON object');

  const provider = PROVIDERS[b.provider || 'spain_icp'];
  if (!provider) return fail('This appointment service is not available yet');
  const province = Number(b.province);
  if (!Number.isInteger(province) || !provider.provinces[province]) return fail('province must be a valid province code');
  if (!isStr(b.procedure) || !provider.procedures[b.procedure]) return fail('procedure is not recognised');
  const office = b.office === undefined || b.office === 'any' ? 'any' : b.office;
  if (office !== 'any' && (!isStr(office) || !OFFICE.test(office))) return fail('office must be "any" or part of an office name');
  const depth = b.depth || 'offices';
  if (!['offices', 'slots'].includes(depth)) return fail('depth must be offices or slots');

  const id = b.identity;
  if (!id || typeof id !== 'object' || Array.isArray(id)) return fail('identity is required');
  if (!provider.docTypes.includes(id.docType)) return fail(`identity.docType must be one of ${provider.docTypes.join(', ')}`);
  const docNumber = isStr(id.docNumber) ? id.docNumber.replace(/[\s-]/g, '').toUpperCase() : '';
  if (!DOC.test(docNumber)) return fail('identity.docNumber must be 5 to 15 letters and digits');
  if (!isStr(id.fullName) || !NAME.test(id.fullName.trim())) return fail('identity.fullName must be your name as on the document');
  if (id.country !== undefined && id.country !== null && (!isStr(id.country) || !COUNTRY.test(id.country))) {
    return fail('identity.country must be a country name');
  }
  if (id.birthYear !== undefined && id.birthYear !== null &&
      (!Number.isInteger(id.birthYear) || id.birthYear < 1900 || id.birthYear > now.getUTCFullYear())) {
    return fail('identity.birthYear must be a valid year');
  }
  if (depth === 'slots') {
    if (!isStr(id.phone) || !PHONE.test(id.phone)) return fail('identity.phone is required to read slot dates');
    if (!isStr(id.email) || !EMAIL.test(id.email)) return fail('identity.email is required to read slot dates');
  }

  const filters = validateFilters(b.filters);
  if (!filters.ok) return filters;
  if (needsDates(filters.value) && depth !== 'slots') return fail('date and time filters need depth "slots" (with phone and email)');

  if (b.consent !== true) {
    return fail('consent is required: you agree that your details are entered on the official portal to check availability');
  }
  if (b.label !== undefined && (!isStr(b.label) || b.label.length > 80)) return fail('label must be up to 80 characters');

  return {
    ok: true,
    watch: { provider: provider.id, province, procedure: b.procedure, office, depth, filters: filters.value,
      label: b.label ? b.label.trim() : null },
    identity: {
      docType: id.docType, docNumber, fullName: id.fullName.trim().toUpperCase(),
      country: id.country || null, birthYear: id.birthYear || null,
      phone: depth === 'slots' ? id.phone : null, email: depth === 'slots' ? id.email : null,
    },
  };
}

// What staff and the traveller see instead of the document number.
function identityHint(identity) {
  const label = { nie: 'NIE', passport: 'Passport', dni: 'DNI' }[identity.docType] || 'Document';
  return `${label} ending ${identity.docNumber.slice(-3)}`;
}

// ── Slots ──────────────────────────────────────────────────────────────────
const norm = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function slotKey(s) { return `${norm(s.office)}|${s.date || '-'}|${s.time || '-'}`; }

function cleanSlots(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).flatMap(s => {
    if (!s || !isStr(s.office) || !s.office.trim()) return [];
    const date = isStr(s.date) && ISO_DATE.test(s.date) ? s.date : null;
    const time = isStr(s.time) && HHMM.test(s.time) ? s.time : null;
    return [{ office: s.office.trim().slice(0, 160), date, time }];
  });
}

const weekday = date => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = Monday

function slotMatches(s, f, today) {
  const office = norm(s.office);
  if (f.officesInclude && f.officesInclude.length && !f.officesInclude.some(x => office.includes(norm(x)))) return false;
  if (f.officesExclude && f.officesExclude.some(x => office.includes(norm(x)))) return false;
  if (s.date) {
    if (f.withinDays !== undefined) {
      const days = Math.round((Date.parse(s.date) - Date.parse(today)) / 86400000);
      if (days > f.withinDays) return false;
    }
    if (f.weekdays && !f.weekdays.includes(weekday(s.date))) return false;
  }
  if (s.time) {
    if (f.timeFrom && s.time < f.timeFrom) return false;
    if (f.timeTo && s.time > f.timeTo) return false;
  }
  return true;
}

function slotLabel(s) {
  return [s.office, s.date, s.time].filter(Boolean).join(', ');
}

// ── Deciding what happened ─────────────────────────────────────────────────
// watch: { activeSlots: [{key, office, date, time, firstSeen}], lastAlertAt, realertMinutes, notifyGone, filters }
// Returns the new activeSlots plus the alerts to send. Non-answers (CAPTCHA,
// errors) never change slots: a hiccup must not cause a false "gone" then a
// false "new".
function decide(watch, { status, slots }, now = new Date()) {
  if (!ANSWERS.includes(status)) return { answered: false, activeSlots: watch.activeSlots || [], alerts: [] };

  const today = now.toISOString().slice(0, 10);
  const matched = status === 'available' ? cleanSlots(slots).filter(s => slotMatches(s, watch.filters || {}, today)) : [];
  const prev = new Map((watch.activeSlots || []).map(s => [s.key, s]));
  const seen = new Set();
  const current = [];
  const fresh = [];
  for (const s of matched) {
    const key = slotKey(s);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = prev.get(key);
    current.push({ key, office: s.office, date: s.date, time: s.time, firstSeen: old ? old.firstSeen : now });
    if (!old) fresh.push(s);
  }
  const gone = [...prev.keys()].filter(k => !seen.has(k));

  const alerts = [];
  const realertMs = (watch.realertMinutes || 30) * 60000;
  if (fresh.length) {
    alerts.push({ kind: 'available', slots: fresh, totalOpen: current.length });
  } else if (current.length && (!watch.lastAlertAt || now - new Date(watch.lastAlertAt) >= realertMs)) {
    alerts.push({ kind: 'still_open', slots: current, totalOpen: current.length });
  }
  if (gone.length && !current.length && watch.notifyGone !== false) {
    alerts.push({ kind: 'gone', slots: [], totalOpen: 0, goneCount: gone.length });
  }
  return { answered: true, activeSlots: current, alerts };
}

function alertMessage(a, { title }) {
  const list = slots => slots.slice(0, 8).map(slotLabel).join('; ') + (slots.length > 8 ? `; and ${slots.length - 8} more` : '');
  if (a.kind === 'available') return `Appointment slots open for ${title}: ${list(a.slots)}. Book now.`;
  if (a.kind === 'still_open') return `Still open for ${title}: ${list(a.slots)}.`;
  return `The slots for ${title} are no longer offered. We are still watching.`;
}

function watchTitle(w) {
  const p = PROVIDERS[w.provider];
  const proc = p.procedures[w.procedure].label;
  const place = p.provinces[w.province] + (w.office && w.office !== 'any' ? `, ${w.office}` : '');
  return w.label || `${proc} — ${place}`;
}

function buildAlerts(watch, decision) {
  const p = PROVIDERS[watch.provider];
  const title = watchTitle(watch);
  return decision.alerts.map(a => ({
    kind: a.kind,
    priority: a.kind === 'available' ? 'urgent' : a.kind === 'still_open' ? 'high' : 'low',
    message: alertMessage(a, { title }),
    slots: a.slots,
    url: p.bookingUrl(watch.province),
    checklist: a.kind === 'available' ? checklist(watch.provider, watch.procedure) : [],
  }));
}

module.exports = {
  STATUSES, ANSWERS, validateWatchInput, validateFilters, identityHint, slotKey, cleanSlots, slotMatches,
  decide, buildAlerts, watchTitle, alertMessage,
};
