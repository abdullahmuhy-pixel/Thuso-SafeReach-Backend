// modules/reminders/services/jobs.js — the reminders that replace chasing
// by hand. Each runs every hour; ReminderRepository.claim makes every
// message go out once.
//
// Travellers: a quote expiring tomorrow, a passport with under six months
// left, a trip in three days, a hotel or car tomorrow, an appointment
// tomorrow. The desk (you): requests still waiting for a price after three
// hours, and a Monday summary of the week.
const ReminderRepository = require('../repositories/ReminderRepository');
const { notifyUsers, notifyStaff } = require('../../../core/push/notify');
const { byId } = require('../../appointments/services/serviceCatalog');

const DAY = 86400000;
const iso = d => d.toISOString().slice(0, 10);
const plus = (today, n) => iso(new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY));
const label = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const idOf = v => (v && v._id ? String(v._id) : v ? String(v) : null);

const WAIT_HOURS = 3;
const PASSPORT_DAYS = 183; // six months

async function once(key, send) {
  if (!(await ReminderRepository.claim(key))) return 0;
  await send();
  return 1;
}

async function quoteExpiry(today) {
  let n = 0;
  for (const q of await ReminderRepository.quotesExpiringOn(plus(today, 1))) {
    const userId = q.customerId && q.customerId.userId;
    if (!userId) continue;
    n += await once(`quote-expiry:${q._id}`, () => notifyUsers([userId], {
      title: `Quote ${q.number} expires tomorrow`, body: 'Accept and pay it today to keep this price.', url: '/app/#/trips/quotes', tag: `quote-${q._id}` }));
  }
  return n;
}

async function passports(today) {
  let n = 0;
  for (const c of await ReminderRepository.customersWithPassportExpiring(plus(today, PASSPORT_DAYS))) {
    if (c.passportExpiry < today) continue;
    n += await once(`passport:${c._id}:${c.passportExpiry}`, () => notifyUsers([c.userId], {
      title: 'Your passport expires soon', body: `It expires on ${label(c.passportExpiry)}. Many countries need six months left on it. We can help you renew.`,
      url: '/app/#/appointments', tag: 'passport' }));
  }
  return n;
}

async function trips(today) {
  let n = 0;
  const start = plus(today, 3);
  for (const t of await ReminderRepository.tripsStartingOn(start)) {
    const userId = t.customerId && t.customerId.userId;
    if (!userId) continue;
    n += await once(`trip:${t._id}:${start}`, () => notifyUsers([userId], {
      title: `${t.title} starts in 3 days`, body: 'Check your documents, and start a safety check-in when you travel.', url: '/app/#/trips', tag: `trip-${t._id}` }));
  }
  return n;
}

async function staysTomorrow(today) {
  let n = 0;
  const day = plus(today, 1);
  for (const r of await ReminderRepository.staysBookedFrom(day)) {
    const car = r.kind === 'car';
    n += await once(`stay:${r._id}:${day}`, () => notifyUsers([idOf(r.userId)], {
      title: car ? 'Car hire pick-up tomorrow' : 'Hotel check-in tomorrow',
      body: `${r.summary || ''}${r.reference ? `. Reference ${r.reference}` : ''}`.replace(/^\. /, ''), url: '/app/#/stays/requests', tag: `stay-${r._id}` }));
  }
  return n;
}

async function appointmentsTomorrow(today) {
  let n = 0;
  const day = plus(today, 1);
  for (const r of await ReminderRepository.appointmentsOn(day)) {
    const s = byId(r.serviceId);
    const a = r.appointment || {};
    n += await once(`appointment:${r._id}:${day}`, () => notifyUsers([idOf(r.userId)], {
      title: 'Your appointment is tomorrow',
      body: `${s ? s.name : 'Appointment'}${a.time ? ` at ${a.time}` : ''}${a.place ? `, ${a.place}` : ''}. Bring the original documents.`,
      url: '/app/#/appointments/requests', tag: `appointment-${r._id}` }, { urgency: 'high' }));
  }
  return n;
}

// Requests still waiting for a price: one reminder each to the desk.
async function waiting(now) {
  const { services, stays } = await ReminderRepository.waiting(new Date(now.getTime() - WAIT_HOURS * 3600000));
  let n = 0;
  for (const r of services) {
    const s = byId(r.serviceId);
    n += await once(`waiting:${r._id}`, () => notifyStaff(r.ngoBranch, {
      title: 'Request waiting for you', body: `${s ? s.name : 'Appointment help'}: no quote yet. Set a fee for this service to quote it automatically next time.`, tag: `waiting-${r._id}` }));
  }
  for (const r of stays) {
    n += await once(`waiting:${r._id}`, () => notifyStaff(r.ngoBranch, {
      title: `${r.kind === 'car' ? 'Car hire' : 'Hotel'} request waiting for you`, body: `${r.summary || ''}: no quote yet.`, tag: `waiting-${r._id}` }));
  }
  return n;
}

// Monday morning: last week in numbers, to admins.
async function weekly(now) {
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 6) return 0;
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(to.getTime() - 7 * DAY);
  return once(`weekly:${iso(to)}`, async () => {
    const c = await ReminderRepository.weekCounts(from, to);
    const paid = c.bookings.reduce((m, b) => {
      for (const p of b.payments || []) if (p.status === 'success' && p.at && new Date(p.at) >= from && new Date(p.at) < to) m[b.currency] = (m[b.currency] || 0) + p.amountCents;
      return m;
    }, {});
    const money = Object.entries(paid).map(([cur, cents]) => `${cur} ${(cents / 100).toFixed(2)}`).join(', ') || 'no payments';
    await notifyStaff(null, { title: 'Your week', body: `${c.services + c.stays} requests, ${c.quotes} quotes, ${money}, ${c.agencies} new agencies.`, tag: 'weekly' }, { adminsOnly: true });
  });
}

async function runAll(now = new Date()) {
  const today = iso(now);
  const out = {};
  for (const [name, fn] of Object.entries({ quoteExpiry, passports, trips, staysTomorrow, appointmentsTomorrow })) {
    try { out[name] = await fn(today); } catch (e) { console.error(`[reminders] ${name} failed: ${e.message}`); out[name] = 0; }
  }
  for (const [name, fn] of Object.entries({ waiting, weekly })) {
    try { out[name] = await fn(now); } catch (e) { console.error(`[reminders] ${name} failed: ${e.message}`); out[name] = 0; }
  }
  return out;
}

module.exports = { runAll, quoteExpiry, passports, trips, staysTomorrow, appointmentsTomorrow, waiting, weekly, plus };
