// core/push/notify.js — send a notification to people's devices.
//
// Messages carry no personal details beyond what a lock screen may show
// ("Appointment slots open in Madrid"), and a link into the app where the
// signed-in person sees the rest. Sending never blocks or breaks the action
// that caused it.
const PushSubscriptionRepository = require('./PushSubscriptionRepository');
const webpush = require('./webpush');
const fcm = require('./fcm');

// Browsers get Web Push; the Android store app gets Firebase Cloud Messaging.
const defaultSender = (sub, msg, opts) => (sub.kind === 'fcm' ? fcm.send(sub, msg, opts) : webpush.send(sub, msg, opts));
let sender = defaultSender;
const setSender = fn => { sender = fn || defaultSender; };

const MAX_FAILURES = 5;

function message({ title, body, url = '/app/', tag = null }) {
  return {
    title: String(title || '').slice(0, 80),
    body: String(body || '').slice(0, 240),
    url: String(url || '/app/').startsWith('/') ? url : '/app/',
    tag: tag ? String(tag).slice(0, 60) : undefined,
  };
}

async function deliver(subs, msg, { urgency } = {}) {
  let sent = 0;
  await Promise.all(subs.map(async s => {
    try {
      const r = await sender(s, msg, { urgency });
      if (r.ok) { sent += 1; await PushSubscriptionRepository.markSent(s._id); }
      else if (r.gone) await PushSubscriptionRepository.removeEndpoint(s.endpoint);
      else if ((s.failures || 0) + 1 >= MAX_FAILURES) await PushSubscriptionRepository.removeEndpoint(s.endpoint);
      else await PushSubscriptionRepository.markFailed(s._id);
    } catch (e) {
      console.warn(`[push] could not send: ${e.message}`);
    }
  }));
  return sent;
}

// To travellers (the app) or staff (the desk).
async function notifyUsers(userIds, msg, { app = 'app', urgency = 'normal' } = {}) {
  try {
    const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
    if (!ids.length) return 0;
    const subs = await PushSubscriptionRepository.findByUsers(ids, app);
    if (!subs.length) return 0;
    return await deliver(subs, message(msg), { urgency });
  } catch (e) {
    console.warn(`[push] notify failed: ${e.message}`);
    return 0;
  }
}

// Staff devices (the desk): coordinators of the branch (or with no branch)
// and every admin. Loaded lazily: accounts is a module, push is core.
async function staffFor(branchId, { adminsOnly = false } = {}) {
  const UserRepository = require('../../modules/accounts/repositories/UserRepository');
  const [coordinators, admins] = await Promise.all([
    adminsOnly ? [] : UserRepository.list({ role: 'coordinator', branchId: branchId || undefined }),
    UserRepository.list({ role: 'admin' }),
  ]);
  return [...coordinators, ...admins].filter(u => u.active !== false).map(u => String(u._id));
}
async function notifyStaff(branchId, msg, { urgency = 'normal', adminsOnly = false } = {}) {
  try { return await notifyUsers(await staffFor(branchId, { adminsOnly }), { url: '/app/desk.html', ...msg }, { app: 'desk', urgency }); }
  catch (e) { console.warn(`[push] staff notify failed: ${e.message}`); return 0; }
}
const notifyStaffLater = (branchId, msg, opts) => { notifyStaff(branchId, msg, opts).catch(() => {}); };

// Fire and forget, for use inside request handlers.
const notifyLater = (userIds, msg, opts) => { notifyUsers(userIds, msg, opts).catch(() => {}); };

const quoteMessage = q => ({
  title: `Quote ${q.number || ''} is ready`.replace('  ', ' '),
  body: 'Open Trips to see the price, accept it and pay.',
  url: '/app/#/trips/quotes', tag: `quote-${q._id}`,
});
const statusMessage = (what, label, url, tag) => ({ title: `${what}: ${label || 'updated'}`, body: 'Open the app to see the details.', url, tag });

module.exports = { notifyUsers, notifyLater, notifyStaff, notifyStaffLater, staffFor, deliver, message, setSender, quoteMessage, statusMessage };
