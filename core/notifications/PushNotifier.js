// core/notifications/PushNotifier.js — concrete Strategy implementation.
// Sends a Web Push notification to the staff desk on every phone or browser
// where a coordinator (of the alert's branch, or without a branch) or an
// admin turned notifications on. If nobody can be reached the dispatcher
// falls back to the other channel.
const NotificationService = require('./NotificationService');
const UserRepository = require('../../modules/accounts/repositories/UserRepository');
const { notifyUsers } = require('../push/notify');

async function staffFor(branchId) {
  const [coordinators, admins] = await Promise.all([
    UserRepository.list({ role: 'coordinator', branchId: branchId || undefined }),
    UserRepository.list({ role: 'admin' }),
  ]);
  return [...coordinators, ...admins].filter(u => u.active !== false).map(u => String(u._id));
}

function text(alert) {
  if (alert.type === 'checkin') return { title: 'Missed check-in', body: 'A traveller did not confirm a check-in in time. Open the desk to follow up.' };
  const how = alert.triggerSource === 'shake' ? ' (shake)' : alert.triggerSource === 'checkin_timeout' ? ' (missed check-in)' : '';
  return { title: `SOS alert${how}`, body: 'A traveller needs help now. Open the desk for their location and details.' };
}

class PushNotifier extends NotificationService {
  async send(alert) {
    const staff = await staffFor(alert.ngoBranch);
    const sent = await notifyUsers(staff, { ...text(alert), url: '/app/desk.html', tag: `alert-${alert._id}` }, { app: 'desk', urgency: 'high' });
    if (sent > 0) console.log(`[PushNotifier] alert ${alert._id} pushed to ${sent} staff device(s)`);
    return { channel: 'push', deliveryStatus: sent > 0 ? 'sent' : 'failed' };
  }
}

module.exports = PushNotifier;
