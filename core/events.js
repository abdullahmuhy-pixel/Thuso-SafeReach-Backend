// core/events.js — in-process event bus for live staff updates.
// Events carry only a type, an id, the branch and a time: never personal
// details. The desk refetches what it is allowed to see when told
// something changed, so branch scoping and permissions stay in one place
// (the normal API routes).
const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(500); // one listener per open staff desk

const TYPES = ['sos', 'sos_resolved', 'checkin_escalated', 'incident', 'incident_reviewed', 'appointment_slots', 'quote_accepted', 'payment_received', 'service_request', 'stay_request'];

function publish(type, { id = null, branchId = null } = {}) {
  if (!TYPES.includes(type)) throw new Error(`Unknown event type ${type}`);
  bus.emit('event', { type, id: id ? String(id) : null, branchId: branchId ? String(branchId) : null, at: new Date().toISOString() });
}

function subscribe(fn) {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

module.exports = { publish, subscribe, TYPES };
