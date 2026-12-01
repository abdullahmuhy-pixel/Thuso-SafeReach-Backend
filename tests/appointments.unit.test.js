// Appointments module: input rules, slot filters, change detection, alert
// wording and field encryption. Pure logic, no packages needed.
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');

const rules = require('../modules/appointments/services/rules');
const { publicCatalog, checklist } = require('../modules/appointments/catalog');

const NOW = new Date('2026-12-01T08:00:00Z');
const base = (extra = {}) => ({
  provider: 'spain_icp', province: 28, procedure: 'huellas', consent: true,
  identity: { docType: 'nie', docNumber: 'y-1234567x', fullName: 'Ana María Pérez' },
  ...extra,
});

describe('catalogue', () => {
  it('lists all 52 Spanish provinces and the procedures', () => {
    const c = publicCatalog();
    const es = c.providers[0];
    assert.equal(es.provinces.length, 52);
    assert.equal(es.provinces.find(p => p.code === 28).name, 'Madrid');
    assert.ok(es.procedures.some(p => p.key === 'huellas'));
    assert.ok(c.coming.some(p => p.country === 'ZA') && c.coming.some(p => p.country === 'NG'));
  });
  it('adds the general tips to every checklist', () => {
    const list = checklist('spain_icp', 'nie');
    assert.ok(list[0].startsWith('Form EX-15'));
    assert.match(list[list.length - 1], /full name exactly/);
  });
});

describe('watch input rules', () => {
  it('accepts a normal watch and tidies the identity', () => {
    const v = rules.validateWatchInput(base({ office: 'Aluche' }), { now: NOW });
    assert.ok(v.ok, v.error);
    assert.deepEqual(v.watch, { provider: 'spain_icp', province: 28, procedure: 'huellas', office: 'Aluche', depth: 'offices', filters: {}, label: null });
    assert.equal(v.identity.docNumber, 'Y1234567X');
    assert.equal(v.identity.fullName, 'ANA MARÍA PÉREZ');
    assert.equal(v.identity.phone, null); // not kept unless needed
    assert.equal(rules.identityHint(v.identity), 'NIE ending 67X');
  });
  for (const [extra, msg] of [
    [{ consent: false }, /consent/],
    [{ provider: 'uk_ukvcas' }, /not available yet/],
    [{ province: 99 }, /province/],
    [{ procedure: 'visa' }, /procedure/],
    [{ office: '<script>' }, /office/],
    [{ identity: { docType: 'licence', docNumber: 'X123456', fullName: 'Ana' } }, /docType/],
    [{ identity: { docType: 'nie', docNumber: '12', fullName: 'Ana Perez' } }, /docNumber/],
    [{ identity: { docType: 'nie', docNumber: 'Y1234567X', fullName: 'A1' } }, /fullName/],
    [{ depth: 'slots' }, /phone/],
    [{ filters: { withinDays: 14 } }, /depth "slots"/],
    [{ filters: { weekdays: [7] } }, /weekdays/],
    [{ filters: { timeFrom: '9am' } }, /HH:MM/],
    [{ filters: { officesInclude: 'Aluche' } }, /officesInclude/],
  ]) {
    it(`rejects ${JSON.stringify(extra)}`, () => {
      const v = rules.validateWatchInput(base(extra), { now: NOW });
      assert.equal(v.ok, false);
      assert.match(v.error, msg);
    });
  }
  it('accepts date filters with depth slots, phone and email', () => {
    const v = rules.validateWatchInput(base({
      depth: 'slots',
      identity: { docType: 'passport', docNumber: 'A01234567', fullName: 'Thabo Nkosi', phone: '+34600000000', email: 't@example.com' },
      filters: { withinDays: 21, weekdays: [4, 0, 0], timeTo: '13:00' },
    }), { now: NOW });
    assert.ok(v.ok, v.error);
    assert.deepEqual(v.watch.filters.weekdays, [0, 4]);
    assert.equal(v.identity.email, 't@example.com');
  });
});

describe('slot filters', () => {
  const today = '2026-12-01'; // Tuesday
  const f = { officesExclude: ['alcala'], withinDays: 21, weekdays: [0, 1, 2, 3, 4], timeTo: '13:00' };
  const cases = [
    [{ office: 'CNP Aluche', date: '2026-12-03', time: '09:00' }, true],    // Thursday morning
    [{ office: 'CNP Alcalá de Henares', date: '2026-12-03', time: '09:00' }, false], // excluded, accents ignored
    [{ office: 'CNP Aluche', date: '2026-12-30', time: '09:00' }, false],   // 29 days away
    [{ office: 'CNP Aluche', date: '2026-12-05', time: '09:00' }, false],   // Saturday
    [{ office: 'CNP Aluche', date: '2026-12-04', time: '14:00' }, false],   // afternoon
    [{ office: 'CNP Getafe', date: null, time: null }, true],               // office-level: dates unknown, kept
  ];
  for (const [slot, expected] of cases) {
    it(`${expected ? 'keeps' : 'drops'} ${JSON.stringify(slot)}`, () => assert.equal(rules.slotMatches(slot, f, today), expected));
  }
  it('drops malformed slots from the worker', () => {
    assert.deepEqual(rules.cleanSlots([{ office: '' }, null, { office: 'X', date: '3/12', time: '9' }, 'bad']),
      [{ office: 'X', date: null, time: null }]);
    assert.deepEqual(rules.cleanSlots('nope'), []);
  });
});

describe('change detection and alerts', () => {
  const w = { provider: 'spain_icp', province: 28, procedure: 'huellas', office: 'any', filters: {}, activeSlots: [], realertMinutes: 30, notifyGone: true };
  const A = { office: 'CNP Aluche' };
  const B = { office: 'CNP Getafe' };
  const t = mins => new Date(NOW.getTime() + mins * 60000);

  it('alerts on new slots, then stays quiet, then reminds after 30 minutes', () => {
    const d1 = rules.decide(w, { status: 'available', slots: [A] }, t(0));
    assert.deepEqual(d1.alerts.map(a => a.kind), ['available']);
    const w2 = { ...w, activeSlots: d1.activeSlots, lastAlertAt: t(0) };
    assert.deepEqual(rules.decide(w2, { status: 'available', slots: [A] }, t(10)).alerts, []);
    assert.deepEqual(rules.decide(w2, { status: 'available', slots: [A] }, t(30)).alerts.map(a => a.kind), ['still_open']);
  });

  it('only lists the new office in the alert and keeps first-seen times', () => {
    const d1 = rules.decide(w, { status: 'available', slots: [A] }, t(0));
    const d2 = rules.decide({ ...w, activeSlots: d1.activeSlots, lastAlertAt: t(0) }, { status: 'available', slots: [A, B] }, t(5));
    assert.deepEqual(d2.alerts[0].slots, [{ office: 'CNP Getafe', date: null, time: null }]);
    assert.equal(d2.alerts[0].totalOpen, 2);
    assert.deepEqual(d2.activeSlots.find(s => s.office === 'CNP Aluche').firstSeen, t(0));
  });

  it('says when slots are gone', () => {
    const d1 = rules.decide(w, { status: 'available', slots: [A] }, t(0));
    const d2 = rules.decide({ ...w, activeSlots: d1.activeSlots }, { status: 'no_slots', slots: [] }, t(5));
    assert.deepEqual(d2.alerts.map(a => a.kind), ['gone']);
    assert.deepEqual(d2.activeSlots, []);
  });

  it('treats a CAPTCHA or error as "no answer": slots unchanged, no alerts', () => {
    const d1 = rules.decide(w, { status: 'available', slots: [A] }, t(0));
    const d2 = rules.decide({ ...w, activeSlots: d1.activeSlots }, { status: 'captcha', slots: [] }, t(5));
    assert.equal(d2.answered, false);
    assert.deepEqual(d2.alerts, []);
    assert.equal(d2.activeSlots.length, 1);
  });

  it('applies the watch filters before deciding', () => {
    const d = rules.decide({ ...w, filters: { officesInclude: ['getafe'] } }, { status: 'available', slots: [A] }, t(0));
    assert.deepEqual(d.alerts, []);
  });

  it('builds plain-language alerts with link and checklist', () => {
    const d = rules.decide(w, { status: 'available', slots: [A, { office: 'CNP Getafe', date: '2026-12-09', time: '09:40' }] }, t(0));
    const [a] = rules.buildAlerts(w, d);
    assert.equal(a.priority, 'urgent');
    assert.equal(a.message, 'Appointment slots open for Fingerprints for TIE (initial, renewal, duplicate) — Madrid: CNP Aluche; CNP Getafe, 2026-12-09, 09:40. Book now.');
    assert.equal(a.url, 'https://icp.administracionelectronica.gob.es/icpplus/citar?p=28&locale=es');
    assert.ok(a.checklist.some(c => c.includes('EX-17')));
  });
});

describe('field encryption', () => {
  let cipher;
  before(() => {
    process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    cipher = require('../core/services/FieldCipher');
  });
  it('round-trips and never stores the plain text', () => {
    const enc = cipher.encryptJson({ docNumber: 'Y1234567X' });
    assert.ok(!enc.includes('Y1234567X'));
    assert.equal(cipher.decryptJson(enc).docNumber, 'Y1234567X');
    assert.notEqual(cipher.encryptJson({ a: 1 }), cipher.encryptJson({ a: 1 })); // random IV each time
  });
  it('detects tampering', () => {
    const parts = cipher.encrypt('secret').split(':');
    parts[3] = Buffer.from('Xecret').toString('base64');
    assert.throws(() => cipher.decrypt(parts.join(':')));
  });
  it('rejects a wrong-sized key', () => {
    const old = process.env.DATA_ENCRYPTION_KEY;
    process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(16).toString('base64');
    assert.throws(() => cipher.encrypt('x'), /32 bytes/);
    process.env.DATA_ENCRYPTION_KEY = old;
  });
});
