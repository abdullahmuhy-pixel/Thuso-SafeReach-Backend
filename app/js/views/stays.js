// Hotels and car hire: tell us what you need, an agent finds options and
// sends a quote you accept and pay in the app.
//   #/stays/hotels             hotel request
//   #/stays/hotels/requests    my hotel requests
//   #/stays/cars               car hire request
//   #/stays/cars/requests      my car hire requests
import { get, post, session } from '../core/api.js';
import { h, icon, toast, empty, skeleton, errorBox, formData, confirmSheet, relTime, isoToday, addDaysIso, money, sheet, dateLabel } from '../core/ui.js';
import { go } from '../core/router.js';
import { store } from '../core/store.js';
import { signInPrompt } from './profile.js';
import { clientSheet } from './appointments.js';

export const title = 'Hotels and car hire';

const isAgency = () => !!(session.user && session.user.role === 'member' && session.user.accountType === 'agency');
let optionsPromise = null;
const options = () => (optionsPromise ||= get('/stays/options', { auth: false }).catch(e => { optionsPromise = null; throw e; }));

// Flights / Hotels / Car hire, at the top of each travel page.
export function travelSwitch(active, ctx) {
  if (!ctx.modules.includes('stays')) return null;
  const items = [['flights', 'plane', 'Flights', '#/flights'], ['hotels', 'bed', 'Hotels', '#/stays/hotels'], ['cars', 'car', 'Car hire', '#/stays/cars']];
  return h('nav.seg', { 'aria-label': 'Travel' }, items.map(([id, ic, label, href]) =>
    h('a', { href, 'aria-current': id === active ? 'page' : null }, icon(ic, 'sm'), label)));
}

function tabs(kind, page) {
  return h('div.tabs',
    h('a', { href: `#/stays/${kind}`, 'aria-current': page === 'new' ? 'page' : null }, 'New request'),
    h('a', { href: `#/stays/${kind}/requests`, 'aria-current': page === 'requests' ? 'page' : null }, isAgency() ? 'Requests' : 'My requests'));
}

const howItWorks = kind => h('div.card',
  h('h3', { style: 'margin-top:0' }, 'How it works'),
  h('ol.bullets',
    h('li', kind === 'hotel' ? 'Tell us where and when you need to stay.' : 'Tell us where and when you need a car.'),
    h('li', 'An agent compares options and sends you a quote here in the app.'),
    h('li', 'Accept the quote and pay. We book it and send you the confirmation number.')),
  h('p.small.muted', { style: 'margin-bottom:0' }, 'Nothing is booked or charged until you accept a quote.'));

function checkGroup(legend, prefix, map, chosen = []) {
  return h('fieldset.choices',
    h('legend', legend),
    h('div.checks', Object.entries(map).map(([k, label]) =>
      h('label.check', h('input', { type: 'checkbox', name: `${prefix}:${k}`, checked: chosen.includes(k) }), h('span', label)))));
}
const picked = (d, prefix) => Object.keys(d).filter(k => k.startsWith(prefix + ':') && d[k]).map(k => k.slice(prefix.length + 1));

async function whoPicker(kind) {
  if (!isAgency()) return { el: null, clientId: () => null };
  const clients = await get('/appointments/clients').then(r => r.clients).catch(() => []);
  const select = h('select', { name: 'clientId', onchange: async e => {
    if (e.target.value !== '+') return;
    const c = await clientSheet();
    if (c) { select.insertBefore(h('option', { value: c._id }, c.fullName), select.lastChild); select.value = c._id; } else select.value = '';
  } },
    h('option', { value: '' }, 'My agency'),
    clients.map(c => h('option', { value: c._id }, c.fullName + (c.reference ? ` (${c.reference})` : ''))),
    h('option', { value: '+' }, 'Add a new client...'));
  return { el: h('label.field', 'Who is this for?', select), clientId: () => (select.value && select.value !== '+' ? select.value : null) };
}

function budgetFields(opts, per) {
  return h('div.cols',
    h('label.field', `Budget per ${per} (optional)`, h('input', { name: 'budget', inputmode: 'decimal', placeholder: 'e.g. 1500', maxlength: 12 })),
    h('label.field', 'Currency', h('select', { name: 'budgetCurrency' }, opts.currencies.map(c => h('option', { value: c, selected: c === opts.currency }, c)))));
}

function submitHandler(form, err, kind, build, who) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.classList.add('hidden');
    const d = formData(form);
    if (!d.consent) { err.textContent = 'Please tick the box to agree to how we handle your request.'; err.classList.remove('hidden'); return; }
    const body = { ...build(d), kind, consent: true, clientId: who.clientId() || undefined, notes: d.notes || null };
    if (d.budget) { body.budget = d.budget; body.budgetCurrency = d.budgetCurrency; }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await post('/stays/requests', body);
      toast('Request sent. An agent will send you a quote.');
      go(`stays/${kind === 'hotel' ? 'hotels' : 'cars'}/requests`);
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
  });
}

const consentBox = () => h('label.check', h('input', { type: 'checkbox', name: 'consent' }),
  h('span', 'I agree that an agent may use these details to find and book this for me. I will check the quote before paying.'));

async function hotelForm(view) {
  const opts = await options();
  const last = store.get('lastHotelRequest', {});
  const checkIn = addDaysIso(isoToday(), 14);
  const err = h('div.notice.danger.hidden');
  const who = await whoPicker('hotel');
  const form = h('form.form', { novalidate: true }, err, who.el,
    h('div.cols',
      h('label.field', 'City or town', h('input', { name: 'destination', required: true, maxlength: 120, value: last.destination || '', placeholder: 'e.g. Lagos' })),
      h('label.field', 'Area or landmark (optional)', h('input', { name: 'area', maxlength: 120, placeholder: 'e.g. Lekki, near the airport' }))),
    h('div.cols',
      h('label.field', 'Check-in', h('input', { name: 'checkIn', type: 'date', min: isoToday(), value: checkIn, required: true })),
      h('label.field', 'Check-out', h('input', { name: 'checkOut', type: 'date', min: isoToday(), value: addDaysIso(checkIn, 3), required: true }))),
    h('div.cols.three',
      h('label.field', 'Rooms', h('input', { name: 'rooms', type: 'number', min: 1, max: 9, value: 1 })),
      h('label.field', 'Adults', h('input', { name: 'adults', type: 'number', min: 1, max: 30, value: last.adults || 1 })),
      h('label.field', 'Children', h('input', { name: 'children', type: 'number', min: 0, max: 20, value: 0 }))),
    h('label.field', 'Hotel standard', h('select', { name: 'minStars' },
      [['', 'Any'], ['3', '3 stars or more'], ['4', '4 stars or more'], ['5', '5 stars']].map(([v, l]) => h('option', { value: v }, l)))),
    checkGroup('Must have (optional)', 'want', opts.hotelWants),
    budgetFields(opts, 'night'),
    h('label.field', 'Anything else (optional)', h('textarea', { name: 'notes', rows: 2, maxlength: 1000, placeholder: 'e.g. quiet room, late arrival, near the embassy' })),
    consentBox(),
    h('button.btn.block', { type: 'submit' }, icon('bed', 'sm'), 'Ask for hotel options'));
  submitHandler(form, err, 'hotel', d => {
    store.set('lastHotelRequest', { destination: d.destination, adults: d.adults });
    return {
      destination: d.destination, area: d.area || null, checkIn: d.checkIn, checkOut: d.checkOut,
      rooms: Number(d.rooms) || 1, adults: Number(d.adults) || 1, children: Number(d.children) || 0,
      minStars: d.minStars ? Number(d.minStars) : null, wants: picked(d, 'want'),
    };
  }, who);
  view.append(h('div.split', h('div.sticky', howItWorks('hotel')), h('div.card', h('h2', { style: 'margin-top:0' }, 'Find a hotel'), form)));
}

// ── Live hotel prices ───────────────────────────────────────────────────────
function searchForm(q, opts) {
  const last = store.get('lastHotelSearch', {});
  const v = k => q[k] ?? last[k] ?? '';
  const checkIn = v('checkIn') && v('checkIn') >= isoToday() ? v('checkIn') : addDaysIso(isoToday(), 14);
  const checkOut = v('checkOut') && v('checkOut') > checkIn ? v('checkOut') : addDaysIso(checkIn, 3);
  const form = h('form.form', { novalidate: true },
    h('label.field', 'Where are you going?', h('input', { name: 'destination', required: true, maxlength: 120, value: v('destination'), placeholder: 'City, area or landmark, e.g. Lekki, Lagos' })),
    h('div.cols',
      h('label.field', 'Check-in', h('input', { name: 'checkIn', type: 'date', min: isoToday(), value: checkIn, required: true })),
      h('label.field', 'Check-out', h('input', { name: 'checkOut', type: 'date', min: isoToday(), value: checkOut, required: true }))),
    h('div.cols.three',
      h('label.field', 'Rooms', h('input', { name: 'rooms', type: 'number', min: 1, max: 9, value: v('rooms') || 1 })),
      h('label.field', 'Adults', h('input', { name: 'adults', type: 'number', min: 1, max: 30, value: v('adults') || 2 })),
      h('label.field', 'Children', h('input', { name: 'children', type: 'number', min: 0, max: 20, value: v('children') || 0 }))),
    h('div.cols',
      h('label.field', 'Hotel standard', h('select', { name: 'minStars' },
        [['', 'Any'], ['3', '3 stars or more'], ['4', '4 stars or more'], ['5', '5 stars']].map(([val, l]) => h('option', { value: val, selected: String(v('minStars')) === val }, l)))),
      h('label.field', 'Show prices in', h('select', { name: 'currency' }, opts.currencies.map(c => h('option', { value: c, selected: c === (v('currency') || opts.currency) }, c))))),
    h('button.btn.block', { type: 'submit' }, icon('search', 'sm'), 'Search hotels'));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const d = formData(form);
    const query = Object.fromEntries(Object.entries(d).filter(([, val]) => val !== ''));
    if (q.placeId && query.destination === q.destination) query.placeId = q.placeId;
    store.set('lastHotelSearch', query);
    go('stays/hotels', query);
  });
  return form;
}

const starsLabel = n => (n ? `${n} star${n === 1 ? '' : 's'}` : null);
function hotelCard(x, q, nights) {
  return h('div.card.hotel',
    x.photo ? h('img.hotel-photo', { src: x.photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: e => e.target.remove() }) : null,
    h('div.hotel-body',
      h('div.row.between', { style: 'align-items:flex-start;gap:8px' },
        h('div', h('h3', { style: 'margin:0' }, x.name), h('p.small.muted', { style: 'margin:4px 0 0' }, [starsLabel(x.stars), x.rating ? `rated ${x.rating}/10` : null, x.address].filter(Boolean).join(' · '))),
        x.refundable ? h('span.badge.ok', 'Free cancellation') : h('span.badge', 'Non-refundable')),
      h('p.small', { style: 'margin:8px 0' }, [x.room, x.board].filter(Boolean).join(' · ')),
      h('div.row.between', { style: 'align-items:flex-end' },
        h('div', h('div.price', money(x.price.amount, x.price.currency)),
          h('div.small.muted', `total for ${nights} night${nights === 1 ? '' : 's'}${x.perNight ? ` · ${money(x.perNight, x.price.currency)} a night` : ''}${x.taxesIncluded === false ? ' · plus taxes' : ''}`)),
        h('button.btn', { onclick: () => bookSheet(x, q, nights) }, 'Book this'))));
}

// Book and pay by card: the price shown already includes everything. The
// traveller enters the guest's details, pays in LiteAPI's card form, and the
// room is booked at once.
function bookSheet(x, q, nights) {
  if (!session.signedIn) { toast('Sign in to book'); go('profile'); return; }
  const user = session.user || {};
  const [first, ...rest] = String(user.fullName || '').split(/\s+/);
  sheet('Book ' + x.name, close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', { novalidate: true }, err,
      h('dl.kv',
        h('dt', 'Dates'), h('dd', `${dateLabel(q.checkIn)} to ${dateLabel(q.checkOut)} (${nights} night${nights === 1 ? '' : 's'})`),
        h('dt', 'Guests'), h('dd', `${q.rooms} room${q.rooms === 1 ? '' : 's'}, ${q.adults} adult${q.adults === 1 ? '' : 's'}${q.children ? `, ${q.children} child${q.children === 1 ? '' : 'ren'}` : ''}`),
        h('dt', 'Room'), h('dd', [x.room, x.board].filter(Boolean).join(', ') || 'Standard'),
        h('dt', 'Total'), h('dd', h('b', money(x.price.amount, x.price.currency)), x.taxesIncluded === false ? ' plus local taxes paid at the hotel' : '')),
      h('p.small.muted', { style: 'margin:0' }, 'Main guest, as on their ID. The confirmation goes to this email.'),
      h('div.cols',
        h('label.field', 'First name', h('input', { name: 'firstName', required: true, maxlength: 60, value: first || '', autocomplete: 'given-name' })),
        h('label.field', 'Last name', h('input', { name: 'lastName', required: true, maxlength: 60, value: rest.join(' '), autocomplete: 'family-name' }))),
      h('div.cols',
        h('label.field', 'Email', h('input', { name: 'email', type: 'email', required: true, maxlength: 200, value: store.get('bookingEmail') || '', autocomplete: 'email' })),
        h('label.field', 'Phone', h('input', { name: 'phone', type: 'tel', maxlength: 20, value: user.phoneNumber || '', autocomplete: 'tel' }))),
      x.refundable ? h('p.small', { style: 'margin:0' }, icon('check', 'sm'), ' Free cancellation', x.freeCancelUntil ? ` until ${dateLabel(String(x.freeCancelUntil).slice(0, 10))}` : '') : h('p.small', { style: 'margin:0' }, 'This rate cannot be refunded.'),
      h('button.btn.block', { type: 'submit' }, `Continue to payment`));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      err.classList.add('hidden');
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Checking the price';
      try {
        store.set('bookingEmail', d.email);
        const r = await post('/stays/checkout', {
          hotelId: x.id, name: x.name.slice(0, 160), destination: q.destination, checkIn: q.checkIn, checkOut: q.checkOut,
          rooms: q.rooms, adults: q.adults, children: q.children, currency: x.price.currency,
          guest: { firstName: d.firstName, lastName: d.lastName, email: d.email, phone: d.phone || null },
        });
        try { sessionStorage.setItem('checkout:' + r.checkout.id, JSON.stringify({ ...r.checkout, hotel: x.name, photo: x.photo || null })); } catch { /* private mode */ }
        close(); go('stays/pay/' + r.checkout.id);
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Continue to payment'; }
    });
    return form;
  });
}

// LiteAPI's card form (it handles 3-D Secure). After paying, the browser
// comes back to this app with ?checkout=<id> and the booking is confirmed.
const PAY_SCRIPT = 'https://payment-wrapper.liteapi.travel/dist/liteAPIPayment.js?v=a1';
function loadPayScript() {
  if (window.LiteAPIPayment) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = PAY_SCRIPT; sc.onload = resolve; sc.onerror = () => reject(new Error('The card form could not load. Check your connection.'));
    document.head.append(sc);
  });
}

async function payPage(view, id) {
  let c = null;
  try { c = JSON.parse(sessionStorage.getItem('checkout:' + id) || 'null'); } catch { c = null; }
  view.append(h('a.btn.ghost.sm', { href: '#/stays/hotels', style: 'padding-left:0;margin-bottom:6px' }, 'Back to hotels'), h('h1', 'Pay and book'));
  if (!c) { view.append(errorBox('This payment has expired. Search again and pick the hotel.')); return; }
  const target = h('div#lite-pay', skeleton(2));
  view.append(
    h('div.card', h('div.row.between', h('div', h('b', c.hotel), h('div.small.muted', [c.room, c.board].filter(Boolean).join(', '))), h('div.price', money(c.amountCents / 100, c.currency))),
      h('p.small.muted', { style: 'margin:8px 0 0' }, `${c.refundable ? 'Free cancellation. ' : 'Non-refundable. '}Paid securely by card to our booking partner LiteAPI (Nuitée), who appears on your statement.`)),
    c.test ? h('div.notice', { style: 'margin-top:16px' }, h('b', 'Test mode. '), 'Use card 4242 4242 4242 4242, any future date and any 3 digits. No money is taken.') : null,
    h('div.card', { style: 'margin-top:16px' }, target));
  try {
    await loadPayScript();
    target.replaceChildren();
    const back = `${location.origin}${location.pathname}?checkout=${encodeURIComponent(id)}`;
    const pay = new window.LiteAPIPayment({
      publicKey: c.publicKey, secretKey: c.secretKey, returnUrl: back, targetElement: '#lite-pay',
      appearance: { theme: 'flat' }, options: { business: { name: c.business || 'Boardright' } },
    });
    pay.handlePayment();
  } catch (e) { target.replaceChildren(errorBox(e)); }
}

async function paidPage(view, id) {
  view.append(h('h1', 'Your booking'));
  const box = h('div.card', h('p', 'Confirming your room with the hotel...'));
  view.append(box);
  const tryNow = async () => {
    box.replaceChildren(h('p', 'Confirming your room with the hotel...'));
    try {
      const r = await post(`/stays/checkout/${id}/complete`, {});
      try { sessionStorage.removeItem('checkout:' + id); } catch { /* fine */ }
      const b = r.request;
      box.replaceChildren(
        h('div.row', { style: 'gap:10px' }, h('span.badge.ok', 'Booked'), h('b', b.offer ? b.offer.name : 'Hotel')),
        h('dl.kv', { style: 'margin-top:12px' },
          h('dt', 'Dates'), h('dd', `${dateLabel(b.hotel.checkIn)} to ${dateLabel(b.hotel.checkOut)}`),
          h('dt', 'Reference'), h('dd', h('b', b.reference || '')),
          b.offer ? [h('dt', 'Paid'), h('dd', money(b.offer.amountCents / 100, b.offer.currency))] : null),
        h('p.small.muted', 'Show the reference at check-in. A confirmation also goes to the email you gave.'),
        h('a.btn.secondary', { href: '#/stays/hotels/requests' }, 'My bookings'));
    } catch (e) {
      box.replaceChildren(errorBox(e), h('div.row', { style: 'margin-top:12px' }, h('button.btn', { onclick: tryNow }, 'Check again'), h('a.btn.ghost', { href: '#/stays/hotels' }, 'Back to hotels')));
    }
  };
  tryNow();
}


async function hotelSearchPage(view, route, opts, ctx) {
  const q = route.query || {};
  const results = h('div');
  const askLink = h('p.small', { style: 'margin:12px 0 0' }, 'Looking for something specific? ', h('a', { href: '#/stays/hotels?ask=1' }, 'Ask an agent instead'), '.');
  view.append(h('div.split', h('div.sticky', h('div.card', h('h2', { style: 'margin-top:0' }, 'Find a hotel'), searchForm(q, opts), askLink)), results));
  if (!q.destination) { results.append(howItWorks('hotel')); return; }
  results.append(...skeleton(3));
  try {
    const r = await get('/stays/hotels/search?' + new URLSearchParams(q), { auth: false });
    const nights = Math.round((Date.parse(r.query.checkOut) - Date.parse(r.query.checkIn)) / 86400000);
    results.replaceChildren(
      r.sandbox ? h('div.notice', h('b', 'Test prices. '), 'The hotel price service is in test mode, so these prices are examples.') : null,
      h('p.small.muted', `${r.hotels.length} hotel${r.hotels.length === 1 ? '' : 's'} in ${r.place ? [r.place.name, r.place.address].filter(Boolean).join(', ') : r.query.destination}, cheapest first.`),
      r.alternatives && r.alternatives.length ? h('p.small', 'Not the right place? ', r.alternatives.map((a, i) => [i ? ' · ' : '',
        h('a', { href: '#/stays/hotels?' + new URLSearchParams({ ...q, placeId: a.placeId }) }, [a.name, a.address].filter(Boolean).join(', '))])) : null,
      r.hotels.length ? h('div.grid', r.hotels.map(x => hotelCard(x, r.query, nights)))
        : h('div.card', empty('bed', 'No hotels with rooms for these dates. Try other dates, or ask an agent.', h('a.btn', { href: '#/stays/hotels?ask=1' }, 'Ask an agent'))));
  } catch (e) {
    results.replaceChildren(errorBox(e), h('a.btn.secondary', { href: '#/stays/hotels?ask=1', style: 'margin-top:12px' }, 'Ask an agent instead'));
  }
}

async function carForm(view) {
  const opts = await options();
  const last = store.get('lastCarRequest', {});
  const pickup = addDaysIso(isoToday(), 14);
  const err = h('div.notice.danger.hidden');
  const who = await whoPicker('car');
  const form = h('form.form', { novalidate: true }, err, who.el,
    h('div.cols',
      h('label.field', 'Pick up at', h('input', { name: 'pickupLocation', required: true, maxlength: 120, value: last.pickupLocation || '', placeholder: 'e.g. Cape Town Airport' })),
      h('label.field', 'Drop off at (if different)', h('input', { name: 'dropoffLocation', maxlength: 120, placeholder: 'Same place' }))),
    h('div.cols',
      h('label.field', 'Pick-up date', h('input', { name: 'pickupDate', type: 'date', min: isoToday(), value: pickup, required: true })),
      h('label.field', 'Time', h('input', { name: 'pickupTime', type: 'time', value: '10:00', required: true }))),
    h('div.cols',
      h('label.field', 'Return date', h('input', { name: 'returnDate', type: 'date', min: isoToday(), value: addDaysIso(pickup, 3), required: true })),
      h('label.field', 'Time', h('input', { name: 'returnTime', type: 'time', value: '10:00', required: true }))),
    h('div.cols.three',
      h('label.field', 'Car', h('select', { name: 'carType' }, Object.entries(opts.carTypes).map(([v, l]) => h('option', { value: v }, l)))),
      h('label.field', 'Gearbox', h('select', { name: 'transmission' }, Object.entries(opts.transmissions).map(([v, l]) => h('option', { value: v }, l)))),
      h('label.field', 'Driver\'s age', h('input', { name: 'driverAge', type: 'number', min: 18, max: 99, value: last.driverAge || 30 }))),
    h('p.small.muted', { style: 'margin-top:-6px' }, 'Drivers under 25 or over 70 often pay extra. The main driver needs a full licence and a credit card in their own name at pick-up.'),
    checkGroup('Extras (optional)', 'extra', opts.carExtras),
    budgetFields(opts, 'day'),
    h('label.field', 'Anything else (optional)', h('textarea', { name: 'notes', rows: 2, maxlength: 1000, placeholder: 'e.g. flight number, cross-border trip, large luggage' })),
    consentBox(),
    h('button.btn.block', { type: 'submit' }, icon('car', 'sm'), 'Ask for car hire options'));
  submitHandler(form, err, 'car', d => {
    store.set('lastCarRequest', { pickupLocation: d.pickupLocation, driverAge: d.driverAge });
    return {
      pickupLocation: d.pickupLocation, dropoffLocation: d.dropoffLocation || null,
      pickupDate: d.pickupDate, pickupTime: d.pickupTime, returnDate: d.returnDate, returnTime: d.returnTime,
      carType: d.carType, transmission: d.transmission, driverAge: Number(d.driverAge), extras: picked(d, 'extra'),
    };
  }, who);
  view.append(h('div.split', h('div.sticky', howItWorks('car')), h('div.card', h('h2', { style: 'margin-top:0' }, 'Hire a car'), form)));
}

const BADGE = { new: '', in_progress: '.brand', quoted: '.warn', booked: '.ok', completed: '.ok', cancelled: '', closed: '' };

function requestCard(r, ctx) {
  const q = r.quote;
  return h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, r.kindLabel), h('span.badge' + (BADGE[r.status] || ''), r.statusLabel)),
    r.clientName ? h('p.small', { style: 'margin:6px 0 0' }, 'For ', h('b', r.clientName)) : null,
    r.offer ? h('p', { style: 'margin:8px 0 0' }, h('b', r.offer.name), h('span.small.muted', ` · ${money(r.offer.amountCents / 100, r.offer.currency)} shown`)) : null,
    h('p', { style: 'margin:8px 0' }, r.summary),
    r.reference ? h('div.notice.ok', h('b', 'Confirmation number: '), r.reference) : null,
    q && q.status === 'sent' ? h('div.notice.info', h('b', `Quote ${q.number}: ${money(q.totalCents / 100, q.currency)}`),
      q.validUntil ? h('div.small', `Valid until ${q.validUntil}`) : null) : null,
    q && q.status === 'accepted' ? h('p.small', `Quote ${q.number} accepted.`) : null,
    r.history.length > 1 ? h('ul.timeline', r.history.slice(1).reverse().slice(0, 4).map(x =>
      h('li', h('div', h('b.small', relTime(x.at)), x.note ? h('div.small', x.note) : h('div.small.muted', x.label))))) : null,
    h('div.row', { style: 'margin-top:10px' },
      q && ['sent', 'accepted'].includes(q.status) ? h('a.btn.sm', { href: '#/trips/quotes' }, q.status === 'sent' ? 'View and accept quote' : 'View booking') : null,
      r.canCancel ? h('button.btn.sm.ghost', { onclick: async () => {
        if (!await confirmSheet('Cancel request', q && q.status === 'sent' ? 'The agent stops working on this and the quote is withdrawn.' : 'The agent stops working on this.', 'Cancel request', { danger: true })) return;
        try { await post(`/stays/requests/${r._id}/cancel`); toast('Cancelled'); ctx.render(); } catch (e) { toast(e.message); }
      } }, 'Cancel') : null));
}

async function requestsPage(view, kind, ctx) {
  const box = h('div', skeleton(2));
  view.append(box);
  try {
    const { requests } = await get('/stays/requests?kind=' + kind);
    const label = kind === 'hotel' ? 'hotel' : 'car hire';
    box.replaceChildren(requests.length ? h('div.grid.two', requests.map(r => requestCard(r, ctx)))
      : h('div.card', empty(kind === 'hotel' ? 'bed' : 'car', `No ${label} requests yet.`, h('a.btn', { href: `#/stays/${kind === 'hotel' ? 'hotels' : 'cars'}` }, 'Make a request'))));
  } catch (e) { box.replaceChildren(errorBox(e)); }
}

export async function render(view, route, ctx) {
  if (route.rest[0] === 'pay' && route.rest[1]) return payPage(view, route.rest[1]);
  if (route.rest[0] === 'paid' && route.rest[1]) return paidPage(view, route.rest[1]);
  const which = route.rest[0] === 'cars' ? 'cars' : 'hotels';
  const kind = which === 'cars' ? 'car' : 'hotel';
  const page = route.rest[1] === 'requests' ? 'requests' : 'new';
  view.append(
    h('div.page-head', h('div', h('h1', kind === 'hotel' ? 'Hotels' : 'Car hire'),
      h('p.muted', kind === 'hotel' ? 'Tell us what you need and we find you a good stay.' : 'Tell us what you need and we find you a car.'))),
    travelSwitch(which, ctx), tabs(which, page));
  if (!session.signedIn && kind === 'hotel' && page === 'new' && !route.query.ask) {
    const opts = await options().catch(() => ({}));
    if (opts.liveHotelPrices) return hotelSearchPage(view, route, opts, ctx);
  }
  if (!session.signedIn) {
    if (page === 'new') view.append(howItWorks(kind));
    view.append(signInPrompt(kind === 'hotel' ? 'Sign in to ask for hotel options.' : 'Sign in to ask for car hire options.'));
    return;
  }
  if (page === 'requests') return requestsPage(view, kind, ctx);
  if (kind === 'car') return carForm(view);
  const opts = await options();
  if (opts.liveHotelPrices && !route.query.ask) return hotelSearchPage(view, route, opts, ctx);
  return hotelForm(view);
}
