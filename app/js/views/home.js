// Home: what matters now (check-in, next trip, alerts) and quick actions.
// #/home/alerts is the combined inbox for flight and appointment alerts.
import { get, patch, session } from '../core/api.js';
import { h, icon, empty, skeleton, errorBox, money, dateLabel, relTime, toast } from '../core/ui.js';
import { activeCheckin } from './safety.js';
import { nextTrip } from './trips.js';
import { signInPrompt } from './profile.js';

export const title = 'Home';

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
}

async function inbox(ctx) {
  const lists = [];
  if (ctx.modules.includes('flights')) lists.push(get('/flights/alerts').then(r => r.alerts.map(a => ({ ...a, source: 'flights' }))).catch(() => []));
  if (ctx.modules.includes('appointments')) lists.push(get('/appointments/alerts').then(r => r.alerts.map(a => ({ ...a, source: 'appointments' }))).catch(() => []));
  return (await Promise.all(lists)).flat().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function alertItem(a, ctx) {
  const url = a.source === 'flights' ? a.offer && a.offer.deepLink : a.url;
  const markRead = async () => {
    try { await patch(`/${a.source}/alerts/${a._id}/read`); ctx.refreshAlerts(); ctx.render(); } catch (e) { toast(e.message); }
  };
  return h('li',
    h('div.row.between',
      h('span.badge' + (a.read ? '' : a.priority === 'urgent' || a.kind === 'available' ? '.danger' : '.brand'), a.source === 'flights' ? 'Flight price' : 'Appointment'),
      h('span.small.muted', relTime(a.createdAt))),
    h('p', { style: 'margin:6px 0' }, a.read ? a.message : h('b', a.message)),
    a.checklist && a.checklist.length && !a.read ? h('details', h('summary.small', 'What to have ready'), h('ul.small', a.checklist.map(c => h('li', c)))) : null,
    h('div.row', { style: 'margin-top:6px' },
      url ? h('a.btn.sm', { href: url, target: '_blank', rel: 'noopener' }, a.source === 'flights' ? 'View deal' : 'Book now', icon('external', 'sm')) : null,
      !a.read ? h('button.btn.sm.secondary', { onclick: markRead }, icon('check', 'sm'), 'Mark as read') : null));
}

async function alertsPage(view, ctx) {
  view.append(h('div.page-head', h('div', h('h1', 'Alerts'), h('p.muted', 'Price drops and open appointment slots.'))));
  if (!session.signedIn) { view.append(signInPrompt('Sign in to see your alerts.')); return; }
  const box = h('div', skeleton(3));
  view.append(box);
  try {
    const all = await inbox(ctx);
    box.replaceChildren(all.length ? h('div.card', h('ul.list', all.map(a => alertItem(a, ctx)))) : h('div.card', empty('bell', 'No alerts yet. Watch a flight price or create an appointment alert.')));
  } catch (e) { box.replaceChildren(errorBox(e)); }
}

const ACTIONS = [
  ['flights', 'plane', 'Find cheap flights', '#/flights/search'],
  ['flights', 'calendar', 'Cheapest days to fly', '#/flights/calendar'],
  ['stays', 'bed', 'Find a hotel', '#/stays/hotels'],
  ['stays', 'car', 'Hire a car', '#/stays/cars'],
  ['appointments', 'bell', 'Appointment alert', '#/appointments/new'],
  ['safety', 'clock', 'Start a check-in', '#/safety/checkin'],
  ['safety', 'phone', 'Emergency numbers', '#/safety/numbers'],
  [null, 'route', 'Plan a trip', '#/trips'],
];

export async function render(view, route, ctx) {
  if (route.rest[0] === 'alerts') return alertsPage(view, ctx);
  const user = session.user;
  view.append(h('div.page-head', h('div',
    h('h1', `${greeting()}${user ? ', ' + user.fullName.split(' ')[0] : ''}`),
    h('p.muted', ctx.brand.tagline || 'Find it. Book it. Travel safe.'))));

  const top = h('div.grid.two');
  view.append(top);

  if (ctx.modules.includes('safety')) {
    const ci = await activeCheckin();
    if (ci) {
      const mins = Math.max(0, Math.round((new Date(ci.expiresAt) - Date.now()) / 60000));
      top.append(h('a.card.link.tool.danger', { href: '#/safety/checkin' }, h('span.tool-icon', icon('clock')),
        h('div', h('h3', 'Check-in running'), h('p.small', { style: 'margin:0' }, `${mins} min left${ci.destination ? ' · ' + ci.destination : ''}. Tap to check in.`))));
    }
  }

  const trip = nextTrip();
  top.append(trip
    ? h('a.card.link.tool', { href: '#/trips' }, h('span.tool-icon', icon('route')), h('div', h('h3', trip.name), h('p.small.muted', { style: 'margin:0' }, `${trip.destination} · ${dateLabel(trip.start)}`)))
    : h('a.card.link.tool', { href: '#/trips' }, h('span.tool-icon', icon('route')), h('div', h('h3', 'No trip planned'), h('p.small.muted', { style: 'margin:0' }, 'Add your next journey to keep its details in one place.'))));

  if (session.signedIn && ctx.modules.includes('agency')) {
    get('/agency/my/summary').then(sum => {
      if (!sum.linked) return;
      const waiting = sum.quotes.filter(q => q.canAnswer);
      const due = sum.bookings.filter(b => b.balanceCents > 0 && b.status !== 'cancelled');
      if (waiting.length) top.prepend(h('a.card.link.tool', { href: '#/trips/quotes' }, h('span.tool-icon', icon('file')),
        h('div', h('h3', `${waiting.length} quote${waiting.length > 1 ? 's' : ''} waiting for you`), h('p.small.muted', { style: 'margin:0' }, 'Review and accept to book.'))));
      if (due.length) top.prepend(h('a.card.link.tool', { href: '#/trips/bookings' }, h('span.tool-icon', icon('check')),
        h('div', h('h3', `Payment due on ${due.length} booking${due.length > 1 ? 's' : ''}`), h('p.small.muted', { style: 'margin:0' }, due.map(b => b.number).join(', ')))));
    }).catch(() => {});
  }

  if (session.signedIn) {
    const recent = h('div.card', h('div.row.between', h('h2', { style: 'margin:0' }, 'Latest alerts'), h('a.small', { href: '#/home/alerts' }, 'See all')), h('div', skeleton(1)));
    top.append(recent);
    inbox(ctx).then(all => {
      const unread = all.filter(a => !a.read).slice(0, 3);
      recent.lastChild.replaceChildren(unread.length ? h('ul.list', unread.map(a => alertItem(a, ctx))) : h('p.muted', { style: 'margin:8px 0 0' }, 'Nothing new.'));
    });
    if (ctx.modules.includes('flights')) {
      get('/flights/watches').then(({ watches }) => {
        const active = watches.filter(w => w.status === 'active');
        if (!active.length) return;
        top.append(h('a.card.link', { href: '#/flights/watches' }, h('h3', 'Price watches'),
          h('ul.list', active.slice(0, 3).map(w => h('li.row.between', h('span', `${w.origin} to ${w.destination}, ${dateLabel(w.depart)}`), h('b', w.lastPrice ? money(w.lastPrice, w.currency) : 'Checking'))))));
      }).catch(() => {});
    }
  }

  view.append(h('h2', { style: 'margin-top:24px' }, 'Quick actions'),
    h('div.grid.three', ACTIONS.filter(([m]) => !m || ctx.modules.includes(m)).map(([, ic, label, href]) =>
      h('a.card.link.tool', { href }, h('span.tool-icon', icon(ic)), h('div', h('h3', { style: 'margin:10px 0 0' }, label))))));
}
