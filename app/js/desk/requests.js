// Desk: assisted appointment bookings. Travellers ask, an agent books on the
// official system and records the date, place and reference here.
import { get, patch, getBlob } from '../core/api.js';
import { h, icon, toast, empty, formData, relTime, sheet, fill } from '../core/ui.js';

const STATUS = {
  new: ['warn', 'New'], in_progress: ['brand', 'In progress'], booked: ['ok', 'Booked'],
  completed: ['', 'Done'], cancelled: ['', 'Cancelled'], closed: ['', 'Closed'],
};
const NEXT = {
  new: [['in_progress', 'Start working on it']],
  in_progress: [['closed', 'Close: could not book']],
  booked: [['completed', 'Mark as done'], ['in_progress', 'Rebook']],
};
const badge = s => { const [c, l] = STATUS[s] || ['', s]; return h('span.badge' + (c ? '.' + c : ''), l); };
const head = (title, sub) => h('div.page-head', h('div', h('h1', title), sub ? h('p.muted', sub) : null));
const td = (label, ...c) => h('td', { 'data-label': label }, ...c);
const table = (cols, rows) => h('div.card.table-card', h('table.rows', h('thead', h('tr', cols.map(c => h('th', c)))), h('tbody', rows)));
const today = () => new Date().toISOString().slice(0, 10);

const DOC_STATUS = {
  missing: ['danger', 'Missing'], optional: ['', 'If it applies'], provided: ['brand', 'To check'],
  accepted: ['ok', 'Accepted'], problem: ['warn', 'Problem'], not_applicable: ['', 'Not needed'],
};
const docBadge = st => { const [c, l] = DOC_STATUS[st] || ['', st]; return h('span.badge' + (c ? '.' + c : ''), l); };

async function openDoc(f) {
  try {
    const blob = await getBlob(`/appointments/desk/documents/${f._id}/file?as=${encodeURIComponent(f.packName || f.fileName)}`);
    const url = URL.createObjectURL(blob);
    if (/^image\/(jpeg|png|webp)$/.test(f.mimeType)) {
      sheet(f.packName || f.fileName, () => h('div', h('img', { src: url, alt: f.fileName, style: 'max-width:100%;border-radius:8px;display:block;margin-bottom:12px' }),
        h('a.btn.secondary.block', { href: url, download: f.packName || f.fileName }, 'Download')), { wide: true, onClose: () => URL.revokeObjectURL(url) });
    } else {
      const a = h('a', { href: url, download: f.packName || f.fileName });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  } catch (e) { toast(e.message); }
}

// The traveller's documents for this request, in checklist order.
function documentsCard(requestId) {
  const card = h('div.card', h('h3', 'Documents'), h('div.skeleton'));
  async function review(f, status) {
    let note = '';
    if (status === 'needs_replacement') {
      note = window.prompt('What is wrong with this document? The traveller will see this.') || '';
      if (!note.trim()) return;
    }
    try { await patch(`/appointments/desk/documents/${f._id}`, { status, note }); toast('Saved'); load(); } catch (e) { toast(e.message); }
  }
  async function load() {
    try {
      const { checklist: c } = await get(`/appointments/desk/requests/${requestId}/documents`);
      const s = c.summary;
      fill(card, 
        h('div.row.between', h('h3', { style: 'margin:0' }, 'Documents'), h('span.small.muted', `${s.provided} of ${s.required} ready`)),
        s.ready ? h('div.notice.ok', { style: 'margin-top:10px' }, 'Everything on the list has been uploaded.')
          : s.missing.length ? h('div.notice.warn', { style: 'margin-top:10px' }, h('b', 'Missing: '), s.missing.join('; ')) : null,
        h('ol.doc-list', { style: 'margin-top:10px' }, c.items.map(item => h('li.doc-item.' + item.status,
          h('div.row.between', { style: 'gap:8px;flex-wrap:nowrap;align-items:flex-start' }, h('div', h('span.doc-num', String(item.number)), h('b', item.label)), docBadge(item.status)),
          item.files.length ? h('ul.doc-files', item.files.map(f => h('li.doc-file',
            h('button.linkish', { type: 'button', onclick: () => openDoc(f) }, icon('file', 'sm'), h('span', f.packName || f.fileName)),
            f.expiresOn ? h('div.small.muted', 'Expires ' + f.expiresOn) : null,
            f.issues.map(x => h('div.small.issue.' + x.level, x.text)),
            h('div.row.doc-actions',
              f.status !== 'accepted' ? h('button.btn.sm.secondary', { type: 'button', onclick: () => review(f, 'accepted') }, icon('check', 'sm'), 'Accept') : h('span.small.muted', 'Accepted'),
              h('button.btn.sm.ghost', { type: 'button', onclick: () => review(f, 'needs_replacement') }, 'Ask for a new copy'))))) : null))),
        c.other.length ? h('div', h('h3', 'Other documents'), h('ul.doc-files', c.other.map(f => h('li.doc-file', h('button.linkish', { type: 'button', onclick: () => openDoc(f) }, icon('file', 'sm'), h('span', f.fileName)))))) : null);
    } catch (e) { fill(card, h('h3', 'Documents'), h('div.notice.danger', e.message)); }
  }
  load();
  return card;
}

export function appointmentTabs(active) {
  return h('div.tabs', [['#/requests', 'requests', 'Booking requests'], ['#/appointments', 'alerts', 'Slot alerts']]
    .map(([href, id, l]) => h('a', { href, 'aria-current': id === active ? 'page' : null }, l)));
}

async function requests(view, route) {
  const status = STATUS[route.query.status] ? route.query.status : '';
  const d = await get('/appointments/desk/requests' + (status ? '?status=' + status : ''));
  const all = status ? null : d.counts;
  view.append(head('Appointments', 'Travellers who asked us to book a government appointment for them.'),
    appointmentTabs('requests'),
    all ? h('div.stats',
      h('div.stat' + (all.new ? '.alert' : ''), h('b', String(all.new || 0)), h('span', 'New')),
      h('div.stat', h('b', String(all.in_progress || 0)), h('span', 'In progress')),
      h('div.stat', h('b', String(all.booked || 0)), h('span', 'Booked')),
      h('div.stat', h('b', String(d.requests.length)), h('span', 'All requests'))) : null,
    h('div.chips', { style: 'margin:14px 0' }, [['', 'All'], ...Object.entries(STATUS).map(([k, [, l]]) => [k, l])].map(([k, l]) =>
      h('a.chip', { href: '#/requests' + (k ? '?status=' + k : ''), 'aria-pressed': String(k === status), style: 'display:inline-flex;align-items:center;text-decoration:none' }, l))),
    d.requests.length ? table(['Traveller', 'Service', 'Preferred', 'Status', 'Agent', 'Updated'], d.requests.map(r => h('tr',
      td('Traveller', h('a', { href: '#/request?id=' + r._id }, h('b', r.client ? r.client.fullName : r.customer ? r.customer.fullName : 'Traveller')),
        h('div.small.muted', r.agency ? `via ${r.agency.name}` : r.customer ? r.customer.phoneNumber : '')),
      td('Service', r.serviceName, h('div.small.muted', r.country)),
      td('Preferred', [r.location, r.preferredFrom || r.preferredTo ? `${r.preferredFrom || 'now'} to ${r.preferredTo || 'any'}` : null].filter(Boolean).join(', ') || '-'),
      td('Status', badge(r.status)), td('Agent', r.agent ? r.agent.fullName : '-'), td('Updated', relTime(r.updatedAt)))))
      : h('div.card', empty('calendar', status ? 'No requests with this status.' : 'No booking requests yet.')));
}

async function request(view, route, ctx) {
  const id = route.query.id;
  const { request: r } = await get('/appointments/desk/requests/' + encodeURIComponent(id || ''));
  const s = r.service || {};
  const send = async body => { try { await patch('/appointments/desk/requests/' + r._id, body); toast('Saved'); ctx.render(); } catch (e) { toast(e.message); } };
  const err = h('div.notice.danger.hidden');

  const canBook = ['in_progress', 'booked'].includes(r.status);
  const a = r.appointment || {};
  const bookForm = h('form.form', { novalidate: true }, err,
    h('div.cols',
      h('label.field', 'Date', h('input', { name: 'date', type: 'date', min: today(), value: a.date || '', required: true })),
      h('label.field', 'Time (optional)', h('input', { name: 'time', type: 'time', value: a.time || '' }))),
    h('label.field', 'Place', h('input', { name: 'place', maxlength: 120, value: a.place || r.location || '', required: true })),
    h('label.field', 'Booking reference (optional)', h('input', { name: 'reference', maxlength: 60, value: a.reference || '' })),
    h('label.field', 'Message to the traveller (optional)', h('textarea', { name: 'note', rows: 2, maxlength: 500, placeholder: 'e.g. Bring your printed slip and old passport' })),
    h('button.btn.block', { type: 'submit' }, r.status === 'booked' ? 'Update appointment' : 'Save as booked'));
  bookForm.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(bookForm);
    const body = { appointment: { date: d.date, time: d.time || undefined, place: d.place, reference: d.reference || undefined } };
    if (r.status !== 'booked') body.status = 'booked';
    if (d.note) body.note = d.note;
    try { await patch('/appointments/desk/requests/' + r._id, body); toast('Saved'); ctx.render(); }
    catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });

  const noteForm = h('form.row', { style: 'gap:8px;align-items:flex-end' },
    h('label.field', { style: 'flex:1;margin:0' }, 'Message to the traveller', h('input', { name: 'note', maxlength: 500 })),
    h('button.btn.secondary', { type: 'submit' }, 'Send'));
  noteForm.addEventListener('submit', e => { e.preventDefault(); const n = formData(noteForm).note; if (n) send({ note: n }); });

  // Quotes for the same mobile number, so the agent can attach the service fee quote.
  let quoteBox = null;
  if (ctx.modules.includes('agency') && r.customer && r.customer.phoneNumber) {
    const quotes = (await get('/agency/quotes').catch(() => ({ quotes: [] }))).quotes
      .filter(q => q.customerId && q.customerId.phoneNumber === r.customer.phoneNumber && q.status !== 'cancelled');
    quoteBox = h('div.card', h('h3', 'Quote'),
      quotes.length ? h('label.field', 'Linked quote', h('select', { onchange: e => send({ quoteId: e.target.value || null }) },
        h('option', { value: '' }, 'None'), quotes.map(q => h('option', { value: q._id, selected: String(r.quoteId) === String(q._id) }, `${q.number} (${q.status})`))))
        : h('p.small.muted', 'No quotes for this mobile number yet.'),
      h('a.small', { href: '#/customers?q=' + encodeURIComponent(r.customer.phoneNumber) }, 'Find or add this traveller as a customer'));
  }

  view.append(
    h('a.btn.ghost.sm', { href: '#/requests', style: 'padding-left:0' }, 'All requests'),
    head(r.serviceName, s.authority),
    h('div.split.rev',
      h('div',
        h('div.card',
          h('div.row.between', h('h3', { style: 'margin:0' }, r.client ? r.client.fullName : r.customer ? r.customer.fullName : 'Traveller'), badge(r.status)),
          r.agency ? h('div.notice.info', { style: 'margin:10px 0 0' }, h('b', 'Booked through an agency: '), `${r.agency.name}. Contact ${r.agency.contact}, `,
            h('a', { href: 'tel:' + r.agency.phoneNumber }, r.agency.phoneNumber), '. The agency confirmed it has the client\'s permission.') : null,
          h('dl.kv', { style: 'margin-top:10px' },
            r.client ? [h('dt', 'Client mobile'), h('dd', r.client.phoneNumber ? h('a', { href: 'tel:' + r.client.phoneNumber }, r.client.phoneNumber) : '-'),
              r.client.email ? [h('dt', 'Client email'), h('dd', r.client.email)] : null, r.client.reference ? [h('dt', 'Agency ref'), h('dd', r.client.reference)] : null] : null,
            h('dt', r.agency ? 'Agency mobile' : 'Mobile'), h('dd', r.customer ? h('a', { href: 'tel:' + r.customer.phoneNumber }, r.customer.phoneNumber) : '-'),
            h('dt', 'Location'), h('dd', r.location || 'No preference'),
            h('dt', 'Dates'), h('dd', r.preferredFrom || r.preferredTo ? `${r.preferredFrom || 'now'} to ${r.preferredTo || 'any time'}` : 'Any'),
            h('dt', 'Agent'), h('dd', r.agent ? r.agent.fullName : 'Not assigned'),
            h('dt', 'Received'), h('dd', relTime(r.createdAt))),
          r.notes ? h('div.notice', { style: 'margin-top:12px' }, h('b', 'Traveller says: '), r.notes) : null,
          h('div.row', { style: 'margin-top:12px;flex-wrap:wrap' },
            (NEXT[r.status] || []).map(([st, label]) => h('button.btn.sm' + (st === 'closed' ? '.ghost' : ''), { onclick: () => send({ status: st }) }, label)),
            !r.agent && !['completed', 'cancelled', 'closed'].includes(r.status) ? h('button.btn.sm.secondary', { onclick: () => send({ assignToMe: true }) }, 'Assign to me') : null)),
        h('div.card', h('h3', 'Official system'),
          h('p.small', s.officialFee || ''),
          s.free ? h('div.notice.info', 'The official service is free. Make sure the traveller knows any fee is only for our help.') : null,
          s.bookWith === 'you' ? h('div.notice', 'Bookings must be made on the traveller\'s own profile. Book together with them, for example on a call; never create a profile in their name.') : null,
          h('a.btn.sm.secondary', { href: s.officialUrl, target: '_blank', rel: 'noopener' }, 'Open official portal', icon('external', 'sm')),
          null),
        documentsCard(r._id),
        h('div.card', h('h3', 'History'), h('ul.list', r.history.slice().reverse().map(x => h('li',
          h('div', h('b.small', `${STATUS[x.status] ? STATUS[x.status][1] : x.status} · ${x.by === 'agent' ? 'agent' : x.by === 'app' ? 'automatic' : 'traveller'}`), h('div.small.muted', relTime(x.at)), x.note ? h('div.small', x.note) : null)))),
        !['completed', 'cancelled', 'closed'].includes(r.status) ? noteForm : null)),
      h('div',
        canBook ? h('div.card', h('h3', { style: 'margin-top:0' }, 'Appointment'), bookForm)
          : r.appointment ? h('div.card', h('h3', 'Appointment'), h('p', `${a.date}${a.time ? ' ' + a.time : ''}, ${a.place}${a.reference ? ' (ref ' + a.reference + ')' : ''}`))
            : h('div.card', h('p.small.muted', r.status === 'new' ? 'Start working on the request to record the appointment.' : 'No appointment recorded.')),
        quoteBox)));
}

export const REQUEST_ROUTES = {
  requests: { title: 'Booking requests', render: requests },
  request: { title: 'Booking request', render: request, nav: 'requests' },
};
