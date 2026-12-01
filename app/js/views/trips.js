// Trips: a simple itinerary per journey, with the destination's emergency
// numbers and shortcuts to flights, appointments and check-ins.
// Stored on this device until the agency module adds shared trips.
import { store } from '../core/store.js';
import { h, icon, sheet, toast, empty, dateLabel, isoToday, formData, confirmSheet } from '../core/ui.js';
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

export async function render(view, route, ctx) {
  const all = trips();
  const today = isoToday();
  const upcoming = all.filter(t => (t.end || t.start) >= today);
  const past = all.filter(t => (t.end || t.start) < today);
  view.append(h('div.page-head', h('div', h('h1', 'Trips'), h('p.muted', 'Plan each journey and keep its safety details in one place.')),
    h('button.btn', { onclick: () => tripForm(ctx.render) }, icon('plus', 'sm'), 'New trip')));
  if (!all.length) { view.append(h('div.card', empty('route', 'No trips yet. Add one to see its emergency numbers and shortcuts.', h('button.btn', { onclick: () => tripForm(ctx.render) }, 'Add a trip')))); return; }
  view.append(h('div.grid.two', await Promise.all(upcoming.map(t => tripCard(t, ctx)))));
  if (past.length) view.append(h('h2', { style: 'margin-top:24px' }, 'Past trips'), h('div.grid.two', await Promise.all(past.map(t => tripCard(t, ctx)))));
  view.append(h('p.small.muted', { style: 'margin-top:16px' }, 'Trips are saved on this device.'));
}
