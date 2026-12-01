// Live updates for the staff desk: GET /api/coordinator/stream (server-sent
// events). Staff only, branch-scoped, and events carry no personal details.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, addUser, startApp } = require('./helpers/setup');

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

// Opens the stream and collects events until stopped.
async function openStream(token) {
  const ctrl = new AbortController();
  const res = await fetch(app.base + '/api/coordinator/stream', { headers: { Authorization: 'Bearer ' + token }, signal: ctrl.signal });
  const events = [];
  let buffer = '';
  const reading = (async () => {
    if (!res.ok) return;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += dec.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, i); buffer = buffer.slice(i + 2);
          const type = (block.match(/^event: (.+)$/m) || [])[1];
          const data = (block.match(/^data: (.+)$/m) || [])[1];
          if (type) events.push({ type, data: data ? JSON.parse(data) : null });
        }
      }
    } catch { /* aborted */ }
  })();
  const waitFor = async (pred, ms = 2000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const e = events.find(pred); if (e) return e; await new Promise(r => setTimeout(r, 20)); }
    return null;
  };
  return { res, events, waitFor, close: async () => { ctrl.abort(); await reading; } };
}

describe('desk live stream', () => {
  it('is for staff only', async () => {
    const anon = await fetch(app.base + '/api/coordinator/stream');
    assert.equal(anon.status, 401);
    const m = await addUser();
    const s = await openStream(m.token);
    assert.equal(s.res.status, 403);
    await s.close();
  });

  it('pushes an SOS from the coordinator\'s branch within moments, and nothing from other branches', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const coord = await addUser({ role: 'coordinator' });
    await fakes.UserRepository.setBranch(coord.user._id, north._id);
    const inSouth = await addUser();
    await fakes.UserRepository.setBranch(inSouth.user._id, south._id);
    const inNorth = await addUser();
    await fakes.UserRepository.setBranch(inNorth.user._id, north._id);

    const s = await openStream(coord.token);
    assert.equal(s.res.status, 200);
    assert.match(s.res.headers.get('content-type'), /text\/event-stream/);
    assert.ok(await s.waitFor(e => e.type === 'ready'));

    await app.api('POST', '/api/sos', { token: inSouth.token, body: {} });
    const started = Date.now();
    await app.api('POST', '/api/sos', { token: inNorth.token, body: {} });
    const ev = await s.waitFor(e => e.type === 'sos');
    assert.ok(ev, 'SOS event received');
    assert.ok(Date.now() - started < 1000, 'within a second');
    assert.equal(s.events.filter(e => e.type === 'sos').length, 1, 'south branch SOS not delivered');
    assert.deepEqual(Object.keys(ev.data).sort(), ['at', 'branchId', 'id', 'type']); // no personal details
    await s.close();
  });

  it('admins see every branch, including resolutions and new incidents', async () => {
    const admin = await addUser({ role: 'admin' });
    const member = await addUser();
    const s = await openStream(admin.token);
    await s.waitFor(e => e.type === 'ready');
    const sos = await app.api('POST', '/api/sos', { token: member.token, body: {} });
    await app.api('PATCH', `/api/sos/${sos.body.alertId}/resolve`, { token: admin.token });
    await app.api('POST', '/api/incidents', { token: member.token, body: { type: 'theft', description: 'Bag taken at the station' } });
    assert.ok(await s.waitFor(e => e.type === 'sos_resolved'));
    assert.ok(await s.waitFor(e => e.type === 'incident'));
    await s.close();
  });
});
