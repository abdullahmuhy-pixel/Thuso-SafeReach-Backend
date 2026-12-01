// Document uploads over real HTTP: checklist placement, file type checks,
// limits, encryption at rest, owner-only access, agent review, deletion.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

const pdf = (n = 2000) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(n, 65)]);
const jpg = (n = 60000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);

async function upload(token, query, buf) {
  const res = await fetch(`${app.base}/api/appointments/documents?${new URLSearchParams(query)}`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' }, body: buf,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function download(token, path) {
  const res = await fetch(app.base + path, { headers: { Authorization: 'Bearer ' + token } });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}
const folder = (token, serviceId = 'ng_us_visa') => app.api('GET', `/api/appointments/documents?serviceId=${serviceId}`, { token });

describe('traveller documents', () => {
  it('starts with everything missing', async () => {
    const m = await addUser();
    const r = await folder(m.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.checklist.summary.provided, 0);
    assert.ok(r.body.checklist.summary.missing.length >= 3);
    assert.equal((await folder(m.token, 'nope')).status, 400);
    assert.equal((await app.api('GET', '/api/appointments/documents?serviceId=ng_us_visa')).status, 401);
  });

  it('files an upload from its name, encrypts it, and gives it back intact', async () => {
    const m = await addUser();
    const file = pdf();
    const r = await upload(m.token, { serviceId: 'ng_us_visa', name: 'DS-160 confirmation.pdf' }, file);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.suggested, true);
    assert.equal(r.body.document.checklistKey, 'ds-160-confirmation');
    assert.equal(r.body.checklist.summary.provided, 1);
    // Stored encrypted: the saved bytes are not the file.
    const stored = state.documentBlobs[r.body.document._id];
    assert.ok(!stored.includes(Buffer.from('%PDF')));
    const d = await download(m.token, `/api/appointments/documents/${r.body.document._id}/file`);
    assert.equal(d.status, 200);
    assert.ok(d.bytes.equals(file));
    assert.match(d.headers.get('content-disposition'), /attachment/);
    assert.equal(d.headers.get('x-content-type-options'), 'nosniff');
  });

  it('refuses files that are not PDFs or photos, and empty uploads', async () => {
    const m = await addUser();
    assert.equal((await upload(m.token, { serviceId: 'ng_us_visa', name: 'x.pdf' }, Buffer.from('MZ' + 'x'.repeat(100)))).status, 415);
    assert.equal((await upload(m.token, { serviceId: 'ng_us_visa', name: 'x.pdf' }, Buffer.alloc(0))).status, 400);
  });

  it('refuses files over 10 MB', async () => {
    const m = await addUser();
    const r = await upload(m.token, { serviceId: 'ng_us_visa', name: 'big.pdf' }, pdf(10 * 1024 * 1024));
    assert.equal(r.status, 413);
  });

  it('lets the traveller re-file, date, mark lines as not needed, and delete', async () => {
    const m = await addUser();
    const up = await upload(m.token, { serviceId: 'ng_us_visa', name: 'IMG_2031.jpg' }, jpg());
    assert.equal(up.body.document.checklistKey, null);
    assert.equal(up.body.checklist.other.length, 1);
    const id = up.body.document._id;

    const filed = await app.api('PATCH', `/api/appointments/documents/${id}`, { token: m.token, body: { key: 'valid-passport', expiresOn: '2020-01-01' } });
    assert.equal(filed.status, 200);
    const pass = filed.body.checklist.items.find(i => i.key === 'valid-passport');
    assert.equal(pass.status, 'problem'); // expired
    assert.match(pass.files[0].issues[0].text, /Expired/);

    const na = await app.api('POST', '/api/appointments/documents/not-applicable', { token: m.token, body: { serviceId: 'ng_us_visa', key: 'supporting-documents-for-your-visa-type' } });
    assert.equal(na.body.checklist.items.find(i => i.key === 'supporting-documents-for-your-visa-type').status, 'not_applicable');

    const del = await app.api('DELETE', `/api/appointments/documents/${id}`, { token: m.token });
    assert.equal(del.status, 200);
    assert.equal(state.documents.length, 0);
    assert.equal(Object.keys(state.documentBlobs).length, 0);
  });

  it('keeps each traveller\'s documents private', async () => {
    const m = await addUser();
    const other = await addUser();
    const id = (await upload(m.token, { serviceId: 'ng_us_visa', name: 'a.pdf' }, pdf())).body.document._id;
    assert.equal((await download(other.token, `/api/appointments/documents/${id}/file`)).status, 404);
    assert.equal((await app.api('DELETE', `/api/appointments/documents/${id}`, { token: other.token })).status, 404);
    assert.equal((await folder(other.token)).body.checklist.summary.provided, 0);
  });

  it('caps the number of files per service', async () => {
    const m = await addUser();
    for (let i = 0; i < 30; i++) assert.equal((await upload(m.token, { serviceId: 'ng_nin', name: `f${i}.pdf` }, pdf(50))).status, 201);
    assert.equal((await upload(m.token, { serviceId: 'ng_nin', name: 'one-more.pdf' }, pdf(50))).status, 409);
  });

  it('refuses client folders for individual accounts', async () => {
    const m = await addUser();
    assert.equal((await folder(m.token)).status, 200);
    assert.equal((await app.api('GET', '/api/appointments/documents?serviceId=ng_us_visa&clientId=' + 'a'.repeat(24), { token: m.token })).status, 400);
  });
});

describe('agent review', () => {
  it('shows the traveller\'s documents in checklist order on their request, and passes feedback back', async () => {
    const m = await addUser();
    const agent = await addUser({ role: 'coordinator' });
    await upload(m.token, { serviceId: 'ng_us_visa', name: 'passport.jpg', expiresOn: '2030-01-01' }, jpg());
    const reqId = (await app.api('POST', '/api/appointments/requests', { token: m.token, body: { serviceId: 'ng_us_visa', consent: true, acknowledgedRestrictions: true } })).body.request._id;

    assert.equal((await app.api('GET', `/api/appointments/desk/requests/${reqId}/documents`, { token: m.token })).status, 403);
    const docs = await app.api('GET', `/api/appointments/desk/requests/${reqId}/documents`, { token: agent.token });
    assert.equal(docs.status, 200);
    const passport = docs.body.checklist.items[0];
    assert.equal(passport.key, 'valid-passport');
    assert.equal(passport.files[0].packName, '01 Valid passport.jpg');

    const fileId = passport.files[0]._id;
    const got = await download(agent.token, `/api/appointments/desk/documents/${fileId}/file?as=${encodeURIComponent(passport.files[0].packName)}`);
    assert.equal(got.status, 200);
    assert.match(got.headers.get('content-disposition'), /01 Valid passport\.jpg/);

    assert.equal((await app.api('PATCH', `/api/appointments/desk/documents/${fileId}`, { token: agent.token, body: { status: 'needs_replacement' } })).status, 400);
    const rv = await app.api('PATCH', `/api/appointments/desk/documents/${fileId}`, { token: agent.token, body: { status: 'needs_replacement', note: 'The photo page is cut off' } });
    assert.equal(rv.status, 200);
    const mine = (await folder(m.token)).body.checklist.items[0];
    assert.equal(mine.status, 'problem');
    assert.match(mine.files[0].issues[0].text, /cut off/);
  });

  it('keeps other branches out', async () => {
    const north = await fakes.BranchRepository.create({ branchName: 'North', region: 'Gauteng' });
    const south = await fakes.BranchRepository.create({ branchName: 'South', region: 'Western Cape' });
    const m = await addUser(); await fakes.UserRepository.setBranch(m.user._id, north._id);
    const b = await addUser({ role: 'coordinator' }); await fakes.UserRepository.setBranch(b.user._id, south._id);
    const id = (await upload(m.token, { serviceId: 'ng_nin', name: 'a.pdf' }, pdf())).body.document._id;
    assert.equal((await download(b.token, `/api/appointments/desk/documents/${id}/file`)).status, 404);
  });
});

describe('account deletion', () => {
  it('removes the traveller\'s documents', async () => {
    const m = await addUser();
    await upload(m.token, { serviceId: 'ng_nin', name: 'a.pdf' }, pdf());
    assert.equal((await app.api('DELETE', '/api/auth/me', { token: m.token, body: { password: 'Passw0rd!' } })).status, 204);
    assert.equal(state.documents.length, 0);
    assert.equal(Object.keys(state.documentBlobs).length, 0);
  });
});
