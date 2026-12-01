// End-to-end check against a running Boardright server. Creates a throwaway
// traveller and agency, exercises the main flows, then deletes both accounts.
//   API=https://<host>/api node scripts/live-check.mjs
const API = (process.env.API || '').replace(/\/$/, '');
if (!/^https:\/\//.test(API)) { console.error('Set API=https://<host>/api'); process.exit(2); }
const SITE = API.replace(/\/api$/, '');
let failed = 0;

// After a push, wait until the server runs that commit (Render takes a few
// minutes to deploy), so the check never tests the previous version.
const WANT = (process.env.EXPECT_COMMIT || '').trim();
if (WANT) {
  const until = Date.now() + 15 * 60 * 1000;
  let seen = null;
  for (;;) {
    try { const r = await fetch(API + '/health'); seen = (await r.json()).commit; } catch { seen = null; }
    if (seen && seen.startsWith(WANT)) { console.log(`Server runs ${WANT.slice(0, 7)}; checking.`); break; }
    if (Date.now() > until) { console.log(`Server still runs ${seen ? seen.slice(0, 7) : 'an unknown version'} after 15 minutes; checking anyway.`); break; }
    await new Promise(r => setTimeout(r, 20000));
  }
}
const ok = (cond, label, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra !== '' ? '  (' + extra + ')' : ''}`); if (!cond) failed++; };

async function call(method, path, { token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = 'application/octet-stream';
  const res = await fetch(API + path, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, body: data };
}
const phone = () => '+2785' + String(Math.floor(1000000 + Math.random() * 8999999));
const PASSWORD = 'Check' + Math.floor(Math.random() * 1e6) + '!Aa';

const health = await call('GET', '/health');
ok(health.status === 200 && health.body.status === 'ok', 'health');
const platform = await call('GET', '/platform');
ok(platform.status === 200 && platform.body.brand.name === 'Boardright', 'brand is Boardright', platform.body && platform.body.brand && platform.body.brand.name);
ok(platform.status === 200 && ['accounts', 'safety', 'flights', 'appointments', 'agency', 'stays'].every(m => platform.body.modules.some(x => x.id === m)), 'all modules on');
for (const page of ['/', '/terms', '/privacy', '/app/', '/app/privacy.html', '/app/desk.html']) {
  const r = await fetch(SITE + page);
  ok(r.status === 200, 'page ' + page, r.status);
}
// Flight prices: real fares once TRAVELPAYOUTS_TOKEN (or DUFFEL_TOKEN) is set,
// otherwise a clear 503 "not connected yet".
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const flights = await call('GET', `/flights/search?origin=JNB&destination=LOS&depart=${inDays(45)}`);
if (flights.status === 200) {
  const b = flights.body || {};
  const c = b.cheapest;
  ok(!b.demo && Array.isArray(b.offers), 'flight search returns real fares',
    `${b.count} fares JNB-LOS from ${(b.sources || []).map(x => x.name || x.id || x).join(', ')}; cheapest ${c ? c.price.amount + ' ' + c.price.currency : 'none'}${b.warnings && b.warnings.length ? '; warnings: ' + b.warnings.join(' ') : ''}`);
} else {
  ok(flights.status === 503, 'flight search answers (prices not connected)', `${flights.status} ${flights.body && flights.body.error ? flights.body.error : ''}`);
}
const cal = await call('GET', `/flights/calendar?origin=JNB&destination=CPT&month=${inDays(45).slice(0, 7)}`);
ok(cal.status === 200 || cal.status === 503, 'cheapest-days calendar answers',
  cal.status === 200 ? `${cal.body.days.length} days JNB-CPT from ${cal.body.source}; cheapest ${cal.body.cheapest ? JSON.stringify(cal.body.cheapest) : 'none'}` : `${cal.status} ${(cal.body && cal.body.error) || ''}`);

// Notifications: the server key phones need to subscribe.
const pk = await call('GET', '/push/key');
ok(pk.status === 200 && Buffer.from(String(pk.body && pk.body.publicKey), 'base64url').length === 65, 'notification key available', pk.status === 200 ? 'P-256 public key' : `${pk.status}`);

// From / To suggestions while typing.
for (const term of ['lagos', 'johannesburg', 'london']) {
  const pl = await call('GET', `/flights/places?q=${term}`);
  const list = (pl.body && pl.body.places) || [];
  ok(pl.status === 200 && list.length > 0, `airport suggestions for "${term}"`,
    `${pl.body && pl.body.source}: ${list.slice(0, 4).map(x => `${x.type} ${x.name} (${x.code})`).join('; ')}`);
}

// Live hotel prices (LiteAPI), or a clear "not connected".
const hs = await call('GET', `/stays/hotels/search?destination=Lagos&checkIn=${inDays(30)}&checkOut=${inDays(33)}&adults=2&currency=NGN`);
if (hs.status === 200) {
  const c = hs.body.hotels[0];
  ok(Array.isArray(hs.body.hotels), 'live hotel prices', `${hs.body.hotels.length} hotels in ${hs.body.place && hs.body.place.name} (${hs.body.place && hs.body.place.address}) from ${hs.body.source}${hs.body.sandbox ? ' (test key)' : ''}; also matched: ${(hs.body.alternatives || []).map(a => `${a.name}, ${a.address}`).join(' | ') || 'none'}; cheapest ${c ? `${c.name} ${c.price.amount} ${c.price.currency}, ${c.stars || '?'} stars, photo ${c.photo ? 'yes' : 'no'}` : 'none'}`);
} else {
  ok(hs.status === 503, 'hotel search answers (prices not connected)', `${hs.status} ${hs.body && hs.body.error}`);
}

// Individual traveller
const me = await call('POST', '/auth/register', { body: { fullName: 'Live Check', phoneNumber: phone(), password: PASSWORD } });
ok(me.status === 201, 'sign up (individual)', `${me.status} ${me.body && me.body.error ? me.body.error : ''}`);
const t = me.body && me.body.token;
if (t) {
  const za = await call('GET', '/appointments/services?country=ZA');
  ok(za.status === 200 && za.body.services.length >= 7, 'South African services listed', za.body && za.body.services ? za.body.services.length : za.status);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(4000, 32)]);
  const up = await call('POST', '/appointments/documents?serviceId=ng_us_visa&name=DS-160%20confirmation.pdf', { token: t, raw: pdf });
  ok(up.status === 201 && up.body.document.checklistKey === 'ds-160-confirmation', 'upload filed on the checklist', `${up.status} ${up.body ? (up.body.error || up.body.document.checklistKey) : ''}`);
  if (up.status === 201) {
    const back = await fetch(`${API}/appointments/documents/${up.body.document._id}/file`, { headers: { Authorization: 'Bearer ' + t } });
    const bytes = Buffer.from(await back.arrayBuffer());
    ok(back.status === 200 && bytes.equals(pdf), 'document comes back intact (encrypted at rest)');
  }
  const req = await call('POST', '/appointments/requests', { token: t, body: { serviceId: 'za_dirco_legalisation', consent: true, location: 'Pretoria' } });
  ok(req.status === 201, 'booking request sent', `${req.status} ${req.body && req.body.error ? req.body.error : ''}`);
  const hotel = await call('POST', '/stays/requests', { token: t, body: { kind: 'hotel', consent: true, destination: 'Lagos', checkIn: inDays(30), checkOut: inDays(33), adults: 2, wants: ['breakfast'] } });
  ok(hotel.status === 201 && hotel.body.request.hotel.nights === 3, 'hotel request sent', `${hotel.status} ${hotel.body && (hotel.body.error || hotel.body.request.summary)}`);
  // Hotel card checkout: price held, card form key issued (paying needs a person).
  const pick = hs.status === 200 && hs.body.hotels[0];
  if (pick) {
    const co = await call('POST', '/stays/checkout', { token: t, body: { hotelId: pick.id, name: pick.name, destination: 'Lagos', checkIn: inDays(30), checkOut: inDays(33), adults: 2, currency: pick.price.currency,
      guest: { firstName: 'Live', lastName: 'Check', email: 'livecheck@example.com' } } });
    ok(co.status === 201 && /^pi_/.test(co.body.checkout.secretKey), 'hotel card checkout starts',
      co.status === 201 ? `${pick.name}: ${co.body.checkout.currency} ${(co.body.checkout.amountCents / 100).toFixed(2)} held (shown ${pick.price.amount}), card form ${co.body.checkout.publicKey}` : `${co.status} ${co.body && co.body.error}`);
  }
  const car = await call('POST', '/stays/requests', { token: t, body: { kind: 'car', consent: true, pickupLocation: 'Cape Town Airport', pickupDate: inDays(30), pickupTime: '10:00', returnDate: inDays(34), returnTime: '11:00', driverAge: 30 } });
  ok(car.status === 201 && car.body.request.car.days === 5, 'car hire request sent', `${car.status} ${car.body && (car.body.error || car.body.request.summary)}`);
  if (hotel.status === 201) {
    const c = await call('POST', `/stays/requests/${hotel.body.request._id}/cancel`, { token: t });
    ok(c.status === 200 && c.body.request.status === 'cancelled', 'hotel request cancelled', c.status);
  }
  const del = await call('DELETE', '/auth/me', { token: t, body: { password: PASSWORD } });
  ok(del.status === 204, 'account deleted', del.status);
  const after = await call('GET', '/appointments/requests', { token: t });
  ok(after.status === 401, 'old session refused after deletion', after.status);
}

// Agency
const ag = await call('POST', '/auth/register', { body: { fullName: 'Live Check', phoneNumber: phone(), password: PASSWORD, accountType: 'agency', agencyName: 'Live Check Agency' } });
ok(ag.status === 201 && ag.body.user.accountType === 'agency', 'sign up (agency)', ag.status);
const at = ag.body && ag.body.token;
if (at) {
  const c = await call('POST', '/appointments/clients', { token: at, body: { fullName: 'Test Client', consent: true } });
  ok(c.status === 201, 'agency adds a client', c.status);
  if (c.status === 201) {
    const r = await call('POST', '/appointments/requests', { token: at, body: { serviceId: 'ng_nin', consent: true, clientId: c.body.client._id } });
    ok(r.status === 201 && r.body.request.clientName === 'Test Client', 'request for a client', r.status);
  }
  const del = await call('DELETE', '/auth/me', { token: at, body: { password: PASSWORD } });
  ok(del.status === 204, 'agency account deleted', del.status);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
