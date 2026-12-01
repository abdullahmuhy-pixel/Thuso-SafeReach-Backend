// Appointments: alerts when government appointment slots open (Spain first).
import { get, post, patch, del, session } from '../core/api.js';
import { h, icon, toast, empty, skeleton, errorBox, formData, confirmSheet, relTime } from '../core/ui.js';
import { go } from '../core/router.js';
import { signInPrompt } from './profile.js';

export const title = 'Appointments';

let catalogPromise = null;
const catalog = () => (catalogPromise ||= get('/appointments/catalog', { auth: false }).catch(e => { catalogPromise = null; throw e; }));

function tabs(active) {
  return h('div.tabs', [['watches', 'My alerts'], ['new', 'New alert']].map(([id, l]) => h('a', { href: '#/appointments/' + id, 'aria-current': id === active ? 'page' : null }, l)));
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
      h('div.card', { style: 'margin-top:16px' }, h('h2', 'Coming soon'), h('ul.list', cat.coming.map(c => h('li', c.name)))));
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
  view.append(h('div.page-head', h('div', h('h1', 'Appointments'), h('p.muted', 'We watch the official booking portals and alert you when slots open. You book.'))));
  if (route.rest[0] === 'new') return newPage(view);
  return watchesPage(view, ctx);
}
