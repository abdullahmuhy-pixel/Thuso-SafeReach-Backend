// Service catalogue and assisted-booking rules (pure functions, no server).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { SERVICES, COUNTRIES, CATEGORIES, byId, publicServices } = require('../modules/appointments/services/serviceCatalog');
const { validateRequest, validateUpdate, travellerView, isDate, TRANSITIONS } = require('../modules/appointments/services/requests');

const TODAY = '2026-12-01';
const ok = (extra = {}) => ({ serviceId: 'ng_passport', consent: true, ...extra });

describe('service catalogue', () => {
  it('has unique ids, known countries and categories, and valid modes', () => {
    assert.equal(new Set(SERVICES.map(s => s.id)).size, SERVICES.length);
    for (const s of SERVICES) {
      assert.ok(COUNTRIES[s.country], s.id);
      assert.ok(CATEGORIES[s.category], s.id);
      assert.ok(s.modes.length && s.modes.every(m => ['alerts', 'assisted', 'guide'].includes(m)), s.id);
      assert.ok(!(s.modes.includes('guide') && s.modes.includes('assisted')), s.id);
      for (const c of s.alsoIn || []) assert.ok(COUNTRIES[c] && c !== s.country, s.id);
      assert.ok(['high', 'medium', 'low'].includes(s.demand), s.id);
    }
  });

  it('gives every service an official https link and dated sources', () => {
    for (const s of SERVICES) {
      assert.match(s.officialUrl, /^https:\/\//, s.id);
      assert.ok(s.sources.length >= 1, s.id);
      for (const src of s.sources) {
        assert.match(src.url, /^https:\/\//, s.id);
        assert.ok(isDate(src.checkedOn), s.id);
      }
      assert.ok(s.officialFee && s.weDo.length && s.youDo.length && s.documents.length, s.id);
    }
  });

  it('covers Nigeria\'s main services', () => {
    const ng = SERVICES.filter(s => s.country === 'NG').map(s => s.id);
    for (const id of ['ng_passport', 'ng_passport_abroad', 'ng_police_certificate', 'ng_drivers_licence', 'ng_nin', 'ng_uk_visa', 'ng_us_visa']) assert.ok(ng.includes(id), id);
    assert.equal(COUNTRIES.NG.status, 'live');
  });

  it('covers South Africa\'s main services', () => {
    const za = SERVICES.filter(s => s.country === 'ZA').map(s => s.id);
    for (const id of ['za_smart_id_passport', 'za_dirco_legalisation', 'za_police_clearance', 'za_driving_licence', 'za_visa_permit', 'za_uk_visa', 'za_us_visa']) assert.ok(za.includes(id), id);
    assert.equal(COUNTRIES.ZA.status, 'live');
    assert.deepEqual(byId('za_us_visa').locations, ['Johannesburg', 'Cape Town']); // Durban ended 1 Aug 2026
  });

  it('covers the UK, and never offers to book where the law forbids it', () => {
    const gb = publicServices('GB').map(s => s.id);
    for (const id of ['gb_passport_urgent', 'gb_driving_test', 'gb_ukvcas', 'gb_life_in_uk_test', 'gb_za_passport', 'gb_za_civic', 'ng_passport_abroad']) assert.ok(gb.includes(id), id);
    assert.equal(COUNTRIES.GB.status, 'live');
    // Booking a UK driving test for someone else is illegal since 12 May 2026;
    // UK immigration services need a regulated adviser.
    for (const id of ['gb_driving_test', 'gb_ukvcas']) assert.deepEqual(byId(id).modes, ['guide'], id);
    assert.equal(validateRequest(ok({ serviceId: 'gb_driving_test' }), TODAY).ok, false);
    // UK visa help from abroad covers logistics only and says so.
    for (const id of ['ng_uk_visa', 'za_uk_visa', 'gb_ukvcas']) assert.ok(byId(id).notes.some(n => /Immigration Advice Authority/.test(n)), id);
  });

  it('marks systems that must be booked on the traveller\'s own profile', () => {
    for (const s of SERVICES) assert.ok(s.bookWith === undefined || s.bookWith === 'you', s.id);
    assert.equal(byId('za_smart_id_passport').bookWith, 'you');
    assert.equal(byId('za_driving_licence').bookWith, 'you');
  });

  it('marks free services and never promises faster processing', () => {
    assert.equal(byId('ng_nin').free, true);
    assert.equal(byId('za_dirco_legalisation').free, true);
    for (const s of SERVICES) {
      // What we offer never mentions speed or guarantees. ("Fast Track" may
      // appear as the name of an official service, so only weDo is checked for it.)
      assert.ok(!/guarantee|faster|fast[- ]?track|skip the queue|priority/i.test(s.weDo.join(' ')), s.id);
      assert.ok(!/guarantee/i.test([s.summary, ...s.notes].join(' ')), s.id);
    }
  });
});

describe('validateRequest', () => {
  it('accepts a minimal request', () => {
    const v = validateRequest(ok(), TODAY);
    assert.equal(v.ok, true);
    assert.deepEqual(v.request, { serviceId: 'ng_passport', country: 'NG', location: null, preferredFrom: null, preferredTo: null, notes: null });
  });

  it('needs a known, assisted, live service and consent', () => {
    assert.equal(validateRequest(ok({ serviceId: 'nope' }), TODAY).ok, false);
    assert.equal(validateRequest(ok({ consent: false }), TODAY).ok, false);
    assert.equal(validateRequest(null, TODAY).ok, false);
  });

  it('asks for an acknowledgement on restricted services', () => {
    assert.equal(validateRequest(ok({ serviceId: 'ng_us_visa' }), TODAY).ok, false);
    assert.equal(validateRequest(ok({ serviceId: 'ng_us_visa', acknowledgedRestrictions: true }), TODAY).ok, true);
  });

  it('checks locations against the service list', () => {
    assert.equal(validateRequest(ok({ serviceId: 'ng_uk_visa', location: 'Abuja' }), TODAY).ok, true);
    assert.equal(validateRequest(ok({ serviceId: 'ng_uk_visa', location: 'Ibadan' }), TODAY).ok, false);
    assert.equal(validateRequest(ok({ location: 'Ikoyi passport office' }), TODAY).request.location, 'Ikoyi passport office');
  });

  it('checks preferred dates', () => {
    assert.equal(validateRequest(ok({ preferredFrom: '2026-12-01', preferredTo: '2026-12-20' }), TODAY).ok, true);
    assert.equal(validateRequest(ok({ preferredFrom: '2026-11-30' }), TODAY).ok, false); // past
    assert.equal(validateRequest(ok({ preferredFrom: '2026-12-20', preferredTo: '2026-12-10' }), TODAY).ok, false);
    assert.equal(validateRequest(ok({ preferredTo: '2027-12-02' }), TODAY).ok, false); // > 365 days
    assert.equal(validateRequest(ok({ preferredTo: '2027-12-01' }), TODAY).ok, true); // exactly 365 days
    assert.equal(validateRequest(ok({ preferredFrom: '2026-02-30' }), TODAY).ok, false);
  });

  it('limits notes to 500 characters', () => {
    assert.equal(validateRequest(ok({ notes: 'a'.repeat(500) }), TODAY).ok, true);
    assert.equal(validateRequest(ok({ notes: 'a'.repeat(501) }), TODAY).ok, false);
  });
});

describe('validateUpdate', () => {
  const appt = { date: '2026-12-10', time: '09:30', place: 'Ikoyi Passport Office', reference: 'NIS-123' };

  it('follows the allowed transitions only', () => {
    assert.equal(validateUpdate({ status: 'new' }, { status: 'in_progress' }, TODAY).ok, true);
    const bad = validateUpdate({ status: 'new' }, { status: 'completed' }, TODAY);
    assert.equal(bad.ok, false); assert.equal(bad.status, 409);
    for (const final of ['completed', 'cancelled', 'closed']) assert.deepEqual(TRANSITIONS[final], []);
  });

  it('needs appointment details to mark it booked', () => {
    assert.equal(validateUpdate({ status: 'in_progress' }, { status: 'booked' }, TODAY).ok, false);
    const v = validateUpdate({ status: 'in_progress' }, { status: 'booked', appointment: appt }, TODAY);
    assert.equal(v.ok, true); assert.deepEqual(v.update.appointment, appt);
  });

  it('rejects past dates, bad times and missing places', () => {
    const cur = { status: 'in_progress' };
    assert.equal(validateUpdate(cur, { appointment: { ...appt, date: '2026-11-30' } }, TODAY).ok, false);
    assert.equal(validateUpdate(cur, { appointment: { ...appt, time: '24:00' } }, TODAY).ok, false);
    assert.equal(validateUpdate(cur, { appointment: { ...appt, place: ' ' } }, TODAY).ok, false);
    assert.equal(validateUpdate({ status: 'new' }, { appointment: appt }, TODAY).ok, false);
  });

  it('accepts notes, quote links and assignment', () => {
    assert.equal(validateUpdate({ status: 'new' }, { note: 'Called the customer' }, TODAY).ok, true);
    assert.equal(validateUpdate({ status: 'new' }, { quoteId: 'abc' }, TODAY).ok, false);
    assert.equal(validateUpdate({ status: 'new' }, { quoteId: 'a'.repeat(24) }, TODAY).ok, true);
    assert.equal(validateUpdate({ status: 'new' }, {}, TODAY).ok, false);
  });
});

describe('travellerView', () => {
  it('adds the service name and hides internal fields', () => {
    const v = travellerView({ _id: '1', serviceId: 'ng_nin', country: 'NG', status: 'new', agentId: 'x', ngoBranch: 'y', consentAt: new Date(), history: [] });
    assert.match(v.serviceName, /NIN/);
    assert.equal(v.agentId, undefined); assert.equal(v.ngoBranch, undefined);
    assert.equal(v.canCancel, true);
  });
});
