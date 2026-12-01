// Desk: hotel and car hire requests. An agent finds options, sends a quote
// from here, and records the hotel or rental confirmation number once booked.
import { get, post, patch } from '../core/api.js';
import { h, icon, toast, empty, formData, relTime, money } from '../core/ui.js';

const STATUS = {
  new: ['warn', 'New'], in_progress: ['brand', 'In progress'], quoted: ['brand', 'Quote sent'], booked: ['ok', 'Booked'],
  completed: ['', 'Done'], cancelled: ['', 'Cancelled'], closed: ['', 'Closed'],
};
const MOVE_LABEL = { in_progress: 'Start working on it', closed: 'Close: nothing suitable', completed: 'Mark as done' };
const badge = s => { const [c, l] = STATUS[s] || ['', s]; return h('span.badge' + (c ? '.' + c : ''), l); };
const head = (title, sub) => h('div.page-head', h('div', h('h1', title), sub ? h('p.muted', sub) : null));
const td = (label, ...c) => h('td', { 'data-label': label }, ...c);
const table = (cols, rows) => h('div.card.table-card', h('table.rows', h('thead', h('tr', cols.map(c => h('th', c)))), h('tbody', rows)));
const who = r => (r.client ? r.client.fullName : r.customer ? r.customer.fullName : 'Traveller');
const today = () => new Date().toISOString().slice(0, 10);
const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

let optionsCache = null;
const options = async () => (optionsCache ||= await get('/stays/options', { auth: false }));

async function list(view, route) {
  const status = STATUS[route.query.status] ? route.query.status : '';
  const kind = ['hotel', 'car'].includes(route.query.kind) ? route.query.kind : '';
  const qs = new URLSearchParams(Object.entries({ status, kind }).filter(([, v]) => v)).toString();
  const d = await get('/stays/desk/requests' + (qs ? '?' + qs : ''));
  const link = (k, s) => '#/stays' + ((x => (x ? '?' + x : ''))(new URLSearchParams(Object.entries({ kind: k, status: s }).filter(([, v]) => v)).toString()));
  const c = d.counts;
  view.append(head('Hotels and car hire', 'Travellers who asked us to find a hotel or a hire car. Answer each one with a quote.'),
    h('div.tabs', [['', 'All'], ['hotel', 'Hotels'], ['car', 'Car hire']].map(([k, l]) => h('a', { href: link(k, status), 'aria-current': k === kind ? 'page' : null }, l))),
    !status ? h('div.stats',
      h('div.stat' + (c.new ? '.alert' : ''), h('b', String(c.new || 0)), h('span', 'New')),
      h('div.stat', h('b', String(c.in_progress || 0)), h('span', 'In progress')),
      h('div.stat', h('b', String(c.quoted || 0)), h('span', 'Quote sent')),
      h('div.stat', h('b', String(c.booked || 0)), h('span', 'Booked'))) : null,
    h('div.chips', { style: 'margin:14px 0' }, [['', 'Any status'], ...Object.entries(STATUS).map(([k, [, l]]) => [k, l])].map(([k, l]) =>
      h('a.chip', { href: link(kind, k), 'aria-pressed': String(k === status), style: 'display:inline-flex;align-items:center;text-decoration:none' }, l))),
    d.requests.length ? table(['Traveller', 'Request', 'Status', 'Agent', 'Updated'], d.requests.map(r => h('tr',
      td('Traveller', h('a', { href: '#/stay?id=' + r._id }, h('b', who(r))), h('div.small.muted', r.agency ? `via ${r.agency.name}` : r.customer ? r.customer.phoneNumber : '')),
      td('Request', h('div', icon(r.kind === 'hotel' ? 'bed' : 'car', 'sm'), ' ', r.kindLabel), h('div.small.muted', r.summary)),
      td('Status', badge(r.status)), td('Agent', r.agent ? r.agent.fullName : '-'), td('Updated', relTime(r.updatedAt)))))
      : h('div.card', empty('route', status || kind ? 'No requests match.' : 'No hotel or car hire requests yet.')));
}

function details(r, opts) {
  if (r.kind === 'hotel') {
    const x = r.hotel;
    return [
      h('dt', 'Where'), h('dd', x.area ? `${x.destination}, ${x.area}` : x.destination),
      h('dt', 'Dates'), h('dd', `${x.checkIn} to ${x.checkOut} (${x.nights} night${x.nights === 1 ? '' : 's'})`),
      h('dt', 'Rooms'), h('dd', `${x.rooms} room${x.rooms === 1 ? '' : 's'}, ${x.adults} adult${x.adults === 1 ? '' : 's'}${x.children ? `, ${x.children} child${x.children === 1 ? '' : 'ren'}` : ''}`),
      h('dt', 'Standard'), h('dd', x.minStars ? `${x.minStars} stars or more` : 'Any'),
      h('dt', 'Must have'), h('dd', x.wants.length ? x.wants.map(w => opts.hotelWants[w] || w).join(', ') : '-'),
    ];
  }
  const x = r.car;
  return [
    h('dt', 'Pick up'), h('dd', `${x.pickupLocation}, ${x.pickupDate} ${x.pickupTime}`),
    h('dt', 'Return'), h('dd', `${x.dropoffLocation || x.pickupLocation}, ${x.returnDate} ${x.returnTime}`),
    h('dt', 'Length'), h('dd', `${x.days} rental day${x.days === 1 ? '' : 's'}`),
    h('dt', 'Car'), h('dd', `${opts.carTypes[x.carType] || x.carType}, ${(opts.transmissions[x.transmission] || x.transmission).toLowerCase()}`),
    h('dt', 'Driver age'), h('dd', String(x.driverAge) + (x.driverAge < 25 || x.driverAge > 70 ? ' (age surcharge likely)' : '')),
    h('dt', 'Extras'), h('dd', x.extras.length ? x.extras.map(e => opts.carExtras[e] || e).join(', ') : '-'),
  ];
}

function quoteForm(r, d, ctx) {
  const err = h('div.notice.danger.hidden');
  const priceLabel = r.kind === 'hotel' ? 'Price for the whole stay' : 'Price for the whole rental';
  const form = h('form.form', { novalidate: true }, err,
    h('label.field', 'Description', h('textarea', { name: 'description', rows: 3, maxlength: 200, required: true }, d.suggestedLine.description.slice(0, 200))),
    h('div.cols',
      h('label.field', priceLabel, h('input', { name: 'price', inputmode: 'decimal', required: true, placeholder: 'e.g. 4500.00' })),
      h('label.field', 'Currency', h('select', { name: 'currency' }, ['ZAR', 'NGN', 'USD', 'EUR', 'GBP'].map(c => h('option', { value: c, selected: c === d.currency }, c))))),
    h('div.cols',
      h('label.field', 'Our service fee (optional)', h('input', { name: 'fee', inputmode: 'decimal', placeholder: 'e.g. 250.00' })),
      h('label.field', 'Valid until', h('input', { name: 'validUntil', type: 'date', min: today(), value: inDays(3) }))),
    h('label.field', 'Note on the quote (optional)', h('textarea', { name: 'notes', rows: 2, maxlength: 2000, placeholder: 'e.g. Free cancellation until 48 hours before check-in. Deposit paid at pick-up.' })),
    d.vatRate ? h('p.small.muted', `VAT of ${Math.round(d.vatRate * 1000) / 10}% is added.`) : null,
    h('div.row', h('button.btn', { type: 'submit', name: 'send' }, 'Send quote'), h('button.btn.secondary', { type: 'button', onclick: () => submit(false) }, 'Save as draft')));
  async function submit(send) {
    err.classList.add('hidden');
    const f = formData(form);
    const lines = [{ description: f.description, unitPrice: f.price }];
    if (f.fee) lines.push({ kind: 'service_fee', description: 'Booking service fee', unitPrice: f.fee });
    try {
      const res = await post(`/stays/desk/requests/${r._id}/quote`, { lines, currency: f.currency, validUntil: f.validUntil || undefined, notes: f.notes || null, send });
      toast(send ? `Quote ${res.quote.number} sent. The traveller sees it in the app.` : `Draft ${res.quote.number} saved`);
      ctx.render();
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
  }
  form.addEventListener('submit', e => { e.preventDefault(); submit(true); });
  return form;
}

async function detail(view, route, ctx) {
  const [d, opts] = await Promise.all([get('/stays/desk/requests/' + encodeURIComponent(route.query.id || '')), options()]);
  const r = d.request;
  const send = async body => { try { await patch('/stays/desk/requests/' + r._id, body); toast('Saved'); ctx.render(); } catch (e) { toast(e.message); } };

  const bookErr = h('div.notice.danger.hidden');
  const bookForm = h('form.form', { novalidate: true }, bookErr,
    h('label.field', r.kind === 'hotel' ? 'Hotel confirmation number' : 'Rental confirmation number', h('input', { name: 'reference', maxlength: 80, required: true, value: r.reference || '' })),
    h('label.field', 'Message to the traveller (optional)', h('textarea', { name: 'note', rows: 2, maxlength: 500, placeholder: r.kind === 'hotel' ? 'e.g. Check-in from 14:00. Bring your passport.' : 'e.g. Desk is in the arrivals hall. Bring your licence and credit card.' })),
    h('button.btn.block', { type: 'submit' }, r.status === 'booked' ? 'Update' : 'Save as booked'));
  bookForm.addEventListener('submit', async e => {
    e.preventDefault();
    const f = formData(bookForm);
    const body = { reference: f.reference };
    if (r.status !== 'booked') body.status = 'booked';
    if (f.note) body.note = f.note;
    try { await patch('/stays/desk/requests/' + r._id, body); toast('Saved'); ctx.render(); } catch (ex) { bookErr.textContent = ex.message; bookErr.classList.remove('hidden'); }
  });

  const noteForm = h('form.row', { style: 'gap:8px;align-items:flex-end' },
    h('label.field', { style: 'flex:1;margin:0' }, 'Message to the traveller', h('input', { name: 'note', maxlength: 500 })),
    h('button.btn.secondary', { type: 'submit' }, 'Send'));
  noteForm.addEventListener('submit', e => { e.preventDefault(); const n = formData(noteForm).note; if (n) send({ note: n }); });

  const q = d.quote;
  const quoteCard = h('div.card', h('h3', { style: 'margin-top:0' }, 'Quote'),
    q ? h('div.notice' + (q.status === 'accepted' ? '.ok' : '.info'), { style: 'margin-bottom:12px' },
      h('b', `${q.number}: ${money(q.totalCents / 100, q.currency)} `), `(${q.status}${q.validUntil && q.status === 'sent' ? ', valid until ' + q.validUntil : ''}) `,
      h('a', { href: '#/quote?id=' + q._id }, 'Open quote')) : null,
    r.canQuote ? [q && ['draft', 'sent'].includes(q.status) ? h('p.small.muted', 'Sending a new quote withdraws the one above.') : null, quoteForm(r, d, ctx)]
      : q ? null : h('p.small.muted', 'This request is closed.'));

  const isOpen = !['completed', 'cancelled', 'closed'].includes(r.status);
  view.append(
    h('a.btn.ghost.sm', { href: '#/stays', style: 'padding-left:0' }, 'All hotel and car requests'),
    head(r.kindLabel + ' request', r.summary),
    h('div.split.rev',
      h('div',
        h('div.card',
          h('div.row.between', h('h3', { style: 'margin:0' }, who(r)), badge(r.status)),
          r.agency ? h('div.notice.info', { style: 'margin:10px 0 0' }, h('b', 'Through an agency: '), `${r.agency.name}. Contact ${r.agency.contact}, `,
            h('a', { href: 'tel:' + r.agency.phoneNumber }, r.agency.phoneNumber), '. The quote goes to the agency.') : null,
          h('dl.kv', { style: 'margin-top:10px' },
            r.client ? [h('dt', 'Client mobile'), h('dd', r.client.phoneNumber ? h('a', { href: 'tel:' + r.client.phoneNumber }, r.client.phoneNumber) : '-')] : null,
            h('dt', r.agency ? 'Agency mobile' : 'Mobile'), h('dd', r.customer ? h('a', { href: 'tel:' + r.customer.phoneNumber }, r.customer.phoneNumber) : '-'),
            details(r, opts),
            h('dt', 'Budget'), h('dd', r.budget ? `${money(r.budget.amountCents / 100, r.budget.currency)} per ${r.budget.per}` : 'Not given'),
            r.reference ? [h('dt', 'Confirmation'), h('dd', h('b', r.reference))] : null,
            h('dt', 'Agent'), h('dd', r.agent ? r.agent.fullName : 'Not assigned'),
            h('dt', 'Received'), h('dd', relTime(r.createdAt))),
          r.notes ? h('div.notice', { style: 'margin-top:12px' }, h('b', 'Traveller says: '), r.notes) : null,
          h('div.row', { style: 'margin-top:12px;flex-wrap:wrap' },
            r.transitions.filter(s => s !== 'booked' && s !== 'in_progress' || (s === 'in_progress' && r.status === 'new')).map(s =>
              h('button.btn.sm' + (s === 'closed' ? '.ghost' : ''), { onclick: () => send({ status: s }) }, MOVE_LABEL[s] || s)),
            r.status === 'quoted' || r.status === 'booked' ? h('button.btn.sm.ghost', { onclick: () => send({ status: 'in_progress' }) }, 'Back to in progress') : null,
            !r.agent && isOpen ? h('button.btn.sm.secondary', { onclick: () => send({ assignToMe: true }) }, 'Assign to me') : null)),
        h('div.card', h('h3', 'History'), h('ul.list', r.history.slice().reverse().map(x => h('li',
          h('div', h('b.small', `${STATUS[x.status] ? STATUS[x.status][1] : x.status} · ${x.by === 'agent' ? 'agent' : x.by === 'app' ? 'automatic' : 'traveller'}`), h('div.small.muted', relTime(x.at)), x.note ? h('div.small', x.note) : null)))),
          isOpen ? noteForm : null)),
      h('div',
        quoteCard,
        ['quoted', 'booked'].includes(r.status) ? h('div.card', h('h3', { style: 'margin-top:0' }, 'Booked'),
          h('p.small.muted', 'Once the traveller has paid and you have booked it, record the confirmation number. The traveller sees it in the app.'), bookForm) : null)));
}

export const STAY_ROUTES = {
  stays: { title: 'Hotels and car hire', render: list },
  stay: { title: 'Hotel or car request', render: detail, nav: 'stays' },
};
