// The traveller web app (app/): data quality and serving. Emergency numbers
// are safety-critical, so every entry must say where it came from.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'app');
const numbers = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'emergency-numbers.json'), 'utf8'));
const phrases = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'phrases.json'), 'utf8'));
const guide = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'guide.json'), 'utf8'));

describe('emergency numbers', () => {
  it('every country has a code, a name, a general number and a source', () => {
    const codes = new Set();
    for (const c of numbers.countries) {
      assert.match(c.code, /^[A-Z]{2}$/, c.name);
      assert.ok(!codes.has(c.code), `duplicate ${c.code}`);
      codes.add(c.code);
      assert.ok(c.name && c.general, c.code);
      assert.ok(c.source && c.source.length > 10, `${c.code} has no source`);
      for (const k of ['general', 'police', 'ambulance', 'fire']) {
        if (c[k]) assert.match(c[k], /^[\d\s*+-]+$|^\d[\d-]*[A-Z]*$/, `${c.code} ${k}: ${c[k]}`);
      }
    }
  });

  it('checked entries link to an official https source with a date', () => {
    for (const c of numbers.countries.filter(x => x.verified)) {
      assert.match(c.source, /^https:\/\/(www\.)?(gov\.uk|government\.nl)\//, c.code);
      assert.match(c.checkedOn, /^\d{4}-\d{2}-\d{2}$/, c.code);
    }
  });

  it('the core markets are checked', () => {
    for (const code of ['ZA', 'NG', 'ES', 'GB']) {
      assert.equal(numbers.countries.find(c => c.code === code).verified, true, code);
    }
  });

  it('keeps the corrections from the audit', () => {
    const by = code => numbers.countries.find(c => c.code === code);
    assert.equal(by('ZA').fire, '10177');          // was 10111
    assert.equal(by('NG').general, '112');         // was 199 only
    assert.equal(by('NL').police, '112');          // was the non-emergency line
  });
});

describe('guide and phrases', () => {
  it('CPR advice tells untrained people to do hands-only CPR', () => {
    const cpr = guide.guides.find(g => g.id === 'medical').steps.find(s => /CPR/.test(s.title));
    assert.match(cpr.text, /hands-only/);
  });
  it('every phrase has English and local text', () => {
    for (const [lang, list] of Object.entries(phrases.languages)) {
      assert.ok(list.length >= 8, lang);
      for (const p of list) assert.ok(p.en && p.local, lang);
    }
  });
});

describe('app files', () => {
  const files = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
  walk(APP);
  it('contain no emoji', () => {
    const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const f of files.filter(x => /\.(js|html|css|json|webmanifest)$/.test(x))) {
      assert.ok(!EMOJI.test(fs.readFileSync(f, 'utf8')), path.relative(APP, f));
    }
  });
  it('the service worker caches every module the app imports', () => {
    const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
    for (const f of files.filter(x => x.includes(`${path.sep}js${path.sep}`))) {
      assert.ok(sw.includes(path.relative(APP, f).split(path.sep).join('/')), path.relative(APP, f));
    }
  });
});

describe('served by the API', () => {
  let app;
  before(async () => { const { startApp } = require('./helpers/setup'); app = await startApp(); });
  after(async () => { await app.close(); });
  it('serves the website at /, the app at /app/, and the policies', async () => {
    const page = await fetch(app.base + '/app/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<nav class="nav" id="nav"/);
    const data = await fetch(app.base + '/app/data/emergency-numbers.json');
    assert.equal(data.status, 200);
    const root = await fetch(app.base + '/');
    assert.equal(root.status, 200);
    assert.match(await root.text(), /From visa appointment to hotel check-in/);
    const terms = await fetch(app.base + '/terms');
    assert.equal(terms.status, 200);
    assert.match(await terms.text(), /Cancellations and refunds/);
    const privacy = await fetch(app.base + '/privacy', { redirect: 'manual' });
    assert.equal(privacy.status, 301);
    assert.equal(privacy.headers.get('location'), '/app/privacy.html');
    assert.equal((await fetch(app.base + '/fonts/archivo-black.woff')).status, 200);
    // The website never hides the API.
    assert.equal((await fetch(app.base + '/api/health')).status, 200);
  });
  it('allows the app to reach OpenStreetMap, nothing else new', async () => {
    const csp = (await fetch(app.base + '/app/')).headers.get('content-security-policy');
    assert.match(csp, /connect-src 'self' https:\/\/overpass-api\.de https:\/\/nominatim\.openstreetmap\.org/);
    assert.match(csp, /script-src 'self'/);
  });
});
