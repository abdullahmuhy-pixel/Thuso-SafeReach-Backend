// Appointments: booking help for government services (any country we cover)
// and alerts when hard-to-get slots open (Spain).
//   #/appointments                 services, by country
//   #/appointments/service/<id>    what it involves, and ask us to book it
//   #/appointments/requests        my booking requests
//   #/appointments/watches | new   slot alerts
import { get, post, patch, del, session } from '../core/api.js';
import { h, icon, toast, empty, skeleton, errorBox, formData, confirmSheet, relTime, isoToday } from '../core/ui.js';
import { go } from '../core/router.js';
import { store } from '../core/store.js';
import { documentsCard } from './documents.js';
import { signInPrompt } from './profile.js';

export const title = 'Appointments';

let catalogPromise = null;
const catalog = () => (catalogPromise ||= get('/appointments/catalog', { auth: false }).catch(e => { catalogPromise = null; throw e; }));

function tabs(active) {
  return h('div.tabs', [['services', 'Services'], ['requests', 'My requests'], ['watches', 'Slot alerts'], ['new', 'New alert']]
    .map(([id, l]) => h('a', { href: '#/appointments/' + id, 'aria-current': id === active ? 'page' : null }, l)));
}

let servicesPromise = null;
const services = () => (servicesPromise ||= get('/appointments/services', { auth: false }).catch(e => { servicesPromise = null; throw e; }));
const DEMAND = { high: ['warn', 'Slots hard to get'], medium: ['', 'Can be busy'], low: ['ok', 'Usually available'] };
const PLACE_HINT = { NG: 'e.g. Ikoyi, Lagos', ZA: 'e.g. Pretoria or Sandton', ES: 'e.g. Madrid', GB: 'e.g. London' };
const badge = ([c, l]) => h('span.badge' + (c ? '.' + c : ''), l);
const REQ_STATUS = { new: '', in_progress: 'brand', booked: 'ok', completed: 'ok', cancelled: '', closed: 'warn' };
const longDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function servicesPage(view, route) {
  view.append(tabs('services'));
  const box = h('div', skeleton(3));
  view.append(box);
  try {
    const cat = await services();
    const live = cat.countries.filter(c => c.status === 'live');
    const known = c => live.some(x => x.code === c);
    // The country chosen last time, else South Africa (the agency's home market).
    const code = known(route.query.country) ? route.query.country : known(store.get('appt_country')) ? store.get('appt_country') : (live.find(c => c.code === 'ZA') || live[0]).code;
    store.set('appt_country', code);
    const list = cat.services.filter(s => s.country === code || (s.alsoIn || []).includes(code));
    const groups = Object.entries(cat.categories).map(([k, label]) => [label, list.filter(s => s.category === k)]).filter(([, l]) => l.length);
    box.replaceChildren(
      h('div.chips', { role: 'group', 'aria-label': 'Country', style: 'margin-bottom:16px' }, cat.countries.map(c => c.status === 'live'
        ? h('button.chip', { type: 'button', 'aria-pressed': String(c.code === code), onclick: () => go('appointments/services', { country: c.code }) }, c.name)
        : h('button.chip', { type: 'button', disabled: true, title: 'Coming soon' }, c.name + ' (soon)'))),
      h('div.notice.info', { style: 'margin-bottom:16px' }, 'Official fees are always paid on the government portal in your name. Our service fee, if any, is quoted to you separately before we start.'),
      ...groups.map(([label, l]) => h('section', { style: 'margin-bottom:20px' }, h('h2', label),
        h('div.grid.two', l.map(s => h('a.card.link', { href: '#/appointments/service/' + s.id },
          h('div.row.between', { style: 'align-items:flex-start;gap:8px;flex-wrap:nowrap' }, h('h3', { style: 'margin:0' }, s.name), icon('chev', 'sm')),
          h('p.small.muted', { style: 'margin:6px 0 10px' }, s.authority),
          h('div.row', { style: 'gap:6px;flex-wrap:wrap' }, badge(DEMAND[s.demand]),
            s.modes.includes('alerts') ? badge(['brand', 'Slot alerts']) : null,
            s.modes.includes('assisted') ? badge(['', 'Booking help']) : null,
            s.modes.includes('guide') ? badge(['', 'You book it']) : null,
            s.free ? badge(['ok', 'Free official service']) : null,
            s.restricted ? badge(['danger', 'Restrictions apply']) : null)))))));
  } catch (e) { box.replaceChildren(errorBox(e)); }
}

const bullets = items => h('ul.bullets', items.map(i => h('li', i)));

async function servicePage(view, route) {
  view.append(tabs('services'));
  let s;
  try { s = (await get('/appointments/services/' + encodeURIComponent(route.rest[1] || ''), { auth: false })).service; }
  catch (e) { view.append(errorBox(e)); return; }
  view.append(
    h('a.btn.ghost.sm', { href: '#/appointments/services?country=' + s.country, style: 'padding-left:0' }, 'All services'),
    h('div.split.rev',
      h('div',
        h('div.card',
          h('h2', { style: 'margin-top:0' }, s.name),
          h('p.small.muted', s.authority),
          h('p', s.summary),
          s.restricted ? h('div.notice.danger', s.notes[0]) : null,
          h('dl.kv', h('dt', 'Official fee'), h('dd', s.officialFee), h('dt', 'Demand'), h('dd', DEMAND[s.demand][1]),
            s.locations.length ? [h('dt', 'Where'), h('dd', s.locations.join(', '))] : null),
          h('p', { style: 'margin-bottom:0' }, h('a', { href: s.officialUrl, target: '_blank', rel: 'noopener' }, 'Official website', icon('external', 'sm')))),
        session.signedIn && s.documents.length ? documentsCard(s) : null,
        h('div.card', h('h3', 'What we do'), bullets(s.weDo), h('h3', 'What you do'), bullets(s.youDo)),
        // Signed-in travellers get the full checklist with uploads instead.
        !session.signedIn ? h('div.card', h('h3', 'Documents usually needed'), bullets(s.documents),
          h('p.small.muted', 'Sign in to upload your documents; we arrange them and tell you what is missing.')) : null,
        (s.restricted ? s.notes.slice(1) : s.notes).length ? h('div.card', h('h3', 'Good to know'), bullets(s.restricted ? s.notes.slice(1) : s.notes)) : null,
        h('p.small.muted', 'Sources: ', s.sources.map((src, i) => [i ? '; ' : '', h('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.title)]), ` (checked ${s.sources[0].checkedOn}).`)),
      h('div', requestForm(s))));
}

function requestForm(s) {
  const card = h('div.card');
  if (s.modes.includes('alerts')) {
    card.append(h('h2', { style: 'margin-top:0' }, 'Watch for slots yourself'),
      h('p.small.muted', 'We check the official portal and alert you the moment slots open, so you can book.'),
      h('a.btn.secondary.block', { href: '#/appointments/new' }, icon('bell', 'sm'), 'Create a slot alert'),
      h('hr', { style: 'margin:20px 0;border:0;border-top:1px solid var(--line)' }));
  }
  if (s.modes.includes('guide')) {
    card.append(h('h2', { style: 'margin-top:0' }, 'You book this yourself'),
      h('p.small', s.summary.includes('against the law') ? 'Only the applicant may book this, so we cannot do it for you.' : 'Booking this is part of your own application, so you make it yourself on the official website.'),
      h('a.btn.block', { href: s.officialUrl, target: '_blank', rel: 'noopener' }, 'Go to the official website', icon('external', 'sm')),
      h('p.small.muted', { style: 'margin-top:12px' }, 'Never pay a third party to book or sell you a slot for this service.'));
    return card;
  }
  if (!s.modes.includes('assisted')) return card;
  card.append(h('h2', { style: 'margin-top:0' }, 'Ask us to book it'));
  if (!session.signedIn) { card.append(signInPrompt('Sign in to ask an agent to book this appointment for you.')); return card; }
  const err = h('div.notice.danger.hidden');
  const today = isoToday();
  const form = h('form.form', { novalidate: true }, err,
    s.locations.length
      ? h('label.field', 'Preferred location', h('select', { name: 'location' }, h('option', { value: '' }, 'No preference'), s.locations.map(l => h('option', { value: l }, l))))
      : h('label.field', 'Preferred office or city (optional)', h('input', { name: 'location', maxlength: 80, placeholder: PLACE_HINT[s.country] || '' })),
    h('div.cols',
      h('label.field', 'Earliest date (optional)', h('input', { name: 'preferredFrom', type: 'date', min: today })),
      h('label.field', 'Latest date (optional)', h('input', { name: 'preferredTo', type: 'date', min: today }))),
    h('label.field', 'Anything we should know (optional)', h('textarea', { name: 'notes', rows: 3, maxlength: 500, placeholder: 'e.g. renewal, my passport expires in March' })),
    h('p.small.muted', 'Do not type passport, ID or NIN numbers here. Your agent will ask for what is needed when booking.'),
    s.bookWith === 'you' ? h('div.notice.info', 'This system only accepts bookings on your own profile, so your agent books it together with you, usually on a short call.') : null,
    s.restricted ? h('label.check', h('input', { type: 'checkbox', name: 'acknowledgedRestrictions' }),
      h('span', 'I have read the current restrictions for this service and understand an agent will first check whether it applies to me.')) : null,
    h('label.check', h('input', { type: 'checkbox', name: 'consent' }),
      h('span', s.bookWith === 'you'
        ? 'I agree that an agent contacts me and books this appointment together with me on my own profile on the official system. Official fees are paid by me.'
        : 'I agree that an agent contacts me and books this appointment on the official system in my name. Official fees are paid by me on that system.')),
    h('button.btn.block', { type: 'submit' }, 'Send request'));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(form);
    const body = { serviceId: s.id, consent: d.consent === true, location: d.location || null,
      preferredFrom: d.preferredFrom || null, preferredTo: d.preferredTo || null, notes: d.notes || null };
    if (s.restricted) body.acknowledgedRestrictions = d.acknowledgedRestrictions === true;
    try { await post('/appointments/requests', body); toast('Request sent'); go('appointments/requests'); }
    catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
  card.append(form);
  return card;
}

function requestCard(r, ctx) {
  const a = r.appointment;
  return h('div.card',
    h('div.row.between', { style: 'align-items:flex-start;gap:8px;flex-wrap:nowrap' }, h('h3', { style: 'margin:0' }, r.serviceName), badge([REQ_STATUS[r.status] || '', r.statusLabel])),
    h('p.small.muted', [r.location, r.preferredFrom || r.preferredTo ? `between ${r.preferredFrom || 'now'} and ${r.preferredTo || 'any time'}` : null, 'sent ' + relTime(r.createdAt)].filter(Boolean).join(' · ')),
    a ? h('div.notice.info', h('b', 'Your appointment: '), `${longDate(a.date)}${a.time ? ' at ' + a.time : ''}, ${a.place}`, a.reference ? ` (reference ${a.reference})` : '') : null,
    r.history.length > 1 ? h('ul.list', r.history.slice().reverse().filter(x => x.by === 'agent').slice(0, 4).map(x =>
      h('li', h('div', h('b.small', relTime(x.at)), x.note ? h('div.small', x.note) : h('div.small.muted', 'Status changed'))))) : null,
    h('div.row', { style: 'margin-top:10px' },
      r.quoteId ? h('a.btn.sm.secondary', { href: '#/trips/quotes' }, 'View quote') : null,
      h('a.btn.sm.secondary', { href: '#/appointments/service/' + r.serviceId }, icon('file', 'sm'), 'Documents'),
      r.officialUrl ? h('a.btn.sm.ghost', { href: r.officialUrl, target: '_blank', rel: 'noopener' }, 'Official site', icon('external', 'sm')) : null,
      r.canCancel ? h('button.btn.sm.ghost', { onclick: async () => {
        if (!await confirmSheet('Cancel request', 'The agent stops working on this booking.', 'Cancel request', { danger: true })) return;
        try { await post(`/appointments/requests/${r._id}/cancel`); toast('Cancelled'); ctx.render(); } catch (e) { toast(e.message); }
      } }, 'Cancel') : null));
}

async function requestsPage(view, ctx) {
  view.append(tabs('requests'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in to see your booking requests.')); return; }
  const box = h('div', skeleton(2));
  view.append(box);
  try {
    const { requests } = await get('/appointments/requests');
    box.replaceChildren(requests.length ? h('div.grid.two', requests.map(r => requestCard(r, ctx)))
      : h('div.card', empty('calendar', 'No booking requests yet.', h('a.btn', { href: '#/appointments/services' }, 'Browse services'))));
  } catch (e) { box.replaceChildren(errorBox(e)); }
}

const STATUS = {
  no_slots: ['', 'No slots right now'], available: ['ok', 'Slots open'], captcha: ['warn', 'Portal asked for verification'],
  blocked: ['warn', 'Portal busy, retrying later'], maintenance: ['warn', 'Portal under maintenance'], layout_changed: ['warn', 'Portal changed, we are fixing it'],
  error: ['warn', 'Check failed, retrying'],
};

function watchCard(w, ctx) {
  const st = w.status === 'paused' ? ['', 'Paused'] : (STATUS[w.lastStatus] || ['', 'Waiting for first check']);
  const open = w.activeSlots || [];
  return h('div.card',
    h('div.row.between', h('h3', { style: 'margin:0' }, w.title), h('span.badge' + (st[0] ? '.' + st[0] : ''), st[1])),
    h('p.small.muted', `${w.identityHint} · checks ${w.depth === 'slots' ? 'dates and times' : 'offices'}${w.lastCheckedAt ? ' · last checked ' + relTime(w.lastCheckedAt) : ''}`),
    open.length ? h('div.notice.info', h('b', `${open.length} open: `), open.slice(0, 6).map(s => [s.office, s.date, s.time].filter(Boolean).join(' ')).join('; '),
      h('div', { style: 'margin-top:8px' }, h('a.btn.sm', { href: `https://icp.administracionelectronica.gob.es/icpplus/citar?p=${w.province}&locale=es`, target: '_blank', rel: 'noopener' }, 'Book now', icon('external', 'sm')))) : null,
    h('div.row', { style: 'margin-top:10px' },
      h('button.btn.sm.secondary', { onclick: async () => { try { await patch(`/appointments/watches/${w._id}`, { status: w.status === 'active' ? 'paused' : 'active' }); ctx.render(); } catch (e) { toast(e.message); } } },
        icon(w.status === 'active' ? 'pause' : 'play', 'sm'), w.status === 'active' ? 'Pause' : 'Resume'),
      h('button.btn.sm.ghost', { 'aria-label': 'Delete alert', onclick: async () => {
        if (!await confirmSheet('Delete appointment alert', 'This also deletes the document details stored for it.', 'Delete', { danger: true })) return;
        await del(`/appointments/watches/${w._id}`); toast('Deleted'); ctx.render();
      } }, icon('trash', 'sm'))));
}

async function watchesPage(view, ctx) {
  view.append(tabs('watches'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in to get an alert the moment appointment slots open.')); return; }
  const box = h('div', skeleton(2));
  view.append(box);
  try {
    const [{ watches }, cat] = await Promise.all([get('/appointments/watches'), catalog()]);
    box.replaceChildren(
      watches.length ? h('div.grid.two', watches.map(w => watchCard(w, ctx)))
        : h('div.card', empty('calendar', 'No appointment alerts yet.', h('a.btn', { href: '#/appointments/new' }, icon('plus', 'sm'), 'Create an alert'))),
      h('p.small.muted', { style: 'margin-top:16px' }, 'Slot alerts cover Spain today. For other countries, ', h('a', { href: '#/appointments/services' }, 'ask us to book'), '.'));
  } catch (e) { box.replaceChildren(errorBox(e)); }
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

async function newPage(view) {
  view.append(tabs('new'));
  if (!session.signedIn) { view.append(signInPrompt('Sign in to create an appointment alert.')); return; }
  const cat = await catalog();
  const p = cat.providers[0];
  const provinces = [...p.provinces].sort((a, b) => a.name.localeCompare(b.name));
  const err = h('div.notice.danger.hidden');
  const datesBox = h('div.form.hidden');
  const contactBox = h('div.cols.hidden');
  const huellasNote = h('div.notice.info', 'Since October 2026 the police assign some fingerprint appointments automatically by email or SMS. If none arrives within 20 days of your resolution, book through the portal. This alert helps you do that.');
  const weekdays = new Set();

  const form = h('form.form', { novalidate: true },
    err,
    h('div.card', h('h2', 'What do you need?'),
      h('div.form',
        h('label.field', 'Country', h('select', { name: 'provider' }, h('option', { value: p.id }, p.name))),
        h('div.cols',
          h('label.field', 'Procedure', h('select', { name: 'procedure', onchange: e => huellasNote.classList.toggle('hidden', e.target.value !== 'huellas') },
            p.procedures.map(x => h('option', { value: x.key }, x.label)))),
          h('label.field', 'Province', h('select', { name: 'province' }, provinces.map(x => h('option', { value: x.code, selected: x.code === 28 }, x.name))))),
        huellasNote,
        h('label.field', 'Office (optional)', h('input', { name: 'office', placeholder: 'Any office, or part of a name such as Aluche' })),
        h('label.field', 'How detailed?', h('select', { name: 'depth', onchange: e => { const s = e.target.value === 'slots'; datesBox.classList.toggle('hidden', !s); contactBox.classList.toggle('hidden', !s); } },
          h('option', { value: 'offices' }, 'Tell me which offices have slots (faster)'),
          h('option', { value: 'slots' }, 'Also read dates and times (needs your phone and email)'))))),
    h('div.card', h('h2', 'Your details as on your document'),
      h('p.small.muted', 'The official portal asks for these to show availability. They are encrypted, never shown again in full, and deleted with the alert.'),
      h('div.form',
        h('div.cols',
          h('label.field', 'Document', h('select', { name: 'docType' }, [['nie', 'NIE'], ['passport', 'Passport'], ['dni', 'DNI']].map(([v, l]) => h('option', { value: v }, l)))),
          h('label.field', 'Document number', h('input', { name: 'docNumber', autocomplete: 'off', required: true }))),
        h('div.cols',
          h('label.field', 'Full name', h('input', { name: 'fullName', autocomplete: 'name', required: true })),
          h('label.field', 'Nationality (optional)', h('input', { name: 'country', placeholder: 'e.g. Sudafrica' }))),
        contactBox)),
    h('div.card', h('h2', 'Only alert me for'),
      h('div.form',
        h('div.cols',
          h('label.field', 'Offices to include (optional)', h('input', { name: 'officesInclude', placeholder: 'Comma-separated' })),
          h('label.field', 'Offices to skip (optional)', h('input', { name: 'officesExclude', placeholder: 'Comma-separated' }))),
        datesBox)),
    h('label.check', h('input', { type: 'checkbox', name: 'consent' }),
      h('span', 'I agree that my details are entered on the official portal to check availability for me, and that the service never books, holds or sells appointments.')),
    h('button.btn.block', { type: 'submit' }, 'Create alert'));

  contactBox.append(
    h('label.field', 'Phone', h('input', { name: 'phone', type: 'tel', placeholder: '+34600000000' })),
    h('label.field', 'Email', h('input', { name: 'email', type: 'email' })));
  datesBox.append(
    h('div.cols.three',
      h('label.field', 'Within days', h('input', { name: 'withinDays', type: 'number', min: 1, max: 180, placeholder: 'Any' })),
      h('label.field', 'From time', h('input', { name: 'timeFrom', type: 'time' })),
      h('label.field', 'Until time', h('input', { name: 'timeTo', type: 'time' }))),
    h('div', h('div.small.muted', { style: 'font-weight:600;margin-bottom:6px' }, 'Weekdays (optional)'),
      h('div.chips', WEEKDAYS.map((d, i) => h('button.chip', { type: 'button', 'aria-pressed': 'false', onclick: e => {
        weekdays.has(i) ? weekdays.delete(i) : weekdays.add(i); e.currentTarget.setAttribute('aria-pressed', String(weekdays.has(i)));
      } }, d)))));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(form);
    const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
    const filters = {};
    if (d.officesInclude) filters.officesInclude = list(d.officesInclude);
    if (d.officesExclude) filters.officesExclude = list(d.officesExclude);
    if (d.depth === 'slots') {
      if (d.withinDays) filters.withinDays = Number(d.withinDays);
      if (d.timeFrom) filters.timeFrom = d.timeFrom;
      if (d.timeTo) filters.timeTo = d.timeTo;
      if (weekdays.size) filters.weekdays = [...weekdays];
    }
    const body = {
      provider: d.provider, province: Number(d.province), procedure: d.procedure, office: d.office || 'any', depth: d.depth,
      identity: { docType: d.docType, docNumber: d.docNumber, fullName: d.fullName, country: d.country || undefined,
        phone: d.depth === 'slots' ? d.phone : undefined, email: d.depth === 'slots' ? d.email : undefined },
      filters, consent: d.consent === true,
    };
    try { await post('/appointments/watches', body); toast('Alert created'); go('appointments/watches'); }
    catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); err.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  });
  view.append(form);
}

export async function render(view, route, ctx) {
  view.append(h('div.page-head', h('div', h('h1', 'Appointments'), h('p.muted', 'Passports, visas, ID and police certificates. We book through the official systems, or alert you when slots open.'))));
  const page = route.rest[0];
  if (page === 'new') return newPage(view);
  if (page === 'watches') return watchesPage(view, ctx);
  if (page === 'requests') return requestsPage(view, ctx);
  if (page === 'service') return servicePage(view, route);
  return servicesPage(view, route);
}
