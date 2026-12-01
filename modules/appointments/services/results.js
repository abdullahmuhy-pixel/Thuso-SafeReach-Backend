// modules/appointments/services/results.js — what happens when the worker
// reports a check: decide, store, fill the inbox. The worker never alerts
// anyone itself; all traveller-facing decisions are made here.
const AppointmentWatchRepository = require('../repositories/AppointmentWatchRepository');
const AppointmentAlertRepository = require('../repositories/AppointmentAlertRepository');
const { decide, buildAlerts } = require('./rules');
const { publish } = require('../../../core/events');

const workerState = { lastSeenAt: null, lastResultAt: null, results: 0 };

async function processResult(watchId, result, now = new Date()) {
  const w = await AppointmentWatchRepository.findById(watchId);
  if (!w || w.status !== 'active') return { watchId, skipped: true };

  const decision = decide(w, result, now);
  const alerts = decision.answered ? buildAlerts(w, decision) : [];
  await AppointmentWatchRepository.recordResult(w._id, {
    status: result.status, message: String(result.message || '').slice(0, 300), at: now,
    activeSlots: decision.activeSlots, answered: decision.answered,
    withSlots: decision.answered && decision.activeSlots.length > 0, alerted: alerts.length > 0,
  });
  for (const a of alerts) await AppointmentAlertRepository.create({ userId: w.userId, watchId: w._id, ...a });
  if (alerts.some(a => a.kind === 'available')) publish('appointment_slots', { id: w._id, branchId: w.ngoBranch });
  return { watchId, alerts: alerts.map(a => a.kind) };
}

module.exports = { processResult, workerState };
