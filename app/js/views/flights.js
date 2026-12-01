// Flights: search (best / cheapest / fastest), cheapest-day calendar, and
// price watches (the robot that alerts when fares drop).
import { get, post, patch, del, session } from '../core/api.js';
import { store } from '../core/store.js';
import { h, icon, sheet, toast, empty, skeleton, errorBox, money, duration, timeOf, dateLabel, isoToday, addDaysIso, sparkline, formData, confirmSheet, relTime } from '../core/ui.js';
import { go } from '../core/router.js';
import { signInPrompt, openAuth } from './profile.js';
import { travelSwitch } from './stays.js';

export const title = 'Flights';

const CABINS = [['economy', 'Economy'], ['premium_economy', 'Premium economy'], ['business', 'Business'], ['first', 'First']];
const TABS = [['search', 'Search'], ['calendar', 'Cheapest days'], ['watches', 'Price watches']];

function tabs(active) {
  return h('div.tabs', TABS.map(([id, label]) => h('a', { href: '#/flights/' + id, 'aria-current': id === active ? 'page' : null }, label)));
}

function demoNotice(demo) {
  return demo ? h('div.notice', h('b', 'Sample prices. '), 'No fare source is connected yet, so these fares are examples for testing, not real prices.') : null;
}

// ── Search ──────────────────────────────────────────────────────────────────
function searchForm(q, onSubmit) {
  const last = store.get('lastFlightSearch', {});
  const v = k => q[k] ?? last[k] ?? '';
  const depart = v('depart') || addDaysIso(isoToday(), 21);
  const form = h('form.form', { novalidate: true },
    h('div.cols',
      h('label.field', 'From', h('input', { name: 'origin', value: v('origin') || 'JNB', maxlength: 3, autocapitalize: 'characters', placeholder: 'JNB', required: true })),
      h('label.field', 'To', h('input', { name: 'destination', value: v('destination'), maxlength: 3, autocapitalize: 'characters', placeholder: 'LOS', required: true }))),
    h('button.btn.ghost.sm', { type: 'button', style: 'justify-self:start', onclick: () => {
      const [o, d] = [form.origin, form.destination]; [o.value, d.value] = [d.value, o.value];
    } }, icon('swap', 'sm'), 'Swap'),
    h('div.cols',
      h('label.field', 'Depart', h('input', { name: 'depart', type: 'date', min: isoToday(), value: depart, required: true })),
      h('label.field', 'Return (optional)', h('input', { name: 'return', type: 'date', min: isoToday(), value: v('return') }))),
    h('div.cols',
      h('label.field', 'Flexible dates', h('select', { name: 'flex' }, [0, 1, 2, 3].map(n => h('option', { value: n, selected: String(v('flex') || 0) === String(n) }, n ? `Plus or minus ${n} day${n > 1 ? 's' : ''}` : 'Exact dates')))),
      h('label.field', 'Stops', h('select', { name: 'maxStops' }, [['', 'Any'], ['0', 'Non-stop only'], ['1', 'Up to 1 stop']].map(([val, l]) => h('option', { value: val, selected: String(v('maxStops')) === val }, l))))),
    h('div.cols.three',
      h('label.field', 'Adults', h('input', { name: 'adults', type: 'number', min: 1, max: 9, value: v('adults') || 1 })),
      h('label.field', 'Children', h('input', { name: 'children', type: 'number', min: 0, max: 8, value: v('children') || 0 })),
      h('label.field', 'Cabin', h('select', { name: 'cabin' }, CABINS.map(([val, l]) => h('option', { value: val, selected: v('cabin') === val }, l))))),
    h('button.btn.block', { type: 'submit' }, icon('search', 'sm'), 'Search flights'));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const d = formData(form);
    d.origin = d.origin.toUpperCase(); d.destination = d.destination.toUpperCase();
    store.set('lastFlightSearch', d);
    onSubmit(d);
  });
  return form;
}

function legView(leg) {
  if (!leg) return null;
  const stops = leg.stops === 0 ? 'Non-stop' : `${leg.stops} stop${leg.stops > 1 ? 's' : ''}`;
  return h('div',
    h('div.leg',
      h('div', h('div.time', timeOf(leg.departAt) || '--:--'), h('div.small.muted', leg.from)),
      h('div.line', h('span', [duration(leg.durationMinutes), stops].filter(Boolean).join(' · '))),
      h('div', { style: 'text-align:right' }, h('div.time', timeOf(leg.arriveAt) || ''), h('div.small.muted', leg.to))),
    h('div.small.muted', `${dateLabel(leg.departAt.slice(0, 10))} · ${[...leg.carriers].join(', ')}${leg.flightNumbers.length ? ' ' + leg.flightNumbers.join(', ') : ''}`));
}

const TAG_LABEL = { cheapest: 'Cheapest', fastest: 'Fastest', best: 'Best value' };

function offerCard(o, q) {
  const action = o.deepLink
    ? h('a.btn', { href: o.deepLink, target: '_blank', rel: 'noopener' }, 'View deal', icon('external', 'sm'))
    : o.bookable ? h('span.badge.brand', 'Bookable through our agents') : null;
  return h('div.card',
    h('div.row', { style: 'margin-bottom:8px' }, o.tags.map(t => h('span.badge' + (t === 'cheapest' ? '.ok' : '.brand'), TAG_LABEL[t] || t))),
    h('div.offer',
      h('div.form', legView(o.outbound), legView(o.inbound)),
      h('div.buy',
        h('div.price', money(o.price.amount, o.price.currency)),
        o.originalPrice ? h('div.small.muted', `${o.originalPrice.currency} ${o.originalPrice.amount}`) : null,
        h('div.small.muted', `${q.adults + q.children > 1 ? 'Total for ' + (q.adults + q.children) + ' travellers' : 'Per traveller'}`),
        h('div.row', { style: 'margin-top:8px' }, action,
          h('button.btn.secondary.sm', { onclick: () => watchFromSearch(q, o) }, icon('bell', 'sm'), 'Watch price')))),
    o.note ? h('p.small.muted', { style: 'margin:10px 0 0' }, o.note) : null);
}

async function runSearch(results, q) {
  results.replaceChildren(...skeleton(3));
  const params = new URLSearchParams(Object.entries({ ...q, sort: q.sort || 'best' }).filter(([, v]) => v !== '' && v !== undefined));
  let r;
  try { r = await get('/flights/search?' + params, { auth: false }); } catch (e) { results.replaceChildren(errorBox(e)); return; }
  const sortTabs = h('div.tabs', [['best', 'Best value'], ['cheapest', 'Cheapest'], ['fastest', 'Fastest']].map(([id, l]) =>
    h('a', { href: '#', 'aria-current': (q.sort || 'best') === id ? 'page' : null, onclick: e => { e.preventDefault(); runSearch(results, { ...q, sort: id }); } }, l)));
  results.replaceChildren(
    demoNotice(r.demo),
    ...r.warnings.map(w => h('div.notice', w)),
    h('div.row.between', { style: 'margin-bottom:8px' }, h('h2', { style: 'margin:0' }, `${r.query.origin} to ${r.query.destination}`), h('span.small.muted', `${r.count} option${r.count === 1 ? '' : 's'}`)),
    sortTabs,
    r.offers.length ? h('div', r.offers.slice(0, 25).map(o => offerCard(o, r.query))) : empty('plane', 'No flights found. Try flexible dates or another airport.'));
}

function searchPage(view, route) {
  const results = h('div');
  const form = searchForm(route.query, d => { go('flights/search', d); });
  view.append(tabs('search'), h('div.split', h('div.card.sticky', h('h2', 'Find the cheapest flight'), form), results));
  if (route.query.origin && route.query.destination && route.query.depart) runSearch(results, { ...route.query, adults: Number(route.query.adults || 1), children: Number(route.query.children || 0) });
  else results.append(h('div.card', empty('plane', 'Search to compare fares by price, travel time and stops.'),
    h('p.small.muted', { style: 'text-align:center' }, 'Use three-letter airport or city codes, for example JNB (Johannesburg), CPT (Cape Town), LOS (Lagos), LHR (London Heathrow), MAD (Madrid).')));
}

// ── Watching a price ────────────────────────────────────────────────────────
function watchFromSearch(q, o) {
  if (!session.signedIn) { openAuth('signin'); return; }
  sheet('Watch this price', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err,
      h('p', `${q.origin} to ${q.destination}, ${dateLabel(q.depart)}${q.return ? ' to ' + dateLabel(q.return) : ''}. Today from ${money(o.price.amount, o.price.currency)}.`),
      h('label.field', 'Alert me when the price is at or below (optional)', h('input', { name: 'targetPrice', type: 'number', min: 1, inputmode: 'numeric', placeholder: String(Math.round(o.price.amount * 0.9)) })),
      h('p.small.muted', 'You will also get an alert when the price drops at least 5% below the lowest price seen. Checked every 6 hours.'),
      h('button.btn.block', { type: 'submit' }, 'Start watching'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const t = formData(form).targetPrice;
      const body = { origin: q.origin, destination: q.destination, depart: q.depart, return: q.return || undefined, flex: Number(q.flex || 0),
        adults: q.adults, children: q.children, cabin: q.cabin, maxStops: q.maxStops === null || q.maxStops === undefined ? undefined : q.maxStops,
        currency: q.currency, targetPrice: t ? Number(t) : undefined };
      try { await post('/flights/watches', body); close(); toast('Price watch saved'); go('flights/watches'); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

async function watchesPage(view) {
  view.append(tabs('watches'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in to watch prices. We check every 6 hours and alert you when fares drop.')); return; }
  const box = h('div', skeleton(2));
  view.append(box);
  let watches;
  try { watches = (await get('/flights/watches')).watches; } catch (e) { box.replaceChildren(errorBox(e)); return; }
  if (!watches.length) { box.replaceChildren(h('div.card', empty('bell', 'No price watches yet. Search for a flight and tap Watch price.', h('a.btn', { href: '#/flights/search' }, 'Search flights')))); return; }
  box.replaceChildren(h('div.grid.two', watches.map(w => watchCard(w))));
}

function watchCard(w) {
  const status = { active: ['ok', 'Watching'], paused: ['', 'Paused'], expired: ['warn', 'Expired'] }[w.status];
  const card = h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, `${w.origin} to ${w.destination}`), h('span.badge' + (status[0] ? '.' + status[0] : ''), status[1])),
    h('p.small.muted', `${dateLabel(w.depart)}${w.return ? ' to ' + dateLabel(w.return) : ''}${w.flex ? ` · plus or minus ${w.flex} days` : ''} · ${w.adults} adult${w.adults > 1 ? 's' : ''}`),
    h('dl.kv',
      h('dt', 'Latest'), h('dd', w.lastPrice ? money(w.lastPrice, w.currency) : 'Checking'),
      h('dt', 'Lowest'), h('dd', w.lowestPrice ? money(w.lowestPrice, w.currency) : '-'),
      h('dt', 'Target'), h('dd', w.targetPrice ? money(w.targetPrice, w.currency) : 'Any 5% drop'),
      h('dt', 'Checked'), h('dd', w.lastCheckedAt ? relTime(w.lastCheckedAt) : 'Not yet')),
    h('div.row', { style: 'margin-top:12px' },
      h('button.btn.sm.secondary', { onclick: () => history(w) }, 'Price history'),
      w.status !== 'expired' ? h('button.btn.sm.secondary', { onclick: () => update(w, { status: w.status === 'active' ? 'paused' : 'active' }) },
        icon(w.status === 'active' ? 'pause' : 'play', 'sm'), w.status === 'active' ? 'Pause' : 'Resume') : null,
      h('button.btn.sm.secondary', { onclick: () => target(w) }, 'Target'),
      h('button.btn.sm.ghost', { 'aria-label': 'Delete watch', onclick: async () => { if (await confirmSheet('Delete price watch', `Stop watching ${w.origin} to ${w.destination}?`, 'Delete', { danger: true })) { await del(`/flights/watches/${w._id}`); toast('Deleted'); refresh(); } } }, icon('trash', 'sm'))));
  return card;
}
let refresh = () => {};

async function update(w, body) {
  try { await patch(`/flights/watches/${w._id}`, body); toast('Updated'); refresh(); } catch (e) { toast(e.message); }
}

function target(w) {
  sheet('Target price', close => {
    const input = h('input', { type: 'number', min: 1, value: w.targetPrice || '', placeholder: 'No target', inputmode: 'numeric' });
    return h('div.form', h('label.field', `Alert me at or below (${w.currency})`, input),
      h('div.row.end', h('button.btn.secondary', { onclick: () => { close(); update(w, { targetPrice: null }); } }, 'Remove target'),
        h('button.btn', { onclick: () => { close(); update(w, { targetPrice: input.value ? Number(input.value) : null }); } }, 'Save')));
  });
}

async function history(w) {
  const full = (await get(`/flights/watches/${w._id}`)).watch;
  const prices = (full.history || []).map(p => p.price);
  sheet(`${w.origin} to ${w.destination}`, h('div',
    prices.length > 1 ? sparkline(prices) : h('p.muted', 'Not enough checks yet for a chart.'),
    h('ul.list', (full.history || []).slice(-10).reverse().map(p => h('li.row.between', h('span.small', new Date(p.at).toLocaleString()), h('b', money(p.price, w.currency)))))));
}

// ── Cheapest days calendar ──────────────────────────────────────────────────
function monthOptions() {
  const out = [];
  const d = new Date();
  for (let i = 0; i < 12; i++) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
    out.push([m.toISOString().slice(0, 7), m.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })]);
  }
  return out;
}

async function calendarPage(view, route) {
  const q = { origin: route.query.origin || store.get('lastFlightSearch', {}).origin || 'JNB', destination: route.query.destination || store.get('lastFlightSearch', {}).destination || 'CPT', month: route.query.month || monthOptions()[0][0] };
  const form = h('form.form', h('div.cols.three',
    h('label.field', 'From', h('input', { name: 'origin', value: q.origin, maxlength: 3 })),
    h('label.field', 'To', h('input', { name: 'destination', value: q.destination, maxlength: 3 })),
    h('label.field', 'Month', h('select', { name: 'month' }, monthOptions().map(([v, l]) => h('option', { value: v, selected: v === q.month }, l))))),
  h('button.btn', { type: 'submit', style: 'justify-self:start' }, 'Show cheapest days'));
  form.addEventListener('submit', e => { e.preventDefault(); const d = formData(form); go('flights/calendar', { origin: d.origin.toUpperCase(), destination: d.destination.toUpperCase(), month: d.month }); });
  const box = h('div', skeleton(1));
  view.append(tabs('calendar'), h('div.card', form), h('div', { style: 'margin-top:16px' }, box));
  let r;
  try { r = await get(`/flights/calendar?origin=${q.origin}&destination=${q.destination}&month=${q.month}`, { auth: false }); } catch (e) { box.replaceChildren(errorBox(e)); return; }
  const byDay = new Map(r.days.map(d => [d.date, d]));
  const low = r.cheapest ? r.cheapest.price : null;
  const [y, m] = q.month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7; // Monday first
  const cells = [...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('div.dow', d)), ...Array.from({ length: offset }, () => h('div'))];
  for (let i = 1; i <= days; i++) {
    const date = `${q.month}-${String(i).padStart(2, '0')}`;
    const d = byDay.get(date);
    const past = date < isoToday();
    cells.push(h('button.day' + (!d || past ? '.none' : d.price === low ? '.low' : ''), {
      disabled: !d || past, 'aria-label': d ? `${date}: ${money(d.price, d.currency)}` : `${date}: no fare`,
      onclick: () => go('flights/search', { origin: q.origin, destination: q.destination, depart: date }),
    }, h('b', String(i)), h('span', d && !past ? money(d.price, d.currency) : '-')));
  }
  box.replaceChildren(demoNotice(r.demo) || '', h('div.card',
    h('div.row.between', { style: 'margin-bottom:12px' }, h('h2', { style: 'margin:0' }, `${q.origin} to ${q.destination}`), r.cheapest ? h('span.badge.ok', `Cheapest ${dateLabel(r.cheapest.date)}: ${money(r.cheapest.price, r.cheapest.currency)}`) : null),
    h('div.cal', cells), h('p.small.muted', { style: 'margin:12px 0 0' }, 'One-way fares per adult. Tap a day to see flights.')));
}

export async function render(view, route, ctx) {
  refresh = () => ctx.render();
  view.append(h('div.page-head', h('div', h('h1', 'Flights'), h('p.muted', 'Compare fares and let us watch prices for you.'))), travelSwitch('flights', ctx));
  const page = route.rest[0] || 'search';
  if (page === 'calendar') return calendarPage(view, route);
  if (page === 'watches') return watchesPage(view);
  return searchPage(view, route);
}
