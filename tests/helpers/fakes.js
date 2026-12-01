// tests/helpers/fakes.js
// In-memory stand-ins for the repository layer, so the whole HTTP API can be
// tested (real Express, real routes, real middleware, real JWT + bcrypt) with
// no MongoDB connection. This is exactly what the repository pattern from the
// Task 1 design (Section 4.4) makes possible: swap the data layer, keep the API.
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');

let seq = 1;
const oid = () => (seq++).toString(16).padStart(24, '0'); // always a valid 24-char hex ObjectId

const state = { users: [], branches: [], alerts: [], incidents: [], checkIns: [], dispatched: [], priceWatches: [], priceAlerts: [], apptWatches: [], apptAlerts: [], serviceRequests: [], stayRequests: [], documents: [], documentBlobs: {}, documentFolders: [], agencyClients: [], customers: [], trips: [], quotes: [], bookings: [], counters: {}, pushSubs: [], agencyPlans: [], agencySubs: [], fees: [], reminders: new Set(), settings: {}, failNext: new Set() };

// Lets a test make one repository method throw once, to prove the API
// survives an unexpected failure instead of crashing.
const guard = name => { if (state.failNext.delete(name)) throw new Error('simulated failure in ' + name); };

const SECRET_FIELDS = ['passwordHash', 'totpSecret', 'totpPendingSecret', 'recoveryHashes'];
const withoutSecrets = u => { const c = { ...u }; SECRET_FIELDS.forEach(f => delete c[f]); return c; };

function decorate(u) {
  if (!u) return null;
  Object.defineProperty(u, 'toSafeJSON', {
    enumerable: false, configurable: true,
    value: () => ({
      id: u._id, fullName: u.fullName, phoneNumber: u.phoneNumber, role: u.role, createdAt: u.createdAt,
      ngoBranch: u.ngoBranch || null, active: u.active !== false, twoFactorEnabled: u.totpEnabled === true,
      accountType: u.accountType || 'individual', agencyName: u.agencyName || null,
    }),
  });
  return u;
}
const findUser = id => state.users.find(u => u._id === String(id));

const UserRepository = {
  async create(d) {
    guard('UserRepository.create');
    const u = {
      _id: oid(), createdAt: new Date(), active: true, passwordChangedAt: null, ngoBranch: null,
      totpEnabled: false, totpSecret: null, totpPendingSecret: null, recoveryHashes: [],
      totpLastStep: null, totpFailures: 0, totpLockedUntil: null, ...d,
    };
    state.users.push(u);
    return decorate(u);
  },
  async findByPhone(phoneNumber) { guard('UserRepository.findByPhone'); return decorate(state.users.find(u => u.phoneNumber === phoneNumber) || null); },
  async findById(id) { return decorate(findUser(id) || null); },
  async findByIdWith2FA(id) { return decorate(findUser(id) || null); },
  async findCoordinatorsByBranch(b) { return state.users.filter(u => u.role === 'coordinator' && u.ngoBranch === b); },
  async updateRole(id, role) { findUser(id).role = role; return decorate(findUser(id)); },
  async setActive(id, active) { findUser(id).active = active; return decorate(findUser(id)); },
  async setBranch(id, branchId) { findUser(id).ngoBranch = branchId; return decorate(findUser(id)); },
  async setAccountType(id, accountType, agencyName) { const u = findUser(id); u.accountType = accountType; u.agencyName = accountType === 'agency' ? agencyName : null; return decorate(u); },
  async updatePassword(id, passwordHash) { const u = findUser(id); u.passwordHash = passwordHash; u.passwordChangedAt = new Date(); return decorate(u); },
  async list({ role, branchId } = {}) {
    return state.users
      .filter(u => (!role || u.role === role) && (!branchId || !u.ngoBranch || String(u.ngoBranch) === String(branchId)))
      .map(withoutSecrets);
  },
  async setPendingSecret(id, s) { findUser(id).totpPendingSecret = s; },
  async enableTotp(id, secret, hashes, step) {
    Object.assign(findUser(id), { totpEnabled: true, totpSecret: secret, totpPendingSecret: null, recoveryHashes: hashes, totpLastStep: step, totpFailures: 0, totpLockedUntil: null });
  },
  async disableTotp(id, { revokeSessions = false } = {}) {
    const u = findUser(id);
    Object.assign(u, { totpEnabled: false, totpSecret: null, totpPendingSecret: null, recoveryHashes: [], totpLastStep: null, totpFailures: 0, totpLockedUntil: null });
    if (revokeSessions) u.passwordChangedAt = new Date();
  },
  async claimTotpStep(id, step) { const u = findUser(id); if (u.totpLastStep === null || u.totpLastStep < step) { u.totpLastStep = step; return true; } return false; },
  async consumeRecoveryHash(id, hash) { const u = findUser(id); const i = u.recoveryHashes.indexOf(hash); if (i < 0) return false; u.recoveryHashes.splice(i, 1); return true; },
  async resetTotpFailures(id) { const u = findUser(id); u.totpFailures = 0; u.totpLockedUntil = null; },
  async recordTotpFailure(id, limit, lockMs) {
    const u = findUser(id); u.totpFailures += 1;
    if (u.totpFailures >= limit) { u.totpFailures = 0; u.totpLockedUntil = new Date(Date.now() + lockMs); return true; }
    return false;
  },
};

const BranchRepository = {
  async list() { return [...state.branches].sort((a, b) => a.branchName.localeCompare(b.branchName)); },
  async findById(id) { return state.branches.find(b => b._id === String(id)) || null; },
  async findByName(name) { return state.branches.find(b => b.branchName === name) || null; },
  async create(d) { const b = { _id: oid(), ...d }; state.branches.push(b); return b; },
};

const populate = userId => { const u = findUser(userId); return u ? { _id: u._id, fullName: u.fullName, phoneNumber: u.phoneNumber, accountType: u.accountType || 'individual', agencyName: u.agencyName || null } : null; };

const SOSAlertRepository = {
  async create(d) {
    const a = { _id: oid(), status: 'active', triggeredAt: new Date(), resolvedBy: null, resolvedAt: null, ...d };
    state.alerts.push(a); return a;
  },
  async findById(id) { return state.alerts.find(a => a._id === String(id)) || null; },
  async findActive({ branchId } = {}) {
    return state.alerts
      .filter(a => a.status === 'active' && (!branchId || !a.ngoBranch || String(a.ngoBranch) === String(branchId)))
      .map(a => ({ ...a, userId: populate(a.userId) }));
  },
  async resolve(id, by) {
    const a = state.alerts.find(x => x._id === String(id)); if (!a) return null;
    Object.assign(a, { status: 'resolved', resolvedBy: by, resolvedAt: new Date() }); return a;
  },
};

const IncidentRepository = {
  async create(d) { const i = { _id: oid(), reportedAt: new Date(), reviewedBy: null, ...d }; state.incidents.push(i); return i; },
  async findById(id) { return state.incidents.find(i => i._id === String(id)) || null; },
  async findAll({ limit = 50, branchId } = {}) {
    return state.incidents
      .filter(i => !branchId || !i.ngoBranch || String(i.ngoBranch) === String(branchId))
      .slice(-limit).reverse().map(i => ({ ...i, userId: populate(i.userId) }));
  },
  async findByUser(userId) { return state.incidents.filter(i => String(i.userId) === String(userId)); },
  async markReviewed(id, by) { const i = state.incidents.find(x => x._id === String(id)); if (!i) return null; i.reviewedBy = by; return i; },
};

const CheckInRepository = {
  async create(d) { const c = { _id: oid(), status: 'active', startTime: new Date(), extendedMinutes: 0, extensionCount: 0, safeAt: null, escalatedAt: null, ngoBranch: null, lastLat: null, lastLng: null, lastAccuracy: null, lastLocationAt: null, locationTrail: [], safeLat: null, safeLng: null, ...d }; state.checkIns.push(c); return c; },
  async findById(id) { return state.checkIns.find(c => c._id === String(id)) || null; },
  async findActiveForUser(userId) { return state.checkIns.find(c => String(c.userId) === String(userId) && c.status === 'active') || null; },
  async markSafe(id, loc) { const c = state.checkIns.find(x => x._id === String(id)); c.status = 'safe'; c.safeAt = new Date(); if (loc) { c.safeLat = loc.lat; c.safeLng = loc.lng; c.lastLat = loc.lat; c.lastLng = loc.lng; c.lastAccuracy = loc.accuracy ?? null; c.lastLocationAt = c.safeAt; } return c; },
  async addLocation(id, { lat, lng, accuracy = null }) { const c = state.checkIns.find(x => x._id === String(id)); const at = new Date(); Object.assign(c, { lastLat: lat, lastLng: lng, lastAccuracy: accuracy, lastLocationAt: at }); c.locationTrail = [...(c.locationTrail || []), { lat, lng, accuracy, at }].slice(-50); return c; },
  async extend(id, minutes) { const c = state.checkIns.find(x => x._id === String(id)); c.expiresAt = new Date(c.expiresAt.getTime() + minutes * 60000); c.extendedMinutes += minutes; c.extensionCount += 1; return c; },
  async findAllExpiredActive() { return state.checkIns.filter(c => c.status === 'active' && c.expiresAt <= new Date()); },
  async markEscalated(id) { const c = state.checkIns.find(x => x._id === String(id)); c.status = 'escalated'; c.escalatedAt = new Date(); },
  async findAll({ limit = 50, branchId, status } = {}) {
    return state.checkIns
      .filter(c => (!branchId || !c.ngoBranch || String(c.ngoBranch) === String(branchId)) && (!status || c.status === status))
      .slice(-limit).reverse().map(c => ({ ...c, userId: populate(c.userId) }));
  },
  async findByUser(userId) { return state.checkIns.filter(c => String(c.userId) === String(userId)).reverse(); },
};

const NotificationDispatcher = { dispatchAlert: async alert => { state.dispatched.push(alert); } };

const SubscriptionRepository = {
  async plans() {
    if (!state.agencyPlans.length) state.agencyPlans = require('../../modules/agency/services/plans').DEFAULT_PLANS.map(p => ({ _id: oid(), active: true, ...p }));
    return clone([...state.agencyPlans].sort((a, b) => a.maxClients - b.maxClients));
  },
  async updatePlan(code, fields) { const p = state.agencyPlans.find(x => x.code === code); if (!p) return null; Object.assign(p, clone(fields)); return clone(p); },
  async findByUser(userId) { const s = state.agencySubs.find(x => x.userId === String(userId)); return s ? clone(s) : null; },
  async createIfMissing(userId, fields) {
    let s = state.agencySubs.find(x => x.userId === String(userId));
    if (!s) { s = { _id: oid(), nextPlanCode: null, pending: null, history: [], ...clone(fields), userId: String(userId) }; state.agencySubs.push(s); }
    return clone(s);
  },
  async update(userId, fields, event = null) {
    const s = state.agencySubs.find(x => x.userId === String(userId)); if (!s) return null;
    Object.assign(s, clone(fields)); if (event) s.history.push({ at: new Date(), ...clone(event) });
    return clone(s);
  },
  async findByPendingQuote(qid) { const s = state.agencySubs.find(x => x.pending && String(x.pending.quoteId) === String(qid)); return s ? clone(s) : null; },
  async list() {
    return state.agencySubs.map(s => { const u = state.users.find(x => String(x._id) === s.userId); return { ...clone(s), userId: u ? { _id: u._id, fullName: u.fullName, agencyName: u.agencyName, phoneNumber: u.phoneNumber } : s.userId }; });
  },
  async listPaid() { return clone(state.agencySubs.filter(s => s.status === 'active')); },
  async deleteByUser(userId) { state.agencySubs = state.agencySubs.filter(s => s.userId !== String(userId)); },
};

const FeeRepository = {
  async list() { return clone(state.fees); },
  async find(key) { const f = state.fees.find(x => x.key === key); return f ? clone(f) : null; },
  async set(key, fields) { let f = state.fees.find(x => x.key === key); if (!f) { f = { _id: oid(), key }; state.fees.push(f); } Object.assign(f, clone(fields)); return clone(f); },
  async remove(key) { state.fees = state.fees.filter(x => x.key !== key); },
};

// Reminder lookups read the other fakes' state.
const ReminderRepository = {
  async claim(key) { if (state.reminders.has(key)) return false; state.reminders.add(key); return true; },
  async quotesExpiringOn(date) {
    return state.quotes.filter(q => q.status === 'sent' && q.validUntil === date).map(q => ({ ...clone(q), customerId: clone(state.customers.find(c => c._id === String(q.customerId)) || null) }));
  },
  async customersWithPassportExpiring(before) { return clone(state.customers.filter(c => c.userId && c.passportExpiry && c.passportExpiry <= before)); },
  async tripsStartingOn(date) {
    return state.trips.filter(t => t.startDate === date && t.status !== 'cancelled').map(t => ({ ...clone(t), customerId: clone(state.customers.find(c => c._id === String(t.customerId)) || null) }));
  },
  async staysBookedFrom(date) { return clone(state.stayRequests.filter(r => r.status === 'booked' && ((r.hotel && r.hotel.checkIn === date) || (r.car && r.car.pickupDate === date)))); },
  async appointmentsOn(date) { return clone(state.serviceRequests.filter(r => r.status === 'booked' && r.appointment && r.appointment.date === date)); },
  async waiting(before) {
    const old = r => r.status === 'new' && !r.quoteId && new Date(r.createdAt) <= before;
    return { services: clone(state.serviceRequests.filter(old)), stays: clone(state.stayRequests.filter(old)) };
  },
  async weekCounts() { return { services: state.serviceRequests.length, stays: state.stayRequests.length, quotes: state.quotes.length, bookings: clone(state.bookings), agencies: state.users.filter(u => u.accountType === 'agency').length }; },
};

const SettingRepository = {
  async get(key) { return key in state.settings ? clone(state.settings[key]) : null; },
  async set(key, value) { state.settings[key] = clone(value); return value; },
};

const PushSubscriptionRepository = {
  async upsert(d) {
    const i = state.pushSubs.findIndex(s => s.endpoint === d.endpoint);
    const s = { _id: i >= 0 ? state.pushSubs[i]._id : oid(), failures: 0, lastSentAt: null, kind: 'web', platform: 'web', ...d, userId: String(d.userId) };
    if (i >= 0) state.pushSubs[i] = s; else state.pushSubs.push(s);
    return s;
  },
  async findByUsers(ids, app = null) { const set = new Set(ids.map(String)); return state.pushSubs.filter(s => set.has(s.userId) && (!app || s.app === app)).map(s => ({ ...s })); },
  async findByUser(id) { return state.pushSubs.filter(s => s.userId === String(id)).map(s => ({ ...s })); },
  async removeEndpoint(endpoint, userId = null) { state.pushSubs = state.pushSubs.filter(s => !(s.endpoint === endpoint && (!userId || s.userId === String(userId)))); },
  async markSent(id) { const s = state.pushSubs.find(x => x._id === String(id)); if (s) { s.lastSentAt = new Date(); s.failures = 0; } },
  async markFailed(id) { const s = state.pushSubs.find(x => x._id === String(id)); if (s) s.failures += 1; },
  async deleteByUser(id) { state.pushSubs = state.pushSubs.filter(s => s.userId !== String(id)); },
};

const findWatch = id => state.priceWatches.find(w => w._id === String(id)) || null;
const PriceWatchRepository = {
  async create(d) {
    const w = { _id: oid(), status: 'active', lowestPrice: null, lowestAt: null, lastPrice: null, lastCheckedAt: null,
      nextCheckAt: new Date(), lastAlertAt: null, lastAlertPrice: null, history: [], createdAt: new Date(), ...d };
    state.priceWatches.push(w); return { ...w };
  },
  async findById(id) { const w = findWatch(id); return w ? { ...w } : null; },
  async findByUser(userId) {
    return state.priceWatches.filter(w => String(w.userId) === String(userId)).reverse().map(({ history, ...w }) => w);
  },
  async countActiveByUser(userId) { return state.priceWatches.filter(w => String(w.userId) === String(userId) && w.status === 'active').length; },
  async findDue(limit = 20, now = new Date()) {
    return state.priceWatches.filter(w => w.status === 'active' && w.nextCheckAt <= now).slice(0, limit).map(w => ({ ...w }));
  },
  async update(id, fields) { const w = findWatch(id); if (!w) return null; Object.assign(w, fields); return { ...w }; },
  async recordCheck(id, { price, at, nextCheckAt, lowestPrice, lowestAt }) {
    const w = findWatch(id);
    Object.assign(w, { lastCheckedAt: at, nextCheckAt, lastPrice: price });
    if (lowestPrice !== undefined) Object.assign(w, { lowestPrice, lowestAt });
    if (price !== null) w.history = [...w.history, { at, price }].slice(-120);
    return { ...w };
  },
  async remove(id) { state.priceWatches = state.priceWatches.filter(w => w._id !== String(id)); },
};

const PriceAlertRepository = {
  async create(d) { const a = { _id: oid(), read: false, createdAt: new Date(), ...d }; state.priceAlerts.push(a); return a; },
  async findByUser(userId, { unreadOnly = false } = {}) {
    return state.priceAlerts.filter(a => String(a.userId) === String(userId) && (!unreadOnly || !a.read)).reverse();
  },
  async markRead(id, userId) {
    const a = state.priceAlerts.find(x => x._id === String(id) && String(x.userId) === String(userId));
    if (!a) return null; a.read = true; return a;
  },
};

// Appointment watches: identityEnc behaves like select:false (hidden unless asked for).
const findAppt = id => state.apptWatches.find(w => w._id === String(id)) || null;
const hideIdentity = ({ identityEnc, ...w }) => ({ ...w, activeSlots: [...(w.activeSlots || [])], checks: { ...w.checks } });
const AppointmentWatchRepository = {
  async create(d) {
    const w = { _id: oid(), status: 'active', office: 'any', depth: 'offices', filters: {}, label: null, realertMinutes: 30,
      notifyGone: true, lastStatus: null, lastMessage: null, lastCheckedAt: null, lastAlertAt: null, activeSlots: [],
      checks: { total: 0, answered: 0, withSlots: 0 }, createdAt: new Date(), updatedAt: new Date(), ...d };
    state.apptWatches.push(w); return hideIdentity(w);
  },
  async findById(id) { const w = findAppt(id); return w ? hideIdentity(w) : null; },
  async findByUser(userId) { return state.apptWatches.filter(w => String(w.userId) === String(userId)).reverse().map(hideIdentity); },
  async countActiveByUser(userId) { return state.apptWatches.filter(w => String(w.userId) === String(userId) && w.status === 'active').length; },
  async findActiveWithIdentity() { return state.apptWatches.filter(w => w.status === 'active').map(w => ({ ...w })); },
  async update(id, fields) { const w = findAppt(id); if (!w) return null; Object.assign(w, fields, { updatedAt: new Date() }); return hideIdentity(w); },
  async recordResult(id, { status, message, at, activeSlots, answered, withSlots, alerted }) {
    const w = findAppt(id);
    Object.assign(w, { lastStatus: status, lastMessage: message, lastCheckedAt: at });
    if (answered) w.activeSlots = activeSlots;
    if (alerted) w.lastAlertAt = at;
    w.checks.total += 1; if (answered) w.checks.answered += 1; if (withSlots) w.checks.withSlots += 1;
    return hideIdentity(w);
  },
  async remove(id) { state.apptWatches = state.apptWatches.filter(w => w._id !== String(id)); },
  async listForDesk({ branchId } = {}) {
    return state.apptWatches
      .filter(w => !branchId || !w.ngoBranch || String(w.ngoBranch) === String(branchId))
      .map(w => ({ ...hideIdentity(w), userId: populate(w.userId) }));
  },
};

const AppointmentAlertRepository = {
  async create(d) { const a = { _id: oid(), read: false, createdAt: new Date(), ...d }; state.apptAlerts.push(a); return a; },
  async findByUser(userId, { unreadOnly = false } = {}) {
    return state.apptAlerts.filter(a => String(a.userId) === String(userId) && (!unreadOnly || !a.read)).reverse();
  },
  async markRead(id, userId) {
    const a = state.apptAlerts.find(x => x._id === String(id) && String(x.userId) === String(userId));
    if (!a) return null; a.read = true; return a;
  },
};

// Agency: customerId is "populated" on reads like Mongoose does.
const clone = o => JSON.parse(JSON.stringify(o));
const custRef = id => { const c = state.customers.find(x => x._id === String(id)); return c ? { _id: c._id, fullName: c.fullName, phoneNumber: c.phoneNumber, email: c.email } : id; };
const withCust = r => (r ? { ...clone(r), customerId: custRef(r.customerId) } : null);
const inScope = (r, branchId) => !branchId || !r.ngoBranch || String(r.ngoBranch) === String(branchId);
const byId = (list, id) => list.find(x => x._id === String(id)) || null;
const AgencyRepository = {
  async nextNumber(prefix, year = new Date().getUTCFullYear()) {
    const k = `${prefix}-${year}`; state.counters[k] = (state.counters[k] || 0) + 1;
    return `${k}-${String(state.counters[k]).padStart(4, '0')}`;
  },
  async createCustomer(d) { const c = { _id: oid(), userId: null, createdAt: new Date(), updatedAt: new Date(), ...clone(d) }; state.customers.push(c); return clone(c); },
  async findCustomer(id) { const c = byId(state.customers, id); return c ? clone(c) : null; },
  async updateCustomer(id, f) { const c = byId(state.customers, id); Object.assign(c, clone(f)); return clone(c); },
  async listCustomers({ branchId, q } = {}) {
    return state.customers.filter(c => inScope(c, branchId) && (!q || [c.fullName, c.phoneNumber, c.email].some(v => v && v.toLowerCase().includes(q.toLowerCase())))).map(clone);
  },
  async customersForUser(userId) { return state.customers.filter(c => c.userId && String(c.userId) === String(userId)).map(clone); },
  async passportsExpiringBefore(date, branchId) { return state.customers.filter(c => inScope(c, branchId) && c.passportExpiry && c.passportExpiry <= date).map(clone); },
  async createTrip(d) { const t = { _id: oid(), status: 'planning', items: [], createdAt: new Date(), ...clone(d) }; state.trips.push(t); return withCust(t); },
  async findTrip(id) { return withCust(byId(state.trips, id)); },
  async updateTrip(id, f) { const t = byId(state.trips, id); Object.assign(t, clone(f)); return withCust(t); },
  async listTrips({ branchId, customerId, status } = {}) {
    return state.trips.filter(t => inScope(t, branchId) && (!customerId || t.customerId === String(customerId)) && (!status || t.status === status)).map(withCust);
  },
  async tripsForCustomers(ids) { return state.trips.filter(t => ids.includes(t.customerId) && t.status !== 'cancelled').map(clone); },
  async addTripItem(id, item) { const t = byId(state.trips, id); t.items.push({ _id: oid(), ...clone(item) }); return withCust(t); },
  async removeTripItem(id, itemId) { const t = byId(state.trips, id); t.items = t.items.filter(i => i._id !== String(itemId)); return withCust(t); },
  async createQuote(d) { const q = { _id: oid(), status: 'draft', createdAt: new Date(), ...clone(d), customerId: String(d.customerId), tripId: d.tripId ? String(d.tripId) : null }; state.quotes.push(q); return withCust(q); },
  async findQuote(id) { return withCust(byId(state.quotes, id)); },
  async updateQuote(id, f) { const q = byId(state.quotes, id); Object.assign(q, clone(f)); return withCust(q); },
  async listQuotes({ branchId, customerId, status } = {}) {
    return state.quotes.filter(q => inScope(q, branchId) && (!customerId || q.customerId === String(customerId)) && (!status || q.status === status)).map(withCust);
  },
  async quotesForCustomers(ids) { return state.quotes.filter(q => ids.includes(q.customerId) && ['sent', 'accepted', 'declined'].includes(q.status)).map(clone); },
  async createBooking(d) { const b = { _id: oid(), status: 'awaiting_payment', payments: [], createdAt: new Date(), ...clone(d), customerId: String(d.customerId) }; state.bookings.push(b); return clone(b); },
  async findBooking(id) { return withCust(byId(state.bookings, id)); },
  async listBookings({ branchId, customerId, status } = {}) {
    return state.bookings.filter(b => inScope(b, branchId) && (!customerId || b.customerId === String(customerId)) && (!status || b.status === status)).map(withCust);
  },
  async bookingsForCustomers(ids) { return state.bookings.filter(b => ids.includes(b.customerId)).map(clone); },
  async findBookingByPaymentRef(ref) { return withCust(state.bookings.find(b => b.payments.some(p => p.reference === ref)) || null); },
  async addPayment(id, p) { const b = byId(state.bookings, id); b.payments.push({ _id: oid(), ...clone(p) }); return clone(b); },
  async markPaymentSuccess(id, ref) {
    const b = byId(state.bookings, id); const p = b && b.payments.find(x => x.reference === ref && x.status === 'pending');
    if (!p) return null; p.status = 'success'; return clone(b);
  },
  async setBookingStatus(id, status) { const b = byId(state.bookings, id); b.status = status; return clone(b); },
  async quotesBetween(from, to, branchId) { return state.quotes.filter(q => inScope(q, branchId)).map(clone); },
  async bookingsBetween(from, to, branchId) { return state.bookings.filter(b => inScope(b, branchId)).map(clone); },
};

// Assisted booking requests: userId and agentId are "populated" on reads.
const withPeople = r => (r ? { ...clone(r), userId: populate(r.userId) || r.userId, agentId: r.agentId ? (populate(r.agentId) || r.agentId) : null } : null);
const ServiceRequestRepository = {
  async findByQuote(qid) { const r = state.serviceRequests.find(x => x.quoteId && String(x.quoteId) === String(qid)); return r ? clone(r) : null; },
  async create(d) {
    const r = { _id: oid(), status: 'new', agentId: null, appointment: null, quoteId: null, history: [], createdAt: new Date(), updatedAt: new Date(), ...clone(d), userId: String(d.userId), ngoBranch: d.ngoBranch ? String(d.ngoBranch) : null };
    state.serviceRequests.push(r); return clone(r);
  },
  async findById(id) { return withPeople(byId(state.serviceRequests, id)); },
  async findByUser(userId) { return state.serviceRequests.filter(r => r.userId === String(userId)).reverse().map(clone); },
  async countOpenByUser(userId) { return state.serviceRequests.filter(r => r.userId === String(userId) && ['new', 'in_progress', 'booked'].includes(r.status)).length; },
  async update(id, fields, entry) {
    const r = byId(state.serviceRequests, id);
    Object.assign(r, clone(fields), { updatedAt: new Date() });
    if (fields.agentId) r.agentId = String(fields.agentId);
    if (entry) r.history.push(clone(entry));
    return withPeople(r);
  },
  async listForDesk({ branchId, status, country } = {}) {
    return state.serviceRequests.filter(r => inScope(r, branchId) && (!status || r.status === status) && (!country || r.country === country)).reverse().map(withPeople);
  },
};

// Hotel and car hire requests: same shape as booking requests.
const StayRequestRepository = {
  async findByQuote(qid) {
    const r = state.stayRequests.find(x => x.quoteId && String(x.quoteId) === String(qid)); if (!r) return null;
    const u = state.users.find(x => String(x._id) === r.userId);
    return { ...clone(r), userId: u ? { _id: u._id, fullName: u.fullName, phoneNumber: u.phoneNumber } : r.userId };
  },
  async create(d) {
    const r = { _id: oid(), status: 'new', agentId: null, quoteId: null, reference: null, history: [], createdAt: new Date(), updatedAt: new Date(), ...clone(d), userId: String(d.userId), clientId: d.clientId ? String(d.clientId) : null, ngoBranch: d.ngoBranch ? String(d.ngoBranch) : null };
    state.stayRequests.push(r); return clone(r);
  },
  async findById(id) { return withPeople(byId(state.stayRequests, id)); },
  async findByUser(userId) { return state.stayRequests.filter(r => r.userId === String(userId) && r.status !== 'awaiting_payment').reverse().map(clone); },
  async countOpenByUser(userId) { return state.stayRequests.filter(r => r.userId === String(userId) && ['new', 'in_progress', 'quoted', 'booked'].includes(r.status)).length; },
  async update(id, fields, entry) {
    const r = byId(state.stayRequests, id);
    Object.assign(r, clone(fields), { updatedAt: new Date() });
    if (fields.agentId) r.agentId = String(fields.agentId);
    if (fields.quoteId) r.quoteId = String(fields.quoteId);
    if (entry) r.history.push(clone(entry));
    return withPeople(r);
  },
  async listForDesk({ branchId, status, kind } = {}) {
    return state.stayRequests.filter(r => inScope(r, branchId) && (!status || r.status === status) && (!kind || r.kind === kind)).reverse().map(withPeople);
  },
  async deleteByClient(userId, clientId) { const before = state.stayRequests.length; state.stayRequests = state.stayRequests.filter(r => !(r.userId === String(userId) && r.clientId === String(clientId))); return before - state.stayRequests.length; },
};

// Uploaded documents: metadata, encrypted bytes and "not applicable" lists.
const sameFolder = (a, k) => String(a.ownerId) === String(k.ownerId) && String(a.clientId || null) === String(k.clientId || null) && a.serviceId === k.serviceId;
const DocumentRepository = {
  async create(meta, encrypted) {
    const d = { _id: oid(), status: 'uploaded', reviewNote: null, reviewedBy: null, createdAt: new Date(), updatedAt: new Date(), ...clone(meta), ownerId: String(meta.ownerId), clientId: meta.clientId ? String(meta.clientId) : null, ngoBranch: meta.ngoBranch ? String(meta.ngoBranch) : null };
    state.documents.push(d); state.documentBlobs[d._id] = Buffer.from(encrypted); return clone(d);
  },
  async findById(id) { const d = byId(state.documents, id); return d ? clone(d) : null; },
  async blob(id) { return state.documentBlobs[String(id)] || null; },
  async listFolder(k) { return state.documents.filter(d => sameFolder(d, k)).map(clone); },
  async countFolder(k) { return state.documents.filter(d => sameFolder(d, k)).length; },
  async bytesForOwner(ownerId) { return state.documents.filter(d => d.ownerId === String(ownerId)).reduce((a, d) => a + d.size, 0); },
  async update(id, fields) { const d = byId(state.documents, id); Object.assign(d, clone(fields), { updatedAt: new Date() }); if (fields.reviewedBy) d.reviewedBy = String(fields.reviewedBy); return clone(d); },
  async remove(id) { state.documents = state.documents.filter(d => d._id !== String(id)); delete state.documentBlobs[String(id)]; },
  async notApplicable(k) { const f = state.documentFolders.find(x => sameFolder(x, k)); return f ? [...f.notApplicable] : []; },
  async setNotApplicable(k, key, value) {
    let f = state.documentFolders.find(x => sameFolder(x, k));
    if (!f) { f = { ownerId: String(k.ownerId), clientId: k.clientId ? String(k.clientId) : null, serviceId: k.serviceId, notApplicable: [] }; state.documentFolders.push(f); }
    f.notApplicable = value ? [...new Set([...f.notApplicable, key])] : f.notApplicable.filter(x => x !== key);
    return [...f.notApplicable];
  },
  async deleteByUser(userId) {
    const mine = state.documents.filter(d => d.ownerId === String(userId));
    mine.forEach(d => delete state.documentBlobs[d._id]);
    state.documents = state.documents.filter(d => d.ownerId !== String(userId));
    state.documentFolders = state.documentFolders.filter(f => f.ownerId !== String(userId));
    return mine.length;
  },
  async deleteByClient(ownerId, clientId) {
    const mine = state.documents.filter(d => d.ownerId === String(ownerId) && d.clientId === String(clientId));
    mine.forEach(d => delete state.documentBlobs[d._id]);
    state.documents = state.documents.filter(d => !mine.includes(d));
    state.documentFolders = state.documentFolders.filter(f => !(f.ownerId === String(ownerId) && f.clientId === String(clientId)));
    return mine.length;
  },
};

// Agency accounts' clients.
const AgencyClientRepository = {
  async create(d) { const c = { _id: oid(), createdAt: new Date(), updatedAt: new Date(), phoneNumber: null, email: null, reference: null, notes: null, ...clone(d), ownerId: String(d.ownerId) }; state.agencyClients.push(c); return clone(c); },
  async findById(id) { const c = byId(state.agencyClients, id); return c ? clone(c) : null; },
  async findOwned(ownerId, id) { const c = byId(state.agencyClients, id); return c && c.ownerId === String(ownerId) ? clone(c) : null; },
  async listByOwner(ownerId) { return state.agencyClients.filter(c => c.ownerId === String(ownerId)).sort((a, b) => a.fullName.localeCompare(b.fullName)).map(clone); },
  async countByOwner(ownerId) { return state.agencyClients.filter(c => c.ownerId === String(ownerId)).length; },
  async update(id, fields) { const c = byId(state.agencyClients, id); Object.assign(c, clone(fields), { updatedAt: new Date() }); return clone(c); },
  async remove(id) { state.agencyClients = state.agencyClients.filter(c => c._id !== String(id)); },
  async findByIds(ids) { const set = new Set(ids.map(String)); return state.agencyClients.filter(c => set.has(c._id)).map(clone); },
  async deleteByUser(userId) { const n = state.agencyClients.filter(c => c.ownerId === String(userId)).length; state.agencyClients = state.agencyClients.filter(c => c.ownerId !== String(userId)); return n; },
};

// Account deletion: each fake removes the user's own records like deleteMany.
const dropByUser = key => async userId => { const before = state[key].length; state[key] = state[key].filter(r => String(r.userId && r.userId._id ? r.userId._id : r.userId) !== String(userId)); return before - state[key].length; };
SOSAlertRepository.deleteByUser = dropByUser('alerts');
IncidentRepository.deleteByUser = dropByUser('incidents');
CheckInRepository.deleteByUser = dropByUser('checkIns');
PriceWatchRepository.deleteByUser = dropByUser('priceWatches');
PriceAlertRepository.deleteByUser = dropByUser('priceAlerts');
AppointmentWatchRepository.deleteByUser = dropByUser('apptWatches');
AppointmentAlertRepository.deleteByUser = dropByUser('apptAlerts');
ServiceRequestRepository.deleteByUser = dropByUser('serviceRequests');
StayRequestRepository.deleteByUser = dropByUser('stayRequests');
AgencyRepository.linkUnlinkedByPhone = async (phoneNumber, userId) => { let n = 0; for (const c of state.customers) if (c.phoneNumber === phoneNumber && !c.userId) { c.userId = String(userId); n++; } return n; };
AgencyRepository.unlinkUser = async userId => { let n = 0; for (const c of state.customers) if (c.userId && String(c.userId) === String(userId)) { c.userId = null; n++; } return n; };
UserRepository.remove = async id => { state.users.splice(state.users.findIndex(u => u._id === String(id)), 1); };

function reset() {
  for (const k of ['users', 'branches', 'alerts', 'incidents', 'checkIns', 'dispatched']) state[k].length = 0;
  state.priceWatches = [];
  state.priceAlerts = [];
  state.apptWatches = [];
  state.apptAlerts = [];
  state.serviceRequests = [];
  state.stayRequests = [];
  state.documents = [];
  state.documentBlobs = {};
  state.documentFolders = [];
  state.agencyClients = [];
  for (const k of ['customers', 'trips', 'quotes', 'bookings']) state[k] = [];
  state.pushSubs = [];
  state.agencyPlans = [];
  state.agencySubs = [];
  state.fees = [];
  state.reminders = new Set();
  state.settings = {};
  require('../../core/settings/commission')._clear();
  state.counters = {};
  state.failNext.clear();
}

// Replace modules in Node's require cache so the real route code receives the
// fakes (and third-party pieces we don't want hitting the network/DB).
function replaceModule(resolvedFile, exports) {
  const m = new Module(resolvedFile, null);
  m.filename = resolvedFile; m.loaded = true; m.exports = exports;
  require.cache[resolvedFile] = m;
}
const projectFile = rel => require.resolve(path.join(ROOT, rel));
const packageFile = name => require.resolve(name, { paths: [ROOT] });

function installAll() {
  replaceModule(projectFile('modules/accounts/repositories/UserRepository'), UserRepository);
  replaceModule(projectFile('modules/accounts/repositories/BranchRepository'), BranchRepository);
  replaceModule(projectFile('modules/safety/repositories/SOSAlertRepository'), SOSAlertRepository);
  replaceModule(projectFile('modules/safety/repositories/IncidentRepository'), IncidentRepository);
  replaceModule(projectFile('modules/safety/repositories/CheckInRepository'), CheckInRepository);
  replaceModule(projectFile('core/notifications/NotificationDispatcher'), NotificationDispatcher);
  replaceModule(projectFile('modules/flights/repositories/PriceWatchRepository'), PriceWatchRepository);
  replaceModule(projectFile('modules/flights/repositories/PriceAlertRepository'), PriceAlertRepository);
  replaceModule(projectFile('modules/appointments/repositories/AppointmentWatchRepository'), AppointmentWatchRepository);
  replaceModule(projectFile('modules/appointments/repositories/AppointmentAlertRepository'), AppointmentAlertRepository);
  replaceModule(projectFile('modules/appointments/repositories/ServiceRequestRepository'), ServiceRequestRepository);
  replaceModule(projectFile('modules/appointments/repositories/DocumentRepository'), DocumentRepository);
  replaceModule(projectFile('modules/appointments/repositories/AgencyClientRepository'), AgencyClientRepository);
  replaceModule(projectFile('modules/agency/repositories/AgencyRepository'), AgencyRepository);
  replaceModule(projectFile('modules/stays/repositories/StayRequestRepository'), StayRequestRepository);
  replaceModule(projectFile('core/push/PushSubscriptionRepository'), PushSubscriptionRepository);
  replaceModule(projectFile('modules/agency/repositories/SubscriptionRepository'), SubscriptionRepository);
  replaceModule(projectFile('modules/agency/repositories/FeeRepository'), FeeRepository);
  replaceModule(projectFile('modules/reminders/repositories/ReminderRepository'), ReminderRepository);
  replaceModule(projectFile('core/settings/SettingRepository'), SettingRepository);
  replaceModule(projectFile('core/config/db'), async () => {});
  // The real rate limiters would start rejecting tests after 10 logins from
  // 127.0.0.1; they are a library concern, not something we are testing here.
  replaceModule(packageFile('express-rate-limit'), () => (req, res, next) => next());
}

module.exports = { state, reset, installAll, UserRepository, BranchRepository, PriceWatchRepository, PriceAlertRepository, AppointmentWatchRepository, AppointmentAlertRepository, ServiceRequestRepository, DocumentRepository, AgencyClientRepository, AgencyRepository, StayRequestRepository, PushSubscriptionRepository, SubscriptionRepository, FeeRepository, ReminderRepository, SettingRepository, ROOT };
