// The platform layer: brand settings, the module registry and GET /api/platform.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers/setup');
const { brand } = require('../core/config/brand');
const { ALL, enabledModules } = require('../modules');

describe('brand', () => {
  it('defaults to Boardright in rand', () => {
    const b = brand({});
    assert.equal(b.name, 'Boardright');
    assert.equal(b.currency, 'ZAR');
  });

  it('is renamed from the environment, with no code change', () => {
    const b = brand({ BRAND_NAME: 'Example Journeys', BRAND_CURRENCY: 'NGN' });
    assert.equal(b.name, 'Example Journeys');
    assert.equal(b.currency, 'NGN');
  });
});

describe('module registry', () => {
  it('every module has an id, a name and at least one mount', () => {
    for (const m of ALL) {
      assert.match(m.id, /^[a-z]+$/);
      assert.ok(m.name && m.description);
      assert.ok(Array.isArray(m.mounts) && m.mounts.length > 0);
      for (const [path] of m.mounts) assert.match(path, /^\/api\//);
    }
  });

  it('no two modules claim the same path', () => {
    const paths = ALL.flatMap(m => m.mounts.map(([p]) => p));
    assert.equal(new Set(paths).size, paths.length);
  });

  it('runs every module when MODULES is empty', () => {
    assert.deepEqual(enabledModules({}).map(m => m.id), ALL.map(m => m.id));
  });

  it('MODULES limits optional modules but never drops accounts', () => {
    assert.deepEqual(enabledModules({ MODULES: 'nothing-real' }).map(m => m.id), ['accounts']);
    assert.deepEqual(enabledModules({ MODULES: ' safety ' }).map(m => m.id), ['accounts', 'safety']);
    assert.deepEqual(enabledModules({ MODULES: 'flights' }).map(m => m.id), ['accounts', 'flights']);
  });

  it('mounts /api/coordinator/auth before /api/coordinator so staff can still sign in', () => {
    const paths = enabledModules({}).flatMap(m => m.mounts.map(([p]) => p));
    assert.ok(paths.indexOf('/api/coordinator/auth') < paths.indexOf('/api/coordinator'));
  });
});

describe('GET /api/platform', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.close(); });

  it('describes the brand and the enabled modules without signing in', async () => {
    const r = await app.api('GET', '/api/platform');
    assert.equal(r.status, 200);
    assert.equal(r.body.brand.name, 'Boardright');
    assert.deepEqual(r.body.modules.map(m => m.id), ['accounts', 'safety', 'flights', 'appointments', 'agency', 'stays', 'reminders']);
    assert.ok(r.body.version);
    assert.equal(r.body.modules[0].mounts, undefined); // internals stay private
  });

  it('the original SafeReach routes still answer at their old paths', async () => {
    for (const p of ['/api/checkin', '/api/sos', '/api/incidents', '/api/coordinator/alerts']) {
      const r = await app.api('GET', p);
      assert.equal(r.status, 401, p); // exists, needs a token
    }
  });
});
