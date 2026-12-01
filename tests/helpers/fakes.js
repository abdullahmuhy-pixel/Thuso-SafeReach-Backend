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

const state = { users: [], branches: [], alerts: [], incidents: [], checkIns: [], dispatched: [], priceWatches: [], priceAlerts: [], apptWatches: [], apptAlerts: [], failNext: new Set() };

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

const populate = userId => { const u = findUser(userId); return u ? { _id: u._id, fullName: u.fullName, phoneNumber: u.phoneNumber } : null; };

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

function reset() {
  for (const k of ['users', 'branches', 'alerts', 'incidents', 'checkIns', 'dispatched']) state[k].length = 0;
  state.priceWatches = [];
  state.priceAlerts = [];
  state.apptWatches = [];
  state.apptAlerts = [];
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
  replaceModule(projectFile('core/config/db'), async () => {});
  // The real rate limiters would start rejecting tests after 10 logins from
  // 127.0.0.1; they are a library concern, not something we are testing here.
  replaceModule(packageFile('express-rate-limit'), () => (req, res, next) => next());
}

module.exports = { state, reset, installAll, UserRepository, BranchRepository, PriceWatchRepository, PriceAlertRepository, AppointmentWatchRepository, AppointmentAlertRepository, ROOT };
