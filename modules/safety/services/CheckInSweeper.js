// modules/safety/services/CheckInSweeper.js
// The SafeReach frontend times its own check-in countdown client-side, but
// that only works while the app is open (see the note in the check-in
// overlay UI). This sweep runs server-side every 30 seconds and catches
// any check-in that expired while the member's app was closed or their
// phone was offline, so escalation doesn't depend on the client being alive.
const CheckInRepository = require('../repositories/CheckInRepository');
const SOSAlertRepository = require('../repositories/SOSAlertRepository');
const IncidentRepository = require('../repositories/IncidentRepository');
const UserRepository = require('../../accounts/repositories/UserRepository');
const { dispatchAlert } = require('../../../core/notifications/NotificationDispatcher');
const { publish } = require('../../../core/events');

const SWEEP_INTERVAL_MS = 30 * 1000;
let sweepTimer = null;

async function sweepOnce() {
  const expired = await CheckInRepository.findAllExpiredActive();
  for (const checkIn of expired) {
    await CheckInRepository.markEscalated(checkIn._id);

    // Route the alert to the member's branch.
    const member = await UserRepository.findById(checkIn.userId);
    const ngoBranch = member ? member.ngoBranch || null : null;

    // Best estimate of where the member is: the last position their phone
    // reported during the check-in, otherwise where they started it.
    const est = estimateLocation(checkIn);

    const alert = await SOSAlertRepository.create({
      userId: checkIn.userId,
      checkInId: checkIn._id,
      triggerSource: 'checkin_timeout',
      lat: est.lat,
      lng: est.lng,
      ngoBranch,
    });

    await IncidentRepository.create({
      userId: checkIn.userId,
      type: 'checkin',
      description: `Check-in "${checkIn.destination || 'trip'}" (${checkIn.durationMinutes} min) expired without confirmation. ${est.note}`,
      severity: 'high',
      location: est.lat != null ? `${est.lat}, ${est.lng}` : 'Location not set',
      lat: est.lat,
      lng: est.lng,
      ngoBranch,
    });

    await dispatchAlert(alert);
    publish('checkin_escalated', { id: alert._id, branchId: ngoBranch });
    console.log(`[CheckInSweeper] Escalated check-in ${checkIn._id} -> alert ${alert._id}`);
  }
}

function estimateLocation(checkIn) {
  if (checkIn.lastLat != null && checkIn.lastLng != null) {
    const at = checkIn.lastLocationAt ? new Date(checkIn.lastLocationAt) : null;
    const mins = at ? Math.max(0, Math.round((Date.now() - at.getTime()) / 60000)) : null;
    const acc = checkIn.lastAccuracy != null ? ` (accuracy about ${checkIn.lastAccuracy} m)` : '';
    return {
      lat: checkIn.lastLat, lng: checkIn.lastLng, source: 'last_known',
      note: `Last known location${mins != null ? ` from ${mins} min before escalation` : ''}${acc}.`,
    };
  }
  if (checkIn.lat != null && checkIn.lng != null) {
    return { lat: checkIn.lat, lng: checkIn.lng, source: 'start', note: 'No location updates were received; this is where the check-in was started.' };
  }
  return { lat: null, lng: null, source: 'none', note: 'No location was shared.' };
}

function start() {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    sweepOnce().catch(err => console.error('[CheckInSweeper] Sweep failed:', err.message));
  }, SWEEP_INTERVAL_MS);
  console.log('[CheckInSweeper] Started — checking for expired check-ins every 30s');
}

function stop() {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}

module.exports = { start, stop, sweepOnce, estimateLocation };
