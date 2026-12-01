// Appointments module over real HTTP: catalogue, traveller watches (with the
// identity encrypted and never echoed), the worker API, alerts reaching the
// inbox, privacy between users, and the staff desk with branch scoping.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');

const WORKER_TOKEN = 'test-worker-token-0123456789abcdef0123';
const DOC = 'Y7654321Z';
let app;

before(async () => { process.env.APPOINTMENTS_WORKER_TOKEN = WORKER_TOKEN; app = await startApp(); });
after(async () => { delete process.env.APPOINTMENTS_WORKER_TOKEN; await app.close(); });
beforeEach(() => fakes.reset());

const watchBody = (extra = {}) => ({
  provider: 'spain_icp', province: 28, procedure: 'huellas', consent: true,
  identity: { docType: 'nie', docNumber: DOC, fullName: 'Lerato Dlamini' }, ...extra,
});
const worker = (method, path, body) => app.api(method, `/api/appointments/worker${path}`, { token: WORKER_TOKEN, body });

async function memberWithWatch(extra) {
  const m = await addUser();
  const r = await app.api('POST', '/api/appointments/watches', { token: m.token, body: watchBody(extra) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...m, watch: r.body.watch };
}

describe('catalogue', () => {
  it('is public', async () => {
    const r = await app.api('GET', '/api/appointments/catalog');
    assert.equal(r.status, 200);
    assert.equal(r.body.providers[0].id, 'spain_icp');
    assert.equal(r.body.providers[0].provinces.length, 52);
  });
});

describe('traveller watches', () => {
  it('need a signed-in user', async () => {
    assert.equal((await app.api('POST', '/api/appointments/watches', { body: watchBody() })).status, 401);
  });

  it('store the identity encrypted and never send it back', async () => {
    const { token, watch } = await memberWithWatch();
    assert.equal(watch.identityHint, 'NIE ending 21Z');
    assert.match(watch.title, /Fingerprints for TIE .* Madrid/);
    assert.equal(watch.identityEnc, undefined);
    assert.ok(!state.apptWatches[0].identityEnc.includes(DOC));
    const list = await app.api('GET', '/api/appointments/watches', { token });
    assert.ok(!JSON.stringify(list.body).includes(DOC));
    assert.ok(!JSON.stringify(list.body).includes('identityEnc'));
  });

  it('require consent and valid details', async () => {
    const { token } = await addUser();
    for (const extra of [{ consent: false }, { province: 0 }, { filters: { withinDays: 7 } }]) {
      const r = await app.api('POST', '/api/appointments/watches', { token, body: watchBody(extra) });
      assert.equal(r.status, 400, JSON.stringify(extra));
    }
  });

  it('are limited to 3 active per traveller', async () => {
    const { token } = await addUser();
    for (let i = 0; i < 3; i++) assert.equal((await app.api('POST', '/api/appointments/watches', { token, body: watchBody() })).status, 201);
    assert.equal((await app.api('POST', '/api/appointments/watches', { token, body: watchBody() })).status, 409);
  });

  it('are private to their owner', async () => {
    const { watch } = await memberWithWatch();
    const other = await addUser();
    for (const [m, extra] of [['GET', {}], ['PATCH', { body: { status: 'paused' } }], ['DELETE', {}]]) {
      assert.equal((await app.api(m, `/api/appointments/watches/${watch._id}`, { token: other.token, ...extra })).status, 404, m);
    }
  });

  it('can be updated, paused and deleted (deleting erases the identity)', async () => {
    const { token, watch } = await memberWithWatch();
    let r = await app.api('PATCH', `/api/appointments/watches/${watch._id}`, { token, body: { filters: { officesExclude: ['Alcala'] }, realertMinutes: 60 } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.watch.filters, { officesExclude: ['Alcala'] });
    r = await app.api('PATCH', `/api/appointments/watches/${watch._id}`, { token, body: { filters: { withinDays: 7 } } });
    assert.equal(r.status, 400); // offices depth cannot filter on dates
    r = await app.api('PATCH', `/api/appointments/watches/${watch._id}`, { token, body: { status: 'paused' } });
    assert.equal(r.body.watch.status, 'paused');
    r = await app.api('DELETE', `/api/appointments/watches/${watch._id}`, { token });
    assert.equal(r.status, 204);
    assert.equal(state.apptWatches.length, 0);
  });
});

describe('worker API', () => {
  it('refuses missing or wrong tokens', async () => {
    assert.equal((await app.api('GET', '/api/appointments/worker/watches')).status, 401);
    assert.equal((await app.api('GET', '/api/appointments/worker/watches', { token: 'nope' })).status, 401);
  });

  it('is switched off until a long token is configured', async () => {
    process.env.APPOINTMENTS_WORKER_TOKEN = 'short';
    const r = await app.api('GET', '/api/appointments/worker/watches', { token: 'short' });
    process.env.APPOINTMENTS_WORKER_TOKEN = WORKER_TOKEN;
    assert.equal(r.status, 503);
  });

  it('hands active watches to the worker with the identity decrypted', async () => {
    await memberWithWatch({ office: 'Aluche' });
    const r = await worker('GET', '/watches');
    assert.equal(r.status, 200);
    assert.equal(r.body.watches.length, 1);
    const w = r.body.watches[0];
    assert.deepEqual({ province: w.province, procedure: w.procedure, office: w.office, depth: w.depth },
      { province: 28, procedure: 'huellas', office: 'Aluche', depth: 'offices' });
    assert.equal(w.identity.docNumber, DOC);
    assert.equal(w.identity.fullName, 'LERATO DLAMINI');
    assert.equal(w.lastCheckedAt, null); // not checked yet: the checker takes it first
    await worker('POST', '/results', { watchIds: [w.id], status: 'no_slots' });
    const again = (await worker('GET', '/watches')).body.watches[0];
    assert.ok(!Number.isNaN(Date.parse(again.lastCheckedAt)), again.lastCheckedAt);
  });

  it('validates results', async () => {
    assert.equal((await worker('POST', '/results', { watchIds: ['x'], status: 'no_slots' })).status, 400);
    assert.equal((await worker('POST', '/results', { watchIds: ['a'.repeat(24)], status: 'maybe' })).status, 400);
  });
});

describe('from portal check to traveller inbox', () => {
  it('alerts on open slots, stays quiet while unchanged, then says gone', async () => {
    const { token, watch } = await memberWithWatch();
    const ids = [watch._id];

    let r = await worker('POST', '/results', { watchIds: ids, status: 'no_slots', slots: [] });
    assert.equal(r.body.processed, 1);
    assert.equal(state.apptAlerts.length, 0);

    r = await worker('POST', '/results', { watchIds: ids, status: 'available', slots: [{ office: 'CNP Aluche' }, { office: 'CNP Getafe' }] });
    assert.deepEqual(r.body.results[0].alerts, ['available']);

    r = await worker('POST', '/results', { watchIds: ids, status: 'available', slots: [{ office: 'CNP Aluche' }, { office: 'CNP Getafe' }] });
    assert.deepEqual(r.body.results[0].alerts, []); // reminder only after 30 min

    r = await worker('POST', '/results', { watchIds: ids, status: 'captcha', message: 'captcha at step entry' });
    assert.deepEqual(r.body.results[0].alerts, []);

    r = await worker('POST', '/results', { watchIds: ids, status: 'no_slots', slots: [] });
    assert.deepEqual(r.body.results[0].alerts, ['gone']);

    const inbox = await app.api('GET', '/api/appointments/alerts', { token });
    assert.deepEqual(inbox.body.alerts.map(a => a.kind), ['gone', 'available']);
    const open = inbox.body.alerts[1];
    assert.equal(open.priority, 'urgent');
    assert.match(open.message, /CNP Aluche; CNP Getafe\. Book now\./);
    assert.match(open.url, /icpplus\/citar\?p=28/);
    assert.ok(open.checklist.length > 3);

    const read = await app.api('PATCH', `/api/appointments/alerts/${open._id}/read`, { token });
    assert.equal(read.body.alert.read, true);
    assert.deepEqual(state.apptWatches[0].checks, { total: 5, answered: 4, withSlots: 2 });
    assert.equal(state.apptWatches[0].lastStatus, 'no_slots');
  });

  it('one check result fans out to every watch in the group', async () => {
    const a = await memberWithWatch();
    const b = await memberWithWatch();
    await worker('POST', '/results', { watchIds: [a.watch._id, b.watch._id], status: 'available', slots: [{ office: 'CNP Aluche' }] });
    assert.equal(state.apptAlerts.length, 2);
    assert.deepEqual(state.apptAlerts.map(x => String(x.userId)).sort(), [String(a.user._id), String(b.user._id)].sort());
  });

  it('each traveller\'s own filters still apply', async () => {
    const a = await memberWithWatch({ filters: { officesInclude: ['Getafe'] } });
    await worker('POST', '/results', { watchIds: [a.watch._id], status: 'available', slots: [{ office: 'CNP Aluche' }] });
    assert.equal(state.apptAlerts.length, 0);
  });

  it('ignores results for paused watches', async () => {
    const { token, watch } = await memberWithWatch();
    await app.api('PATCH', `/api/appointments/watches/${watch._id}`, { token, body: { status: 'paused' } });
    const r = await worker('POST', '/results', { watchIds: [watch._id], status: 'available', slots: [{ office: 'X Office' }] });
    assert.equal(r.body.processed, 0);
  });
});

describe('staff desk', () => {
  it('is for coordinators and admins only', async () => {
    const m = await addUser();
    assert.equal((await app.api('GET', '/api/appointments/desk', { token: m.token })).status, 403);
  });

  it('shows the branch\'s watches, never document numbers, and worker health', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const coord = await addUser({ role: 'coordinator' });
    await fakes.UserRepository.setBranch(coord.user._id, north._id);

    const inNorth = await addUser();
    await fakes.UserRepository.setBranch(inNorth.user._id, north._id);
    const inSouth = await addUser();
    await fakes.UserRepository.setBranch(inSouth.user._id, south._id);
    for (const t of [inNorth.token, inSouth.token]) {
      await app.api('POST', '/api/appointments/watches', { token: t, body: watchBody() });
    }
    await memberWithWatch(); // no branch: visible to every coordinator

    await worker('GET', '/watches');
    const r = await app.api('GET', '/api/appointments/desk', { token: coord.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.summary.total, 2);
    assert.equal(r.body.worker.connected, true);
    assert.ok(!JSON.stringify(r.body).includes(DOC));
    assert.ok(r.body.watches.every(w => w.userId.fullName));
  });
});

describe('platform', () => {
  it('lists appointments as an enabled module', async () => {
    const r = await app.api('GET', '/api/platform');
    assert.ok(r.body.modules.some(m => m.id === 'appointments'));
  });
});
