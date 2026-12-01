// Safety (SafeReach): SOS, emergency numbers, check-in, reports, places near
// me, guide, phrases, safety profile, shake to SOS.
import { get, post, session, sendOrQueue } from '../core/api.js';
import { store } from '../core/store.js';
import { h, icon, sheet, toast, empty, skeleton, errorBox, formData, relTime, confirmSheet } from '../core/ui.js';
import { keepFile, getFile, deleteFile, asFile, newId } from '../core/devicefiles.js';
import { getPosition, lastPosition, countryAt, fmtCoord, distanceKm, mapsLink, directionsLink } from '../core/geo.js';
import { go } from '../core/router.js';
import { signInPrompt } from './profile.js';

export const title = 'Safety';

// ── Data ────────────────────────────────────────────────────────────────────
const cache = {};
async function data(name) {
  if (!cache[name]) cache[name] = fetch(`data/${name}.json`).then(r => r.json());
  return cache[name];
}
export async function countryNumbers(code) {
  const d = await data('emergency-numbers');
  return d.countries.find(c => c.code === code) || null;
}
const currentCountry = ctx => store.get('country') || ctx.brand.country || 'ZA';

function numbersBlock(c) {
  if (!c) return h('div.notice', 'No numbers for this country yet. Try 112 from a mobile phone, and confirm locally.');
  const items = [['General', c.general], ['Police', c.police], ['Ambulance', c.ambulance], ['Fire', c.fire]]
    .filter(([, n]) => n)
    .filter(([label, n], i, arr) => label === 'General' || arr.filter(x => x[1] === n).length === 1 || arr.findIndex(x => x[1] === n) === i);
  return h('div',
    h('div.numbers', items.map(([label, n]) => h('a.number', { href: 'tel:' + n.replace(/[^\d+*#]/g, '') }, h('small', label), h('b', n)))),
    c.notes ? h('p.small', { style: 'margin-top:10px' }, c.notes) : null,
    c.verified
      ? h('p.small.muted', h('span.badge.ok', 'Checked ' + c.checkedOn), ' ', h('a', { href: c.source, target: '_blank', rel: 'noopener' }, 'Source'))
      : h('p.small', h('span.badge.warn', 'Not yet checked'), ' These numbers have not been confirmed against an official source. Confirm them locally when you arrive.'));
}

// ── SOS sheet (opened from the SOS buttons everywhere) ──────────────────────
export async function openSOS(ctx, { source = 'manual' } = {}) {
  const code = currentCountry(ctx);
  const c = await countryNumbers(code);
  sheet(`Emergency help${c ? ' · ' + c.name : ''}`, close => {
    const status = h('div.small.muted');
    const alertBtn = h('button.btn.danger.block', { onclick: () => sendSOS(source, status, alertBtn) }, icon('alert', 'sm'), 'Alert my coordinators');
    return h('div',
      h('p', h('b', 'In danger, call the emergency number first.')),
      numbersBlock(c),
      h('div.form', { style: 'margin-top:14px' },
        session.signedIn ? alertBtn : h('button.btn.danger.block', { onclick: () => { close(); go('profile'); } }, 'Sign in to alert coordinators'),
        status,
        h('button.btn.secondary.block', { onclick: () => shareLocation() }, icon('share', 'sm'), 'Share my exact location'),
        h('button.btn.ghost.block', { onclick: () => { close(); go('safety/numbers'); } }, 'Numbers for another country')));
  });
}

async function sendSOS(source, status, btn) {
  btn.disabled = true;
  status.textContent = 'Getting your location...';
  const pos = await getPosition({ timeout: 8000 });
  status.textContent = 'Sending...';
  try {
    const r = await sendOrQueue('/sos', 'POST', { triggerSource: source, lat: pos ? fmtCoord(pos.lat) : undefined, lng: pos ? fmtCoord(pos.lng) : undefined });
    status.textContent = r.sent ? 'Your coordinators have been alerted.' : 'You are offline. The alert will be sent as soon as you reconnect. Call the emergency number now.';
  } catch (e) {
    status.textContent = e.message;
    btn.disabled = false;
  }
}

async function shareLocation() {
  const pos = await getPosition();
  if (!pos) { toast('Location is not available. Check location permission.'); return; }
  const text = `My location: ${fmtCoord(pos.lat)}, ${fmtCoord(pos.lng)} (accuracy about ${pos.accuracy} m)\n${mapsLink(fmtCoord(pos.lat), fmtCoord(pos.lng))}`;
  if (navigator.share) { try { await navigator.share({ title: 'My location', text }); return; } catch { /* cancelled */ } }
  try { await navigator.clipboard.writeText(text); toast('Location copied. Paste it into a message.'); }
  catch { sheet('My location', h('p', { style: 'user-select:all' }, text)); }
}

// ── Shake to SOS ────────────────────────────────────────────────────────────
export function initShake(ctx) {
  let last = 0, hits = 0, open = false;
  window.addEventListener('devicemotion', e => {
    if (!store.get('shake', false) || open) return;
    const a = e.accelerationIncludingGravity;
    if (!a) return;
    const force = Math.sqrt((a.x || 0) ** 2 + (a.y || 0) ** 2 + (a.z || 0) ** 2);
    const now = Date.now();
    if (force > 25) { hits = now - last < 800 ? hits + 1 : 1; last = now; }
    if (hits >= 3) {
      hits = 0; open = true;
      shakeCountdown(ctx).finally(() => { open = false; });
    }
  });
}

function shakeCountdown(ctx) {
  return new Promise(resolve => {
    let n = 5, timer;
    const count = h('div.countdown', String(n));
    const close = sheet('Sending SOS', c => h('div',
      h('p', 'Shake detected. Your coordinators will be alerted in:'), count,
      h('button.btn.secondary.block', { onclick: () => { clearInterval(timer); c(); } }, 'Cancel')), { onClose: resolve });
    timer = setInterval(() => {
      n -= 1; count.textContent = String(n);
      if (n <= 0) { clearInterval(timer); close(); if (session.signedIn) sendOrQueue('/sos', 'POST', { triggerSource: 'shake' }).then(() => toast('SOS sent')); openSOS(ctx, { source: 'shake' }); }
    }, 1000);
  });
}

// ── Hub ─────────────────────────────────────────────────────────────────────
const TOOLS = [
  ['checkin', 'clock', 'Check-in timer', 'Set a time to check in. If you do not, your coordinators are alerted with your last location.'],
  ['report', 'file', 'Report an incident', 'Log theft, assault, an accident or anything else. Sent to your coordinators.'],
  ['places', 'pin', 'Help near me', 'Hospitals, pharmacies, police, embassies, ATMs and more around you.'],
  ['numbers', 'phone', 'Emergency numbers', 'Numbers for 197 countries, with the source and date they were checked.'],
  ['guide', 'book', 'Emergency guide', 'What to do in a medical emergency, fire, robbery, earthquake or drowning.'],
  ['phrases', 'chat', 'Emergency phrases', 'Key phrases in 22 languages. Tap to copy.'],
  ['profile', 'heart', 'Safety profile', 'Blood type, allergies, medication with photos and prescriptions, and an emergency contact.'],
];

async function hub(view, ctx) {
  const c = await countryNumbers(currentCountry(ctx));
  view.append(
    h('div.page-head', h('div', h('h1', 'Safety'), h('p.muted', 'SafeReach keeps you and your coordinators connected while you travel.'))),
    h('div.card.sos-hero',
      h('div.row.between', h('div', h('h2', 'Need help now?'), h('p', { style: 'margin:0' }, c ? `${c.name}: general emergency ${c.general}` : 'Call the local emergency number.')),
        h('button.btn', { onclick: () => openSOS(ctx) }, 'Open SOS'))),
    h('div.grid.three', { style: 'margin-top:16px' }, TOOLS.map(([id, ic, name, desc]) =>
      h('a.card.link.tool', { href: '#/safety/' + id }, h('span.tool-icon', icon(ic)), h('div', h('h3', name), h('p.small.muted', { style: 'margin:0' }, desc))))));
}

// ── Emergency numbers ───────────────────────────────────────────────────────
async function numbersPage(view, route, ctx) {
  const d = await data('emergency-numbers');
  const code = route.query.country || currentCountry(ctx);
  const select = h('select', { 'aria-label': 'Country', onchange: e => { store.set('country', e.target.value); go('safety/numbers', { country: e.target.value }); } },
    d.countries.map(c => h('option', { value: c.code, selected: c.code === code }, c.name + (c.verified ? '' : ' (not yet checked)'))));
  const detect = h('button.btn.secondary', { onclick: async () => {
    const pos = await getPosition();
    const cc = pos && await countryAt(pos.lat, pos.lng);
    if (cc) go('safety/numbers', { country: cc }); else toast('Could not work out your country');
  } }, icon('pin', 'sm'), 'Use my location');
  view.append(back(), h('h1', 'Emergency numbers'),
    h('div.card', h('div.row', h('div', { style: 'flex:1;min-width:220px' }, select), detect)),
    h('div.card', numbersBlock(d.countries.find(c => c.code === code))),
    h('p.small.muted', { style: 'margin-top:12px' }, `${d.countries.filter(c => c.verified).length} of ${d.countries.length} countries checked against an official source so far. Updated ${d.updated}.`));
}

// ── Check-in ────────────────────────────────────────────────────────────────
let countdownTimer = null;
async function checkinPage(view, ctx) {
  view.append(back(), h('h1', 'Check-in timer'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in so your coordinators can be alerted if you do not check in.')); return; }
  const box = h('div', skeleton(1));
  view.append(box);
  let active;
  try { active = (await get('/checkin/active')).checkIn; } catch (e) { box.replaceChildren(errorBox(e)); return; }
  clearInterval(countdownTimer);

  if (active) {
    const count = h('div.countdown');
    const tick = () => {
      const left = Math.max(0, new Date(active.expiresAt).getTime() - Date.now());
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      count.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (!document.contains(count)) clearInterval(countdownTimer);
    };
    tick(); countdownTimer = setInterval(tick, 1000);
    const safe = async () => {
      const pos = await getPosition({ timeout: 6000 });
      const r = await sendOrQueue(`/checkin/${active._id}/safe`, 'PATCH', pos ? { lat: fmtCoord(pos.lat), lng: fmtCoord(pos.lng), accuracy: pos.accuracy } : undefined);
      toast(r.sent ? 'Marked safe' : 'Saved. It will be sent when you reconnect.');
      ctx.render();
    };
    const extend = async () => {
      const r = await sendOrQueue(`/checkin/${active._id}/extend`, 'PATCH', { minutes: 15 });
      toast(r.sent ? 'Extended by 15 minutes' : 'Saved. It will be sent when you reconnect.');
      ctx.render();
    };
    box.replaceChildren(h('div.card', { style: 'text-align:center' },
      h('p.muted', active.destination ? `Check-in for ${active.destination}` : 'Check-in running'), count,
      h('p.small.muted', 'If the timer runs out, your coordinators are alerted with your last known location.'),
      h('div.row', { style: 'justify-content:center' }, h('button.btn', { onclick: safe }, icon('check', 'sm'), "I'm safe"), h('button.btn.secondary', { onclick: extend }, '+15 minutes'))));
    return;
  }

  let minutes = 60;
  const chips = h('div.chips', [15, 30, 60, 120, 240].map(m => h('button.chip', { type: 'button', 'aria-pressed': String(m === minutes),
    onclick: e => { minutes = m; chips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); } },
    m < 60 ? `${m} min` : `${m / 60} h`)));
  const err = h('div.notice.danger.hidden');
  const form = h('form.form', err,
    h('label.field', 'Where are you going? (optional)', h('input', { name: 'destination', maxlength: 120, placeholder: 'e.g. Meeting in Sandton' })),
    h('div', h('div.small.muted', { style: 'font-weight:600;margin-bottom:6px' }, 'Check in within'), chips),
    h('button.btn.block', { type: 'submit' }, 'Start check-in'));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const pos = await getPosition({ timeout: 6000 });
    try {
      await post('/checkin', { durationMinutes: minutes, destination: formData(form).destination, lat: pos ? fmtCoord(pos.lat) : undefined, lng: pos ? fmtCoord(pos.lng) : undefined });
      toast('Check-in started');
      ctx.render();
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
  box.replaceChildren(h('div.card', form));
}

// ── Incident reports ────────────────────────────────────────────────────────
const INCIDENTS = [['theft', 'Theft'], ['assault', 'Assault'], ['accident', 'Accident'], ['fire', 'Fire'], ['medical', 'Medical'], ['other', 'Other']];
async function reportPage(view) {
  view.append(back(), h('h1', 'Report an incident'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in so your report reaches your coordinators.')); return; }
  let type = null;
  const chips = h('div.chips', INCIDENTS.map(([id, label]) => h('button.chip', { type: 'button', 'aria-pressed': 'false',
    onclick: e => { type = id; chips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); } }, label)));
  const err = h('div.notice.danger.hidden');
  const form = h('form.form', err, h('div', h('div.small.muted', { style: 'font-weight:600;margin-bottom:6px' }, 'What happened?'), chips),
    h('label.field', 'Describe it', h('textarea', { name: 'description', maxlength: 1000, required: true })),
    h('label.field', 'Where (optional)', h('input', { name: 'location', maxlength: 120 })),
    h('label.field', 'How serious?', h('select', { name: 'severity' }, h('option', { value: 'low' }, 'Low'), h('option', { value: 'medium', selected: true }, 'Medium'), h('option', { value: 'high' }, 'High'))),
    h('button.btn.block', { type: 'submit' }, 'Send report'));
  const list = h('div');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(form);
    if (!type) { err.textContent = 'Choose what happened.'; err.classList.remove('hidden'); return; }
    if (!d.description) { err.textContent = 'Please describe what happened.'; err.classList.remove('hidden'); return; }
    const pos = lastPosition();
    try {
      const r = await sendOrQueue('/incidents', 'POST', { type, description: d.description, severity: d.severity, location: d.location || undefined,
        lat: pos ? fmtCoord(pos.lat) : undefined, lng: pos ? fmtCoord(pos.lng) : undefined });
      toast(r.sent ? 'Report sent to your coordinators' : 'Saved. It will be sent when you reconnect.');
      form.reset(); type = null; chips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', 'false'));
      loadMine();
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
  async function loadMine() {
    try {
      const mine = await get('/incidents/mine');
      list.replaceChildren(h('div.card', h('h2', 'Your reports'), mine.length ? h('ul.list', mine.slice().reverse().slice(0, 10).map(i =>
        h('li', h('div.row.between', h('b', (INCIDENTS.find(x => x[0] === i.type) || [0, i.type])[1]), h('span.small.muted', relTime(i.reportedAt))),
          h('div.small', i.description), i.reviewedBy ? h('span.badge.ok', 'Reviewed by a coordinator') : h('span.badge', 'Received')))) : h('p.muted', 'No reports yet.')));
    } catch { /* offline: the form still works */ }
  }
  view.append(h('div.split', h('div.card.sticky', form), list));
  loadMine();
}

// ── Help near me (OpenStreetMap) ────────────────────────────────────────────
const PLACES = [
  ['hospital', 'Hospitals', '["amenity"="hospital"]'], ['clinic', 'Clinics', '["amenity"~"clinic|doctors"]'],
  ['pharmacy', 'Pharmacies', '["amenity"="pharmacy"]'], ['police', 'Police', '["amenity"="police"]'],
  ['embassy', 'Embassies', '["office"="diplomatic"]', 30000], ['atm', 'ATMs', '["amenity"="atm"]'], ['bank', 'Banks', '["amenity"="bank"]'],
  ['exchange', 'Currency exchange', '["amenity"="bureau_de_change"]'], ['fuel', 'Fuel', '["amenity"="fuel"]'],
  ['hotel', 'Hotels', '["tourism"~"hotel|guest_house"]'], ['supermarket', 'Supermarkets', '["shop"="supermarket"]'],
  ['restaurant', 'Restaurants', '["amenity"="restaurant"]'], ['info', 'Tourist information', '["tourism"="information"]["information"="office"]'],
  ['transport', 'Transport', '["amenity"~"bus_station|taxi"]'], ['worship', 'Places of worship', '["amenity"="place_of_worship"]'],
];
const FAITHS = [['', 'All faiths'], ['christian', 'Christian'], ['muslim', 'Muslim'], ['jewish', 'Jewish'], ['hindu', 'Hindu'], ['buddhist', 'Buddhist']];

async function placesPage(view, route) {
  const cat = PLACES.find(p => p[0] === route.query.type) || PLACES[0];
  const faith = route.query.faith || '';
  view.append(back(), h('h1', 'Help near me'),
    h('div.tabs', PLACES.map(([id, label]) => h('a', { href: `#/safety/places?type=${id}`, 'aria-current': id === cat[0] ? 'page' : null }, label))));
  if (cat[0] === 'worship') {
    view.append(h('div.chips', { style: 'margin-bottom:12px' }, FAITHS.map(([id, label]) => h('a.chip', { href: `#/safety/places?type=worship&faith=${id}`, 'aria-pressed': String(id === faith), style: 'display:inline-flex;align-items:center;text-decoration:none' }, label))));
  }
  const box = h('div', skeleton(4));
  view.append(box);
  const pos = await getPosition();
  if (!pos) { box.replaceChildren(h('div.notice', 'Allow location access to see places near you.')); return; }
  const radius = cat[3] || 3000;
  const filter = cat[2] + (cat[0] === 'worship' && faith ? `["religion"="${faith}"]` : '');
  const q = `[out:json][timeout:20];(node${filter}(around:${radius},${pos.lat},${pos.lng});way${filter}(around:${radius},${pos.lat},${pos.lng}););out center 60;`;
  try {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: q });
    const d = await r.json();
    const places = d.elements.map(e => {
      const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
      return { name: e.tags?.name || cat[1].replace(/s$/, ''), lat, lng, phone: e.tags?.phone || e.tags?.['contact:phone'], hours: e.tags?.opening_hours, km: distanceKm(pos, { lat, lng }) };
    }).filter(p => p.lat).sort((a, b) => a.km - b.km).slice(0, 30);
    if (!places.length) { box.replaceChildren(empty('pin', `No ${cat[1].toLowerCase()} found within ${radius / 1000} km.`)); return; }
    box.replaceChildren(h('div.grid.two', places.map(p => h('div.card.tight',
      h('div.row.between', h('b', p.name), h('span.badge', p.km < 1 ? `${Math.round(p.km * 1000)} m` : `${p.km.toFixed(1)} km`)),
      p.hours ? h('div.small.muted', p.hours) : null,
      h('div.row', { style: 'margin-top:8px' },
        h('a.btn.sm', { href: directionsLink(p.lat, p.lng), target: '_blank', rel: 'noopener' }, 'Directions'),
        p.phone ? h('a.btn.sm.secondary', { href: 'tel:' + p.phone.replace(/[^\d+]/g, '') }, icon('phone', 'sm'), 'Call') : null)))),
    h('p.small.muted', { style: 'margin-top:12px' }, 'Data from OpenStreetMap contributors. Opening hours may be out of date.'));
  } catch {
    box.replaceChildren(h('div.notice', 'Could not load places right now. Try again in a moment.'));
  }
}

// ── Guide and phrases ───────────────────────────────────────────────────────
async function guidePage(view, route) {
  const d = await data('guide');
  const g = d.guides.find(x => x.id === route.query.topic) || d.guides[0];
  view.append(back(), h('h1', 'Emergency guide'),
    h('div.notice.info', d.disclaimer),
    h('div.tabs', d.guides.map(x => h('a', { href: `#/safety/guide?topic=${x.id}`, 'aria-current': x.id === g.id ? 'page' : null }, x.title))),
    h('div.card', h('ol.list', { style: 'padding-left:0' }, g.steps.map((s, i) => h('li', h('b', `${i + 1}. ${s.title}`), h('p', { style: 'margin:4px 0 0' }, s.text)))),
      g.tip ? h('p.notice.info', { style: 'margin:12px 0 0' }, g.tip) : null));
}

async function phrasesPage(view) {
  const d = await data('phrases');
  const langs = Object.keys(d.languages);
  const lang = store.get('phraseLang', 'English');
  const select = h('select', { 'aria-label': 'Language', onchange: e => { store.set('phraseLang', e.target.value); ctxRender(); } },
    langs.map(l => h('option', { value: l, selected: l === lang }, l)));
  view.append(back(), h('h1', 'Emergency phrases'), h('div.card', h('label.field', 'Language', select)),
    h('div.grid.two', { style: 'margin-top:16px' }, (d.languages[lang] || []).map(p => h('button.card.tight', {
      style: 'text-align:left;cursor:pointer;font:inherit;color:inherit',
      onclick: async () => { try { await navigator.clipboard.writeText(p.local); toast('Copied'); } catch { toast(p.local); } },
    }, h('div.small.muted', p.en), h('div', { style: 'font-size:1.15rem;font-weight:700' }, p.local), p.roman ? h('div.small.muted', p.roman) : null))),
    h('p.small.muted', { style: 'margin-top:12px' }, d.note));
}
let ctxRender = () => {};

// ── Safety profile (stays on this device) ───────────────────────────────────
const PROFILE_FIELDS = [
  ['name', 'Full name'], ['bloodType', 'Blood type'], ['allergies', 'Allergies'], ['conditions', 'Medical conditions'],
  ['contactName', 'Emergency contact name'], ['contactPhone', 'Emergency contact phone'], ['notes', 'Other notes'],
];
const MEDS = 'safetyMedications';

// Medication list: name, dose, when to take it, photos of the pack and the
// prescription. Kept on this device only (photos in IndexedDB).
function loadMeds() {
  const meds = store.get(MEDS, null);
  if (meds) return meds;
  const old = store.get('safetyProfile', {}).medications; // earlier versions had one text box
  const start = old ? [{ id: newId(), name: old, dose: '', schedule: '', doctor: '', notes: '', photos: [], prescriptions: [] }] : [];
  store.set(MEDS, start);
  return start;
}
const saveMeds = meds => store.set(MEDS, meds);

function medLine(m) {
  return [m.name, m.dose, m.schedule].filter(Boolean).join(', ') + (m.doctor ? ` (prescribed by ${m.doctor})` : '');
}

// Thumbnail for a stored file; tap to view it full size.
function thumb(meta, { onRemove, zoom = true } = {}) {
  const box = h('div.thumb', { title: meta.name });
  getFile(meta.id).then(rec => {
    if (!rec) { box.append(h('span.small.muted', 'Missing')); return; }
    const url = URL.createObjectURL(rec.blob);
    const view = rec.type === 'application/pdf' && !zoom
      ? h('span.thumb-pdf', icon('file'), h('span', 'PDF'))
      : rec.type === 'application/pdf'
      ? h('a.thumb-pdf', { href: url, target: '_blank', rel: 'noopener' }, icon('file'), h('span', 'PDF'))
      : h('img', { src: url, alt: meta.name, onclick: zoom ? () => viewImage(url, meta.name) : null });
    box.prepend(view);
  }).catch(() => box.append(h('span.small.muted', 'Cannot show')));
  if (onRemove) box.append(h('button.thumb-x', { type: 'button', 'aria-label': `Remove ${meta.name}`, onclick: onRemove }, icon('x', 'sm')));
  return box;
}

function viewImage(url, name) {
  sheet(name, h('img', { src: url, alt: name, style: 'width:100%;border-radius:10px' }), { wide: true });
}

function filePicker(label, hint, accept, list) {
  const grid = h('div.thumbs');
  const draw = () => grid.replaceChildren(...list.map(m => thumb(m, { onRemove: () => { list.splice(list.indexOf(m), 1); draw(); } })));
  const input = h('input', { type: 'file', accept, multiple: true, class: 'sr-only' }); // the phone offers camera or gallery
  input.addEventListener('change', async () => {
    for (const f of input.files) {
      try { list.push(await keepFile(f)); } catch (e) { toast(e.message); }
    }
    input.value = '';
    draw();
  });
  draw();
  return h('div.field',
    h('span.combo-label', label), h('span.small.muted', hint), grid,
    h('label.btn.secondary.sm', { style: 'justify-self:start' }, icon('upload', 'sm'), 'Add', input));
}

function editMed(existing, onDone) {
  const m = existing ? { ...existing, photos: [...existing.photos], prescriptions: [...existing.prescriptions] }
    : { id: newId(), name: '', dose: '', schedule: '', doctor: '', notes: '', photos: [], prescriptions: [] };
  const before = new Set([...(existing ? existing.photos : []), ...(existing ? existing.prescriptions : [])].map(f => f.id));
  let saved = false;
  sheet(existing ? 'Edit medication' : 'Add medication', close => {
    const form = h('form.form', { novalidate: true },
      h('label.field', 'Medicine name', h('input', { name: 'name', value: m.name, required: true, placeholder: 'For example Metformin 500 mg' })),
      h('div.cols',
        h('label.field', 'Dose', h('input', { name: 'dose', value: m.dose, placeholder: '1 tablet' })),
        h('label.field', 'When to take it', h('input', { name: 'schedule', value: m.schedule, placeholder: 'Morning and night, with food' }))),
      h('label.field', 'Prescribed by (optional)', h('input', { name: 'doctor', value: m.doctor, placeholder: 'Doctor or clinic' })),
      filePicker('Photos of the medicine', 'The box, bottle or blister pack, so it can be recognised or bought abroad.', 'image/*', m.photos),
      filePicker('Prescription', 'A photo or PDF of the prescription. Useful at customs and pharmacies.', 'image/*,application/pdf', m.prescriptions),
      h('label.field', 'Notes (optional)', h('textarea', { name: 'notes', value: m.notes, placeholder: 'Keep cool, do not take with alcohol' })),
      h('div.row',
        h('button.btn', { type: 'submit' }, 'Save on this device'),
        existing ? h('button.btn.ghost.danger', { type: 'button', onclick: async () => {
          if (!await confirmSheet('Delete medication', `Delete ${existing.name} and its photos from this device?`, 'Delete', { danger: true })) return;
          for (const f of [...existing.photos, ...existing.prescriptions]) await deleteFile(f.id).catch(() => {});
          saveMeds(loadMeds().filter(x => x.id !== existing.id));
          saved = true; close(); onDone(); toast('Deleted');
        } }, icon('trash', 'sm'), 'Delete') : null));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      if (!d.name) { toast('Add the medicine name'); return; }
      Object.assign(m, { name: d.name, dose: d.dose, schedule: d.schedule, doctor: d.doctor, notes: d.notes });
      const all = loadMeds();
      const i = all.findIndex(x => x.id === m.id);
      if (i >= 0) all[i] = m; else all.push(m);
      saveMeds(all);
      // Files removed while editing are deleted from the device.
      const keep = new Set([...m.photos, ...m.prescriptions].map(f => f.id));
      for (const id of before) if (!keep.has(id)) await deleteFile(id).catch(() => {});
      saved = true; close(); onDone(); toast('Saved on this device');
    });
    return form;
  }, { wide: true, onClose: () => {
    if (saved) return;
    // Closed without saving: drop files added in this sheet.
    for (const f of [...m.photos, ...m.prescriptions]) if (!before.has(f.id)) deleteFile(f.id).catch(() => {});
  } });
}

function medsCard() {
  const list = h('div.meds');
  const draw = () => {
    const meds = loadMeds();
    list.replaceChildren(...(meds.length ? meds.map(m => h('button.med', { type: 'button', onclick: () => editMed(m, draw) },
      h('div.med-head', h('b', m.name), h('span.row', { style: 'gap:6px' },
        m.photos.length ? h('span.badge', `${m.photos.length} photo${m.photos.length > 1 ? 's' : ''}`) : null,
        m.prescriptions.length ? h('span.badge.ok', 'Prescription') : h('span.badge.warn', 'No prescription'))),
      (m.dose || m.schedule) ? h('div.small.muted', [m.dose, m.schedule].filter(Boolean).join(', ')) : null,
      m.photos.length || m.prescriptions.length ? h('div.thumbs.small', [...m.photos, ...m.prescriptions].slice(0, 4).map(f => thumb(f, { zoom: false }))) : null))
      : [h('p.muted', { style: 'margin:0' }, 'Add each medicine you travel with. A photo of the pack and the prescription help at customs, pharmacies and hospitals abroad.')]));
  };
  draw();
  return h('div.card', { style: 'margin-top:16px' },
    h('div.row.between', { style: 'margin-bottom:12px' }, h('h2', { style: 'margin:0' }, 'Medication and prescriptions'),
      h('button.btn.sm', { type: 'button', onclick: () => editMed(null, draw) }, icon('plus', 'sm'), 'Add medication')),
    list);
}

function profilePage(view) {
  const saved = store.get('safetyProfile', {});
  const form = h('form.form', h('div.cols', PROFILE_FIELDS.map(([k, label]) =>
    h('label.field', label, k === 'notes' ? h('textarea', { name: k, value: saved[k] || '' }) : h('input', { name: k, value: saved[k] || '', type: k === 'contactPhone' ? 'tel' : 'text' })))),
  h('div.row', h('button.btn', { type: 'submit' }, 'Save on this device'), h('button.btn.secondary', { type: 'button', onclick: share }, icon('share', 'sm'), 'Share')));
  form.addEventListener('submit', e => { e.preventDefault(); store.set('safetyProfile', { ...store.get('safetyProfile', {}), ...formData(form) }); toast('Saved on this device'); });
  async function share() {
    const d = formData(form);
    const meds = loadMeds();
    const lines = PROFILE_FIELDS.filter(([k]) => d[k]).map(([k, label]) => `${label}: ${d[k]}`);
    if (meds.length) lines.push('Medication:', ...meds.map(m => `- ${medLine(m)}`));
    const text = lines.join('\n');
    if (!text) { toast('Fill in your profile first'); return; }
    // Photos and prescriptions go along where the phone can share files.
    let files = [];
    try { files = (await Promise.all(meds.flatMap(m => [...m.photos, ...m.prescriptions]).map(asFile))).filter(Boolean); } catch { files = []; }
    if (navigator.share) {
      const withFiles = files.length && navigator.canShare && navigator.canShare({ files }) ? { files } : {};
      try { await navigator.share({ title: 'Safety profile', text, ...withFiles }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      try { await navigator.share({ title: 'Safety profile', text }); return; } catch { return; }
    }
    try { await navigator.clipboard.writeText(text); toast(files.length ? 'Copied the text. Photos can be shared from a phone.' : 'Copied'); } catch { toast('Sharing is not available'); }
  }
  view.append(back(), h('h1', 'Safety profile'),
    h('div.notice.info', 'Stored only on this device, photos included. Share it with your travel companions or show it to medical staff.'),
    h('div.card', form), medsCard());
}

const back = () => h('a.btn.ghost.sm', { href: '#/safety', style: 'padding-left:0;margin-bottom:6px' }, 'Back to Safety');

export async function render(view, route, ctx) {
  ctxRender = ctx.render;
  const page = route.rest[0];
  if (page === 'numbers') return numbersPage(view, route, ctx);
  if (page === 'checkin') return checkinPage(view, ctx);
  if (page === 'report') return reportPage(view);
  if (page === 'places') return placesPage(view, route);
  if (page === 'guide') return guidePage(view, route);
  if (page === 'phrases') return phrasesPage(view);
  if (page === 'profile') return profilePage(view);
  return hub(view, ctx);
}

export async function activeCheckin() {
  if (!session.signedIn) return null;
  try { return (await get('/checkin/active')).checkIn; } catch { return null; }
}
