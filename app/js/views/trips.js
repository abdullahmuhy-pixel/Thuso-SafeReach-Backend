// Trips: a simple itinerary per journey, with the destination's emergency
// numbers and shortcuts to flights, appointments and check-ins.
// Stored on this device until the agency module adds shared trips.
import { store } from '../core/store.js';
import { get, post, session } from '../core/api.js';
import { h, icon, sheet, toast, empty, dateLabel, isoToday, formData, confirmSheet, skeleton, errorBox } from '../core/ui.js';
import { go } from '../core/router.js';
import { countryNumbers } from './safety.js';

export const title = 'Trips';

export const trips = () => store.get('trips', []).sort((a, b) => a.start.localeCompare(b.start));
export function nextTrip() {
  const today = isoToday();
  return trips().find(t => (t.end || t.start) >= today) || null;
}

async function lookup(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
  return (await r.json()).map(p => ({ name: p.display_name.split(',').slice(0, 2).join(','), country: (p.address?.country_code || '').toUpperCase() }));
}

function tripForm(onSave) {
  sheet('New trip', close => {
    let picked = null;
    const results = h('div.chips');
    const err = h('div.notice.danger.hidden');
    const dest = h('input', { name: 'destination', placeholder: 'City or country', required: true });
    const find = h('button.btn.secondary', { type: 'button', onclick: async () => {
      if (!dest.value.trim()) return;
      results.replaceChildren(h('span.small.muted', 'Searching...'));
      try {
        const found = await lookup(dest.value.trim());
        results.replaceChildren(...found.map(f => h('button.chip', { type: 'button', 'aria-pressed': 'false', onclick: e => {
          picked = f; dest.value = f.name; results.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true');
        } }, f.name)));
        if (!found.length) results.replaceChildren(h('span.small.muted', 'No match. Try another spelling.'));
      } catch { results.replaceChildren(h('span.small.muted', 'Search is not available offline. You can still save the trip.')); }
    } }, icon('search', 'sm'), 'Find');
    const form = h('form.form', err,
      h('label.field', 'Trip name', h('input', { name: 'name', placeholder: 'e.g. Madrid residency trip', required: true })),
      h('div.field', h('label.field', { for: 'trip-dest' }, 'Destination'), h('div.row', Object.assign(dest, { id: 'trip-dest', style: 'flex:1;min-width:180px' }), find), results),
      h('div.cols', h('label.field', 'From', h('input', { name: 'start', type: 'date', required: true, min: isoToday() })), h('label.field', 'To', h('input', { name: 'end', type: 'date', min: isoToday() }))),
      h('label.field', 'Notes (optional)', h('textarea', { name: 'notes' })),
      h('button.btn.block', { type: 'submit' }, 'Save trip'));
    form.addEventListener('submit', e => {
      e.preventDefault();
      const d = formData(form);
      if (!d.name || !d.start) { err.textContent = 'Add a name and a start date.'; err.classList.remove('hidden'); return; }
      if (d.end && d.end < d.start) { err.textContent = 'The end date is before the start date.'; err.classList.remove('hidden'); return; }
      const t = { id: Date.now().toString(36), name: d.name, destination: picked ? picked.name : d.destination, country: picked ? picked.country : null, start: d.start, end: d.end || null, notes: d.notes };
      store.set('trips', [...store.get('trips', []), t]);
      close(); toast('Trip saved'); onSave();
    });
    return form;
  });
}

async function tripCard(t, ctx) {
  const c = t.country ? await countryNumbers(t.country) : null;
  const days = Math.round((Date.parse(t.start) - Date.parse(isoToday())) / 86400000);
  return h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, t.name), h('span.badge.brand', days > 0 ? `In ${days} day${days > 1 ? 's' : ''}` : days === 0 ? 'Today' : 'Under way')),
    h('p.small.muted', `${t.destination} · ${dateLabel(t.start)}${t.end ? ' to ' + dateLabel(t.end) : ''}`),
    t.notes ? h('p.small', t.notes) : null,
    c ? h('p.small', h('b', 'Emergency: '), `${c.general}${c.police && c.police !== c.general ? ` · police ${c.police}` : ''}${c.ambulance && c.ambulance !== c.general ? ` · ambulance ${c.ambulance}` : ''}`,
      c.verified ? '' : ' (not yet checked, confirm locally)') : null,
    h('div.row', { style: 'margin-top:10px' },
      h('a.btn.sm.secondary', { href: '#/flights/search' }, icon('plane', 'sm'), 'Flights'),
      t.country === 'ES' ? h('a.btn.sm.secondary', { href: '#/appointments/new' }, icon('calendar', 'sm'), 'Appointments') : null,
      h('a.btn.sm.secondary', { href: '#/safety/checkin' }, icon('clock', 'sm'), 'Check-in'),
      t.country ? h('a.btn.sm.secondary', { href: `#/safety/numbers?country=${t.country}` }, icon('phone', 'sm'), 'Numbers') : null,
      h('button.btn.sm.ghost', { 'aria-label': 'Delete trip', onclick: async () => {
        if (!await confirmSheet('Delete trip', `Delete ${t.name}?`, 'Delete', { danger: true })) return;
        store.set('trips', store.get('trips', []).filter(x => x.id !== t.id)); ctx.render();
      } }, icon('trash', 'sm'))));
}

// ── From your agent: trips, quotes and bookings ───────────────────────────────
const cents = (c, cur = 'ZAR') => `${cur === 'ZAR' ? 'R' : cur + ' '}${Math.floor(Math.abs(c) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const ITEM = { flight: 'Flight', appointment: 'Appointment', stay: 'Stay', transfer: 'Transfer', activity: 'Activity', document: 'Document', note: 'Note' };
const BSTATUS = { awaiting_payment: ['warn', 'Awaiting payment'], partially_paid: ['brand', 'Part paid'], paid: ['ok', 'Paid'], cancelled: ['', 'Cancelled'] };

function tabs(active, s) {
  const waiting = s ? s.quotes.filter(q => q.canAnswer).length : 0;
  const due = s ? s.bookings.filter(b => b.balanceCents > 0 && b.status !== 'cancelled').length : 0;
  return h('div.tabs', [['', 'My trips'], ['quotes', `Quotes${waiting ? ' (' + waiting + ')' : ''}`], ['bookings', `Bookings${due ? ' (' + due + ')' : ''}`]]
    .map(([id, l]) => h('a', { href: '#/trips' + (id ? '/' + id : ''), 'aria-current': id === active ? 'page' : null }, l)));
}

function agencyTripCard(t) {
  const items = [...(t.items || [])].sort((a, b) => `${a.date || '9'}${a.time || ''}`.localeCompare(`${b.date || '9'}${b.time || ''}`));
  return h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, t.title), h('span.badge.brand', 'From your agent')),
    h('p.small.muted', [t.destination, t.startDate ? dateLabel(t.startDate) + (t.endDate ? ' to ' + dateLabel(t.endDate) : '') : null].filter(Boolean).join(' · ')),
    items.length ? h('ul.list', items.map(i => h('li', h('span.badge', ITEM[i.kind] || i.kind), ' ', h('b', i.title),
      h('div.small.muted', [i.date ? dateLabel(i.date) : null, i.time, i.reference ? 'Ref ' + i.reference : null].filter(Boolean).join(' · ')), i.details ? h('div.small', i.details) : null))) : null,
    t.countryCode ? h('a.btn.sm.secondary', { href: `#/safety/numbers?country=${t.countryCode}`, style: 'margin-top:10px' }, icon('phone', 'sm'), 'Emergency numbers') : null);
}

async function quotesPage(view, s, ctx) {
  if (!s.quotes.length) { view.append(h('div.card', empty('file', 'No quotes yet. Your agent will send them here.'))); return; }
  view.append(h('div.grid.two', s.quotes.map(q => h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, q.number), h('span.badge' + (q.status === 'accepted' ? '.ok' : q.canAnswer ? '.brand' : ''), q.status === 'sent' ? (q.canAnswer ? 'Waiting for you' : 'Expired') : q.status[0].toUpperCase() + q.status.slice(1))),
    h('ul.list', q.lines.map(l => h('li.row.between', h('span', `${l.description}${l.quantity > 1 ? ' x ' + l.quantity : ''}`), h('span', cents(l.totalCents, q.currency))))),
    h('dl.kv', h('dt', 'Subtotal'), h('dd', cents(q.subtotalCents, q.currency)), q.vatCents ? [h('dt', 'VAT'), h('dd', cents(q.vatCents, q.currency))] : null,
      h('dt', 'Total'), h('dd', h('b', cents(q.totalCents, q.currency))), q.validUntil ? [h('dt', 'Valid until'), h('dd', dateLabel(q.validUntil))] : null),
    q.notes ? h('p.small', { style: 'margin-top:10px;white-space:pre-wrap' }, q.notes) : null,
    q.canAnswer ? h('div.row', { style: 'margin-top:12px' },
      h('button.btn', { onclick: async () => {
        if (!await confirmSheet('Accept quote', `Accept ${q.number} for ${cents(q.totalCents, q.currency)}? A booking is created and you can then pay.`, 'Accept')) return;
        try { await post(`/agency/my/quotes/${q._id}/accept`); toast('Accepted. You can pay now.'); location.hash = '#/trips/bookings'; } catch (e) { toast(e.message); }
      } }, icon('check', 'sm'), 'Accept'),
      h('button.btn.secondary', { onclick: async () => {
        if (!await confirmSheet('Decline quote', `Decline ${q.number}? Your agent will be able to send a new one.`, 'Decline', { danger: true })) return;
        try { await post(`/agency/my/quotes/${q._id}/decline`); toast('Declined'); ctx.render(); } catch (e) { toast(e.message); }
      } }, 'Decline')) : null))));
}

async function bookingsPage(view, s, ctx) {
  if (!s.bookings.length) { view.append(h('div.card', empty('file', 'No bookings yet. Accept a quote to create one.'))); return; }
  view.append(h('div.grid.two', s.bookings.map(b => {
    const [c, l] = BSTATUS[b.status] || ['', b.status];
    const due = b.balanceCents > 0 && b.status !== 'cancelled';
    return h('div.card',
      h('div.row.between', h('h3', { style: 'margin:0' }, b.number), h('span.badge' + (c ? '.' + c : ''), l)),
      h('dl.kv', { style: 'margin-top:8px' }, h('dt', 'Total'), h('dd', cents(b.totalCents, b.currency)), h('dt', 'Paid'), h('dd', cents(b.paidCents, b.currency)),
        h('dt', 'Balance'), h('dd', h('b', cents(b.balanceCents, b.currency)))),
      due ? h('div.form', { style: 'margin-top:12px' },
        s.payment.online ? h('button.btn.block', { onclick: async e => {
          e.currentTarget.disabled = true;
          try { const r = await post(`/agency/my/bookings/${b._id}/pay`, {}); location.href = r.authorizationUrl; }
          catch (ex) { toast(ex.message); e.currentTarget.disabled = false; }
        } }, `Pay ${cents(b.balanceCents, b.currency)} online`) : null,
        s.payment.bankDetails ? h('details', { open: !s.payment.online }, h('summary', 'Pay by bank transfer (EFT)'),
          h('p.small', { style: 'white-space:pre-wrap;margin:8px 0 0' }, s.payment.bankDetails), h('p.small', 'Use ', h('b', b.number), ' as the payment reference.'))
          : !s.payment.online ? h('p.small', 'Ask your agent how to pay. Use ', h('b', b.number), ' as the reference.') : null) : null);
  })));
}

// Back from Paystack: the reference arrives in the URL. Confirm it once.
async function confirmReturn(route) {
  const ref = route.query.reference || new URLSearchParams(location.search).get('reference');
  if (!ref || store.get('lastConfirmedRef') === ref) return;
  store.set('lastConfirmedRef', ref);
  try {
    const r = await post('/agency/my/payments/verify', { reference: ref });
    toast(r.paid ? 'Payment received. Thank you.' : 'Payment not completed. You can try again.', 5000);
  } catch (e) { toast(e.message, 5000); }
}

export async function render(view, route, ctx) {
  const page = route.rest[0] || '';
  let s = null;
  if (session.signedIn && ctx.modules.includes('agency')) {
    if (page === 'bookings') await confirmReturn(route);
    try { s = await get('/agency/my/summary'); } catch { s = null; }
  }
  view.append(h('div.page-head', h('div', h('h1', 'Trips'), h('p.muted', 'Your journeys, quotes from your agent, and bookings.')),
    page === '' ? h('button.btn', { onclick: () => tripForm(ctx.render) }, icon('plus', 'sm'), 'New trip') : null));
  if (s && s.linked) view.append(tabs(page, s));
  if (page === 'quotes' || page === 'bookings') {
    if (!session.signedIn) { const { signInPrompt } = await import('./profile.js'); view.append(signInPrompt('Sign in to see quotes and bookings from your agent.')); return; }
    if (!s || !s.linked) { view.append(h('div.card', empty('users', 'Your account is not linked to an agent yet. Give your agent the mobile number you signed up with.'))); return; }
    return page === 'quotes' ? quotesPage(view, s, ctx) : bookingsPage(view, s, ctx);
  }
  const fromAgent = s && s.linked ? s.trips : [];
  if (fromAgent.length) view.append(h('div.grid.two', { style: 'margin-bottom:16px' }, fromAgent.map(agencyTripCard)));
  const all = trips();
  const today = isoToday();
  const upcoming = all.filter(t => (t.end || t.start) >= today);
  const past = all.filter(t => (t.end || t.start) < today);
  if (!all.length && !fromAgent.length) { view.append(h('div.card', empty('route', 'No trips yet. Add one to see its emergency numbers and shortcuts.', h('button.btn', { onclick: () => tripForm(ctx.render) }, 'Add a trip')))); return; }
  if (upcoming.length) view.append(h('div.grid.two', await Promise.all(upcoming.map(t => tripCard(t, ctx)))));
  if (past.length) view.append(h('h2', { style: 'margin-top:24px' }, 'Past trips'), h('div.grid.two', await Promise.all(past.map(t => tripCard(t, ctx)))));
  if (all.length) view.append(h('p.small.muted', { style: 'margin-top:16px' }, 'Trips you add yourself are saved on this device. Trips from your agent appear on every device you sign in to.'));
}
