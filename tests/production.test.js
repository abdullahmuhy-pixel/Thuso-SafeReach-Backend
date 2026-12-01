// Going live: required settings, the readiness report, the first admin, and
// no sample flight prices in production.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { checkConfig, bootstrapAdminInput } = require('../core/config/production');

const good = {
  MONGO_URI: 'mongodb+srv://u:p@cluster0.example.mongodb.net/tripwise',
  JWT_SECRET: crypto.randomBytes(32).toString('base64'),
  DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
};

describe('checkConfig', () => {
  it('passes with the three required settings', () => {
    const r = checkConfig(good);
    assert.deepEqual(r.errors, []);
    assert.ok(r.warnings.length > 0); // optional ones still listed
  });
  it('names each missing required setting', () => {
    assert.equal(checkConfig({}).errors.length, 3);
    assert.match(checkConfig({ ...good, DATA_ENCRYPTION_KEY: 'short' }).errors[0], /DATA_ENCRYPTION_KEY/);
    assert.match(checkConfig({ ...good, JWT_SECRET: 'replace_with_a_long_random_string_xxxxxxxxxxxx' }).errors[0], /JWT_SECRET/);
    assert.match(checkConfig({ ...good, MONGO_URI: 'localhost' }).errors[0], /MONGO_URI/);
  });
  it('accepts the 32-byte key Render generates (base64 of 256 bits)', () => {
    assert.equal(checkConfig({ ...good, DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') }).errors.length, 0);
  });
  it('warns when CORS would block the phone apps', () => {
    const w = checkConfig({ ...good, CORS_ORIGIN: 'https://example.com' }).checks.find(c => c.id === 'cors');
    assert.equal(w.ok, false);
    assert.equal(checkConfig({ ...good, CORS_ORIGIN: 'https://example.com,https://localhost,capacitor://localhost' }).checks.find(c => c.id === 'cors').ok, true);
  });
});

describe('bootstrapAdminInput', () => {
  it('does nothing unless configured, and checks the values', () => {
    assert.equal(bootstrapAdminInput({}).skip, true);
    assert.ok(bootstrapAdminInput({ BOOTSTRAP_ADMIN_PHONE: '+27821234567', BOOTSTRAP_ADMIN_PASSWORD: 'weak' }).error);
    assert.ok(bootstrapAdminInput({ BOOTSTRAP_ADMIN_PHONE: 'abc', BOOTSTRAP_ADMIN_PASSWORD: 'Passw0rd!' }).error);
    assert.deepEqual(bootstrapAdminInput({ BOOTSTRAP_ADMIN_PHONE: '+27 82 123 4567', BOOTSTRAP_ADMIN_PASSWORD: 'Passw0rd!' }),
      { phone: '+27821234567', password: 'Passw0rd!', name: 'Tripwise Admin' });
  });
});

describe('live server', () => {
  const { fakes, state, addUser, startApp } = require('./helpers/setup');
  const { bootstrapAdmin } = require('../modules/accounts/services/bootstrapAdmin');
  const { setSearch, getSearch } = require('../modules/flights/services/context');
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.close(); });
  beforeEach(() => fakes.reset());

  it('creates the first admin once from settings', async () => {
    const env = { BOOTSTRAP_ADMIN_PHONE: '+27821234567', BOOTSTRAP_ADMIN_PASSWORD: 'Passw0rd!', BOOTSTRAP_ADMIN_NAME: 'Lerato Dlamini' };
    const quiet = { log() {}, warn() {} };
    assert.equal((await bootstrapAdmin(env, quiet)).created, true);
    assert.equal(state.users[0].role, 'admin');
    assert.equal((await bootstrapAdmin(env, quiet)).created, false);
    // Staff sign in on the staff route (2FA set-up follows on first sign-in).
    const login = await app.api('POST', '/api/coordinator/auth/login', { body: { phoneNumber: '+27821234567', password: 'Passw0rd!' } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
  });

  it('shows the readiness report to admins only, without values', async () => {
    const admin = await addUser({ role: 'admin' });
    const member = await addUser();
    assert.equal((await app.api('GET', '/api/admin/readiness', { token: member.token })).status, 403);
    const r = await app.api('GET', '/api/admin/readiness', { token: admin.token });
    assert.equal(r.status, 200);
    assert.ok(r.body.checks.some(c => c.id === 'encryption'));
    assert.ok(!JSON.stringify(r.body).includes(process.env.JWT_SECRET));
  });

  it('never shows sample fares as real in production', async () => {
    const saved = getSearch();
    const env = { ...process.env };
    try {
      setSearch({ demo: true, sources: () => [], search: async () => ({ demo: true, offers: [] }) });
      process.env.NODE_ENV = 'production';
      delete process.env.FLIGHT_PROVIDERS;
      const r = await app.api('GET', '/api/flights/search?origin=JNB&destination=LOS&departDate=2027-02-01');
      assert.equal(r.status, 503);
      assert.match(r.body.error, /not connected/);
      process.env.FLIGHT_PROVIDERS = 'mock'; // explicitly asked for samples
      assert.notEqual((await app.api('GET', '/api/flights/search?origin=JNB&destination=LOS&departDate=2027-02-01')).status, 503);
    } finally {
      process.env.NODE_ENV = env.NODE_ENV; process.env.FLIGHT_PROVIDERS = env.FLIGHT_PROVIDERS || '';
      if (!env.FLIGHT_PROVIDERS) delete process.env.FLIGHT_PROVIDERS;
      setSearch(saved);
    }
  });
});

describe('health check and the API rate limit', () => {
  const { startApp } = require('./helpers/setup');
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.close(); });

  it('health check is never rate limited (the host calls it every few seconds)', async () => {
    for (let i = 0; i < 1600; i++) {
      const r = await fetch(app.base + '/api/health');
      await r.arrayBuffer();
      if (r.status !== 200) assert.fail(`call ${i + 1} returned ${r.status}`);
    }
  });
  it('the general limit allows a busy office, not just 100 calls', async () => {
    const r = await fetch(app.base + '/api/platform');
    await r.arrayBuffer();
    assert.equal(r.status, 200);
    // express-rate-limit sends either RateLimit-Limit: N or RateLimit: limit=N, ...
    const h = r.headers.get('ratelimit-limit') || r.headers.get('ratelimit') || r.headers.get('ratelimit-policy') || '';
    const limit = Number((h.match(/limit=(\d+)/) || h.match(/^(\d+)/) || [])[1]);
    assert.ok(limit >= 1000, 'limit header: ' + JSON.stringify(Object.fromEntries(r.headers)));
  });
});
