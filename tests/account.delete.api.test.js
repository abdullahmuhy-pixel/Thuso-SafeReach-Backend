// Deleting your own account (required by Google Play and the App Store):
// password confirmation, members only, every module's data removed, agency
// business records kept but unlinked, and the old token stops working.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fakes, state, addUser, startApp } = require('./helpers/setup');

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.close(); });
beforeEach(() => fakes.reset());

const remove = (token, password) => app.api('DELETE', '/api/auth/me', { token, body: password === undefined ? {} : { password } });

describe('DELETE /api/auth/me', () => {
  it('needs a signed-in user and the right password', async () => {
    assert.equal((await remove(null, 'Passw0rd!')).status, 401);
    const m = await addUser();
    assert.equal((await remove(m.token)).status, 400);
    assert.equal((await remove(m.token, 'wrong-password')).status, 400);
    assert.equal(state.users.length, 1);
  });

  it('is for travellers only; staff are removed by an admin', async () => {
    const agent = await addUser({ role: 'coordinator' });
    assert.equal((await remove(agent.token, 'Passw0rd!')).status, 403);
  });

  it('removes the account and everything the traveller created, and keeps other people\'s data', async () => {
    const m = await addUser();
    const other = await addUser();
    for (const u of [m, other]) {
      await app.api('POST', '/api/sos', { token: u.token, body: {} });
      await app.api('POST', '/api/appointments/requests', { token: u.token, body: { serviceId: 'ng_passport', consent: true } });
    }
    const cust = await fakes.AgencyRepository.createCustomer({ fullName: 'Linked', userId: m.user._id });
    assert.equal(state.alerts.length, 2);
    assert.equal(state.serviceRequests.length, 2);

    assert.equal((await remove(m.token, 'Passw0rd!')).status, 204);
    assert.equal(state.users.some(u => u._id === m.user._id), false);
    assert.equal(state.alerts.length, 1);
    assert.equal(state.serviceRequests.length, 1);
    assert.equal(state.serviceRequests[0].userId, String(other.user._id));
    assert.equal(state.customers.find(c => c._id === cust._id).userId, null); // business record kept, unlinked
    // The old session no longer works.
    assert.equal((await app.api('GET', '/api/appointments/requests', { token: m.token })).status, 401);
  });
});
