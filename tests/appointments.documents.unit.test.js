// Document checklist rules: file type detection, filing suggestions,
// missing and problem documents, expiry checks, pack names.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../modules/appointments/services/documents');
const { byId, SERVICES } = require('../modules/appointments/services/serviceCatalog');

const TODAY = '2026-12-01';
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(100)]);
const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]);

describe('sniffType', () => {
  it('recognises files by their content, not their name', () => {
    assert.equal(D.sniffType(pdf).mime, 'application/pdf');
    assert.equal(D.sniffType(jpg).mime, 'image/jpeg');
    assert.equal(D.sniffType(png).mime, 'image/png');
    assert.equal(D.sniffType(heic).mime, 'image/heic');
    assert.equal(D.sniffType(exe), null);
    assert.equal(D.sniffType(Buffer.from('<html>')), null);
  });
});

describe('checklistFor', () => {
  it('gives every service unique keys and flags optional lines', () => {
    for (const s of SERVICES) {
      const c = D.checklistFor(s);
      assert.equal(new Set(c.map(i => i.key)).size, c.length, s.id);
    }
    const ng = D.checklistFor(byId('ng_passport'));
    assert.equal(ng.find(i => /renewal/i.test(i.label)).conditional, true);
    assert.equal(ng.find(i => i.key === 'nin-slip').conditional, false);
  });

  it('asks for expiry dates on current documents only, not old ones being renewed', () => {
    assert.equal(D.checklistFor(byId('ng_us_visa')).find(i => i.key === 'valid-passport').expiry, true);
    assert.equal(D.checklistFor(byId('ng_passport')).some(i => i.expiry), false);
  });
});

describe('suggestKey', () => {
  const c = D.checklistFor(byId('ng_passport'));
  it('files documents from their names', () => {
    assert.equal(D.suggestKey('NIN slip.jpg', c), 'nin-slip');
    assert.equal(D.suggestKey('birth cert.png', c), 'birth-certificate-or-declaration-of-age');
    assert.match(D.suggestKey('scan_passport_old.pdf', c), /passport/);
    assert.match(D.suggestKey('payment receipt.pdf', c), /receipt/);
  });
  it('makes no guess from meaningless names', () => {
    assert.equal(D.suggestKey('IMG_2031.jpg', c), null);
    assert.equal(D.suggestKey('', c), null);
  });
});

describe('buildChecklist', () => {
  const s = byId('ng_us_visa');
  const c = D.checklistFor(s);
  const file = (key, extra = {}) => ({ _id: key + Math.random(), checklistKey: key, fileName: 'f.pdf', mimeType: 'application/pdf', size: 200000, status: 'uploaded', expiresOn: null, ...extra });

  it('lists everything as missing to begin with', () => {
    const r = D.buildChecklist(s, [], [], TODAY);
    assert.equal(r.summary.required, c.length);
    assert.equal(r.summary.provided, 0);
    assert.deepEqual(r.summary.missing, c.map(i => i.label));
    assert.equal(r.summary.ready, false);
    assert.deepEqual(r.items.map(i => i.number), c.map((_, i) => i + 1));
  });

  it('is ready when every line has a usable file or does not apply', () => {
    const files = c.slice(0, -1).map(i => file(i.key, i.expiry ? { expiresOn: '2030-01-01' } : {}));
    const r = D.buildChecklist(s, files, [c[c.length - 1].key], TODAY);
    assert.equal(r.summary.ready, true);
    assert.equal(r.summary.required, c.length - 1);
    assert.equal(r.items[c.length - 1].status, 'not_applicable');
  });

  it('treats expired documents and agent rejections as problems', () => {
    const r = D.buildChecklist(s, [file('valid-passport', { expiresOn: '2026-11-30' }), file('ds-160-confirmation', { status: 'needs_replacement', reviewNote: 'Blurry' })], [], TODAY);
    assert.equal(r.items.find(i => i.key === 'valid-passport').status, 'problem');
    assert.equal(r.items.find(i => i.key === 'ds-160-confirmation').status, 'problem');
    assert.match(r.items.find(i => i.key === 'ds-160-confirmation').files[0].issues[0].text, /Blurry/);
    assert.deepEqual(r.summary.problems.length, 2);
    assert.equal(r.summary.ready, false);
  });

  it('warns when a document expires within about 6 months, without blocking', () => {
    // 2027-05-31 is 181 days after 2026-12-01: inside the 183-day window.
    const soon = D.buildChecklist(s, [file('valid-passport', { expiresOn: '2027-05-31' })], [], TODAY).items[0];
    assert.equal(soon.status, 'provided');
    assert.equal(soon.files[0].issues[0].level, 'warning');
    // 2027-06-03 is 184 days after: no warning.
    const fine = D.buildChecklist(s, [file('valid-passport', { expiresOn: '2027-06-03' })], [], TODAY).items[0];
    assert.equal(fine.files[0].issues.length, 0);
  });

  it('keeps unfiled documents under Other, and marks all-accepted lines', () => {
    const r = D.buildChecklist(s, [file(null), file('valid-passport', { status: 'accepted', expiresOn: '2030-01-01' })], [], TODAY);
    assert.equal(r.other.length, 1);
    assert.equal(r.items[0].status, 'accepted');
  });

  it('warns about tiny photos that may be unreadable', () => {
    const r = D.buildChecklist(s, [file('ds-160-confirmation', { mimeType: 'image/jpeg', size: 12000 })], [], TODAY);
    assert.equal(r.items[1].files[0].issues[0].level, 'warning');
  });
});

describe('names', () => {
  it('numbers pack files in checklist order and cleans names', () => {
    assert.equal(D.packName(2, 'Birth certificate or declaration of age', 'pdf'), '02 Birth certificate or declaration of age.pdf');
    assert.equal(D.packName(11, 'Fee receipt (paid online)', 'jpg'), '11 Fee receipt.jpg');
    assert.equal(D.cleanFileName('../../etc/passwd'), 'passwd');
    assert.equal(D.cleanFileName('my "doc"<>.pdf'), 'my _doc_.pdf');
    assert.equal(D.cleanFileName(''), 'document');
  });
});
