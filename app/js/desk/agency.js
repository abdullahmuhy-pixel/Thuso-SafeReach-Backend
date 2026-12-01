// Agency desk screens: customers, trips, quotes, bookings, reports.
import { get, post, patch, del } from '../core/api.js';
import { h, icon, sheet, toast, empty, formData, relTime, confirmSheet } from '../core/ui.js';

const money = (cents, cur = 'ZAR') => {
  const neg = cents < 0, a = Math.abs(cents);
  return `${neg ? '-' : ''}${cur === 'ZAR' ? 'R' : cur + ' '}${Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${String(a % 100).padStart(2, '0')}`;
};
const KIND = { flight: 'Flight', accommodation: 'Accommodation', car_rental: 'Car hire', appointment_service: 'Appointment service', visa_service: 'Visa application help', document_service: 'Documents and legalisation', insurance: 'Travel insurance', transfer: 'Transfer', activity: 'Activity or tour', service_fee: 'Service fee', discount: 'Discount', other: 'Other' };
const ITEM = { flight: 'Flight', appointment: 'Appointment', stay: 'Stay', transfer: 'Transfer', activity: 'Activity', document: 'Document', note: 'Note' };
const QSTATUS = { draft: ['', 'Draft'], sent: ['brand', 'Sent'], accepted: ['ok', 'Accepted'], declined: ['warn', 'Declined'], cancelled: ['', 'Cancelled'] };
const BSTATUS = { awaiting_payment: ['warn', 'Awaiting payment'], partially_paid: ['brand', 'Part paid'], paid: ['ok', 'Paid'], cancelled: ['', 'Cancelled'] };
const TSTATUS = { planning: ['', 'Planning'], booked: ['ok', 'Booked'], travelling: ['brand', 'Travelling'], completed: ['', 'Completed'], cancelled: ['', 'Cancelled'] };
const METHOD = { eft: 'Bank transfer (EFT)', cash: 'Cash', card_machine: 'Card machine', paystack: 'Online (Paystack)' };
const badge = (map, s) => { const [c, l] = map[s] || ['', s]; return h('span.badge' + (c ? '.' + c : ''), l); };
const custName = c => (c && c.fullName) || 'Customer';

let configCache = null;
const config = () => (configCache ||= get('/agency/config').catch(e => { configCache = null; throw e; }));

function head(title, sub, ...actions) {
  return h('div.page-head', h('div', h('h1', title), sub ? h('p.muted', sub) : null), actions.length ? h('div.row', actions) : null);
}
const td = (label, ...c) => h('td', { 'data-label': label }, ...c);
const table = (cols, rows) => h('div.card.table-card', h('table.rows', h('thead', h('tr', cols.map(c => h('th', c)))), h('tbody', rows)));
const back = (href, label) => h('a.btn.ghost.sm', { href, style: 'padding-left:0' }, label);
const fail = (box, e) => { box.textContent = e.message; box.classList.remove('hidden'); };

// ── Customers ──────────────────────────────────────────────────────────────
function customerForm(c, onSaved) {
  sheet(c ? 'Edit customer' : 'New customer', close => {
    const err = h('div.notice.danger.hidden');
    const v = k => (c && c[k]) || '';
    const form = h('form.form', err,
      h('label.field', 'Full name', h('input', { name: 'fullName', value: v('fullName'), required: true })),
      h('div.cols', h('label.field', 'Mobile', h('input', { name: 'phoneNumber', type: 'tel', value: v('phoneNumber'), placeholder: '+27821234567' })),
        h('label.field', 'Email (needed for online payment)', h('input', { name: 'email', type: 'email', value: v('email') }))),
      h('div.cols', h('label.field', 'Nationality', h('input', { name: 'nationality', value: v('nationality') })),
        h('label.field', 'Passport expiry', h('input', { name: 'passportExpiry', type: 'date', value: v('passportExpiry') }))),
      h('label.field', 'Notes', h('textarea', { name: 'notes', value: v('notes') })),
      h('button.btn.block', { type: 'submit' }, 'Save'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      for (const k of Object.keys(d)) if (d[k] === '') d[k] = c ? null : undefined;
      if (c) d.fullName = d.fullName || c.fullName;
      try {
        const r = c ? await patch(`/agency/customers/${c._id}`, d) : await post('/agency/customers', d);
        close(); toast('Saved'); onSaved(r.customer);
      } catch (ex) { fail(err, ex); }
    });
    return form;
  });
}

async function customers(view, route, ctx) {
  const q = route.query.q || '';
  const { customers: list } = await get('/agency/customers' + (q ? '?q=' + encodeURIComponent(q) : ''));
  const search = h('input', { type: 'search', value: q, placeholder: 'Search name, mobile or email', 'aria-label': 'Search customers' });
  const go = () => { location.hash = '#/customers' + (search.value ? '?q=' + encodeURIComponent(search.value) : ''); };
  search.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  view.append(head('Customers', 'Everyone you plan and book travel for.', h('button.btn', { onclick: () => customerForm(null, c => { location.hash = '#/customer?id=' + c._id; }) }, icon('plus', 'sm'), 'New customer')),
    h('div.toolbar', search, h('button.btn.secondary', { onclick: go }, icon('search', 'sm'), 'Search')),
    list.length ? table(['Name', 'Contact', 'App account', 'Passport expiry', ''], list.map(c => {
      const soon = c.passportExpiry && c.passportExpiry < new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);
      return h('tr', td('Name', h('a', { href: '#/customer?id=' + c._id }, h('b', c.fullName))), td('Contact', c.phoneNumber || '', c.email ? h('div.small.muted', c.email) : null),
        td('App account', c.userId ? h('span.badge.ok', 'Linked') : h('span.badge', 'Not linked')),
        td('Passport expiry', c.passportExpiry ? h('span' + (soon ? '.badge.warn' : ''), c.passportExpiry) : '-'),
        td('', h('a.btn.sm.secondary', { href: '#/customer?id=' + c._id }, 'Open')));
    })) : h('div.card', empty('users', q ? 'No customers match.' : 'No customers yet. Add your first one.')));
}

async function customer(view, route, ctx) {
  const r = await get('/agency/customers/' + route.query.id);
  const c = r.customer;
  const rerender = () => ctx.render();
  const linkBox = c.userId ? h('p', h('span.badge.ok', 'App account linked'), ' They see their trips, quotes and bookings in the traveller app.',
    h('button.btn.sm.ghost', { onclick: async () => { if (await confirmSheet('Unlink app account', 'They will no longer see this customer record in the app.', 'Unlink')) { await patch(`/agency/customers/${c._id}`, { unlinkAccount: true }); rerender(); } } }, 'Unlink'))
    : r.suggestedAccount ? h('div.notice.info', `A traveller account with this mobile number exists: ${r.suggestedAccount.fullName}, created ${new Date(r.suggestedAccount.createdAt).toLocaleDateString()}. Link it only after confirming it is really them.`,
      h('div', { style: 'margin-top:8px' }, h('button.btn.sm', { onclick: async () => { await patch(`/agency/customers/${c._id}`, { linkAccount: true }); toast('Linked'); rerender(); } }, 'Link account')))
      : h('p.small.muted', 'No app account with this mobile number. Ask them to sign up in the traveller app with the same number, then link it here.');
  view.append(back('#/customers', 'Back to customers'),
    head(c.fullName, [c.phoneNumber, c.email, c.nationality].filter(Boolean).join(' · '),
      h('button.btn.secondary', { onclick: () => customerForm(c, rerender) }, 'Edit'),
      h('button.btn.secondary', { onclick: () => tripForm(c, t => { location.hash = '#/trip?id=' + t._id; }) }, icon('plus', 'sm'), 'Trip'),
      h('a.btn', { href: `#/quote-new?customer=${c._id}` }, icon('plus', 'sm'), 'Quote')),
    h('div.card', linkBox, c.passportExpiry ? h('p.small', 'Passport expires ', h('b', c.passportExpiry)) : null, c.notes ? h('p.small', c.notes) : null),
    h('h2', { style: 'margin-top:20px' }, 'Trips'),
    r.trips.length ? table(['Trip', 'Dates', 'Status'], r.trips.map(t => h('tr', td('Trip', h('a', { href: '#/trip?id=' + t._id }, h('b', t.title)), t.destination ? h('div.small.muted', t.destination) : null),
      td('Dates', [t.startDate, t.endDate].filter(Boolean).join(' to ') || '-'), td('Status', badge(TSTATUS, t.status))))) : h('div.card', h('p.muted', { style: 'margin:0' }, 'No trips yet.')),
    h('h2', { style: 'margin-top:20px' }, 'Quotes'),
    r.quotes.length ? table(['Quote', 'Total', 'Status', 'Valid until'], r.quotes.map(q => h('tr', td('Quote', h('a', { href: '#/quote?id=' + q._id }, h('b', q.number))),
      td('Total', money(q.totalCents, q.currency)), td('Status', badge(QSTATUS, q.status)), td('Valid until', q.validUntil || '-')))) : h('div.card', h('p.muted', { style: 'margin:0' }, 'No quotes yet.')),
    h('h2', { style: 'margin-top:20px' }, 'Bookings'),
    r.bookings.length ? bookingTable(r.bookings) : h('div.card', h('p.muted', { style: 'margin:0' }, 'No bookings yet.')));
}

// ── Trips ──────────────────────────────────────────────────────────────────
function tripForm(c, onSaved, t = null) {
  sheet(t ? 'Edit trip' : `New trip for ${custName(c)}`, close => {
    const err = h('div.notice.danger.hidden');
    const v = k => (t && t[k]) || '';
    const form = h('form.form', err,
      h('label.field', 'Trip name', h('input', { name: 'title', value: v('title'), required: true, placeholder: 'e.g. Madrid residency trip' })),
      h('div.cols', h('label.field', 'Destination', h('input', { name: 'destination', value: v('destination') })),
        h('label.field', 'Country code', h('input', { name: 'countryCode', value: v('countryCode'), maxlength: 2, placeholder: 'ES' }))),
      h('div.cols', h('label.field', 'From', h('input', { name: 'startDate', type: 'date', value: v('startDate') })), h('label.field', 'To', h('input', { name: 'endDate', type: 'date', value: v('endDate') }))),
      t ? h('label.field', 'Status', h('select', { name: 'status' }, Object.entries(TSTATUS).map(([k, [, l]]) => h('option', { value: k, selected: k === t.status }, l)))) : null,
      h('label.field', 'Notes', h('textarea', { name: 'notes', value: v('notes') })),
      h('button.btn.block', { type: 'submit' }, 'Save trip'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      d.countryCode = d.countryCode ? d.countryCode.toUpperCase() : null;
      for (const k of ['destination', 'startDate', 'endDate', 'notes']) if (!d[k]) d[k] = null;
      try {
        const r = t ? await patch('/agency/trips/' + t._id, d) : await post('/agency/trips', { ...d, customerId: c._id });
        close(); toast('Trip saved'); onSaved(r.trip);
      } catch (ex) { fail(err, ex); }
    });
    return form;
  });
}

async function trips(view, route) {
  const status = route.query.status || '';
  const { trips: list } = await get('/agency/trips' + (status ? '?status=' + status : ''));
  view.append(head('Trips', 'Itineraries for your customers. Linked customers see them in the app.'),
    h('div.tabs', [['', 'All'], ...Object.entries(TSTATUS).map(([k, [, l]]) => [k, l])].map(([k, l]) => h('a', { href: '#/trips' + (k ? '?status=' + k : ''), 'aria-current': k === status ? 'page' : null }, l))),
    list.length ? table(['Trip', 'Customer', 'Dates', 'Items', 'Status'], list.map(t => h('tr',
      td('Trip', h('a', { href: '#/trip?id=' + t._id }, h('b', t.title)), t.destination ? h('div.small.muted', t.destination) : null),
      td('Customer', custName(t.customerId)), td('Dates', [t.startDate, t.endDate].filter(Boolean).join(' to ') || '-'),
      td('Items', String((t.items || []).length)), td('Status', badge(TSTATUS, t.status))))) : h('div.card', empty('calendar', 'No trips here. Create one from a customer.')));
}

async function trip(view, route, ctx) {
  const { trip: t } = await get('/agency/trips/' + route.query.id);
  const cfg = await config();
  const err = h('div.notice.danger.hidden');
  const form = h('form.form', err,
    h('div.cols', h('label.field', 'Type', h('select', { name: 'kind' }, cfg.itemKinds.map(k => h('option', { value: k }, ITEM[k] || k)))),
      h('label.field', 'Title', h('input', { name: 'title', required: true, placeholder: 'e.g. KQ761 Johannesburg to Nairobi' }))),
    h('div.cols', h('label.field', 'Date', h('input', { name: 'date', type: 'date' })), h('label.field', 'Time', h('input', { name: 'time', type: 'time' }))),
    h('div.cols', h('label.field', 'Booking reference', h('input', { name: 'reference', maxlength: 80 })), h('label.field', 'Details', h('input', { name: 'details', maxlength: 1000 }))),
    h('button.btn', { type: 'submit', style: 'justify-self:start' }, icon('plus', 'sm'), 'Add to itinerary'));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(form);
    for (const k of ['date', 'time', 'reference', 'details']) if (!d[k]) delete d[k];
    try { await post(`/agency/trips/${t._id}/items`, d); toast('Added'); ctx.render(); } catch (ex) { fail(err, ex); }
  });
  const items = [...(t.items || [])].sort((a, b) => `${a.date || '9'}${a.time || ''}`.localeCompare(`${b.date || '9'}${b.time || ''}`));
  view.append(back('#/trips', 'Back to trips'),
    head(t.title, `${custName(t.customerId)}${t.destination ? ' · ' + t.destination : ''}${t.startDate ? ' · ' + [t.startDate, t.endDate].filter(Boolean).join(' to ') : ''}`,
      badge(TSTATUS, t.status), h('button.btn.secondary', { onclick: () => tripForm(t.customerId, () => ctx.render(), t) }, 'Edit'),
      h('a.btn', { href: `#/quote-new?customer=${t.customerId._id}&trip=${t._id}` }, icon('plus', 'sm'), 'Quote')),
    h('div.split',
      h('div.card.sticky', h('h2', 'Add to itinerary'), form),
      h('div', items.length ? h('div.card', h('ul.list', items.map(i => h('li', h('div.row.between',
        h('div', h('span.badge.brand', ITEM[i.kind] || i.kind), ' ', h('b', i.title), h('div.small.muted', [i.date, i.time, i.reference ? 'Ref ' + i.reference : null].filter(Boolean).join(' · ')), i.details ? h('div.small', i.details) : null),
        h('button.btn.sm.ghost', { 'aria-label': 'Remove', onclick: async () => { await del(`/agency/trips/${t._id}/items/${i._id}`); ctx.render(); } }, icon('x', 'sm')))))))
        : h('div.card', empty('calendar', 'No itinerary items yet.')),
      t.notes ? h('div.card', h('p', { style: 'margin:0' }, t.notes)) : null)));
}

// ── Quotes ─────────────────────────────────────────────────────────────────
async function quotes(view, route) {
  const status = route.query.status || '';
  const { quotes: list } = await get('/agency/quotes' + (status ? '?status=' + status : ''));
  view.append(head('Quotes', 'Price a trip, send it, and the customer accepts in the app.'),
    h('div.tabs', [['', 'All'], ...Object.entries(QSTATUS).map(([k, [, l]]) => [k, l])].map(([k, l]) => h('a', { href: '#/quotes' + (k ? '?status=' + k : ''), 'aria-current': k === status ? 'page' : null }, l))),
    list.length ? table(['Quote', 'Customer', 'Total', 'Status', 'Valid until', 'Created'], list.map(q => h('tr',
      td('Quote', h('a', { href: '#/quote?id=' + q._id }, h('b', q.number))), td('Customer', custName(q.customerId)), td('Total', money(q.totalCents, q.currency)),
      td('Status', badge(QSTATUS, q.status)), td('Valid until', q.validUntil || '-'), td('Created', relTime(q.createdAt))))) : h('div.card', empty('file', 'No quotes here. Create one from a customer.')));
}

// Quote builder (new or editing a draft).
async function quoteEditor(view, route, ctx) {
  const cfg = await config();
  const existing = route.query.id ? (await get('/agency/quotes/' + route.query.id)).quote : null;
  const customerId = existing ? existing.customerId._id : route.query.customer;
  const { customer: c } = await get('/agency/customers/' + customerId);
  const linesBox = h('div.form');
  const totalsBox = h('div.card.tight');
  const err = h('div.notice.danger.hidden');
  const currency = h('select', { name: 'currency' }, cfg.currencies.map(x => h('option', { value: x, selected: x === (existing ? existing.currency : cfg.currency) }, x)));
  const vat = h('input', { type: 'number', step: '0.5', min: 0, max: 25, value: Math.round((existing ? existing.vatRate : cfg.vatRate) * 1000) / 10 });
  const validUntil = h('input', { type: 'date', value: existing && existing.validUntil ? existing.validUntil : '' });
  const notes = h('textarea', { value: existing && existing.notes ? existing.notes : '', placeholder: 'Terms, what is included, payment deadline' });

  const lineRow = (l = {}) => {
    const row = h('div.card.tight.line', h('div.cols.four',
      h('label.field', 'Type', h('select', { name: 'kind' }, cfg.lineKinds.map(k => h('option', { value: k, selected: k === (l.kind || 'flight') }, KIND[k] || k)))),
      h('label.field', 'Description', h('input', { name: 'description', value: l.description || '', required: true })),
      h('label.field', 'Quantity', h('input', { name: 'quantity', type: 'number', min: 1, max: 99, value: l.quantity || 1 })),
      h('label.field', 'Unit price', h('input', { name: 'unitPrice', inputmode: 'decimal', value: l.unitPriceCents !== undefined ? (l.unitPriceCents / 100).toFixed(2) : '', placeholder: '0.00' }))),
    h('button.btn.sm.ghost', { type: 'button', onclick: () => { row.remove(); recalc(); } }, icon('x', 'sm'), 'Remove line'));
    row.addEventListener('input', recalc);
    return row;
  };
  const readLines = () => [...linesBox.querySelectorAll('.line')].map(r => ({
    kind: r.querySelector('[name=kind]').value, description: r.querySelector('[name=description]').value.trim(),
    quantity: Number(r.querySelector('[name=quantity]').value || 1), unitPrice: r.querySelector('[name=unitPrice]').value.trim() || '0',
  }));
  // Preview only; the server recalculates every total in cents.
  function recalc() {
    const cents = v => { const n = Math.round(parseFloat(String(v).replace(/\s/g, '').replace(',', '.')) * 100); return Number.isFinite(n) ? n : 0; };
    const sub = readLines().reduce((s, l) => s + l.quantity * cents(l.unitPrice), 0);
    const v = Math.round(sub * (Number(vat.value) || 0) / 100);
    totalsBox.replaceChildren(h('dl.kv', h('dt', 'Subtotal'), h('dd', money(sub, currency.value)), h('dt', `VAT ${vat.value || 0}%`), h('dd', money(v, currency.value)),
      h('dt', 'Total'), h('dd', h('b', money(sub + v, currency.value)))));
  }
  (existing ? existing.lines : [{}]).forEach(l => linesBox.append(lineRow(l)));
  [currency, vat].forEach(x => x.addEventListener('input', recalc));
  recalc();

  const save = async andSend => {
    const body = { currency: currency.value, vatRate: (Number(vat.value) || 0) / 100, lines: readLines(), notes: notes.value || null };
    if (validUntil.value) body.validUntil = validUntil.value;
    try {
      let q;
      if (existing) q = (await patch('/agency/quotes/' + existing._id, body)).quote;
      else q = (await post('/agency/quotes', { ...body, customerId, tripId: route.query.trip || undefined })).quote;
      if (andSend) {
        const s = await post(`/agency/quotes/${q._id}/send`);
        toast(s.visibleInApp ? 'Sent. The customer can accept it in the app.' : 'Marked as sent. Their app account is not linked, so share it another way.', 5000);
      } else toast('Draft saved');
      location.hash = '#/quote?id=' + q._id;
    } catch (ex) { fail(err, ex); err.scrollIntoView({ block: 'center' }); }
  };

  view.append(back(existing ? '#/quote?id=' + existing._id : '#/customer?id=' + customerId, 'Back'),
    head(existing ? `Edit ${existing.number}` : 'New quote', `For ${c.fullName}`),
    err,
    h('div.split.rev',
      h('div', linesBox, h('button.btn.secondary', { type: 'button', style: 'margin-top:12px', onclick: () => { linesBox.append(lineRow({ kind: 'service_fee' })); recalc(); } }, icon('plus', 'sm'), 'Add line')),
      h('div.form.sticky', h('div.card', h('h2', 'Totals'), totalsBox,
        h('div.form', { style: 'margin-top:12px' }, h('div.cols', h('label.field', 'Currency', currency), h('label.field', 'VAT %', vat)),
          h('label.field', 'Valid until (default 7 days after sending)', validUntil), h('label.field', 'Notes for the customer', notes),
          h('button.btn.secondary.block', { onclick: () => save(false) }, 'Save draft'),
          h('button.btn.block', { onclick: () => save(true) }, 'Save and send'))))));
}

async function quote(view, route, ctx) {
  const { quote: q } = await get('/agency/quotes/' + route.query.id);
  const actions = [];
  if (q.status === 'draft') {
    actions.push(h('a.btn.secondary', { href: '#/quote-new?id=' + q._id }, 'Edit'),
      h('button.btn', { onclick: async () => { const s = await post(`/agency/quotes/${q._id}/send`); toast(s.visibleInApp ? 'Sent to the customer\'s app' : 'Marked as sent'); ctx.render(); } }, 'Send'));
  }
  if (['draft', 'sent'].includes(q.status)) actions.push(h('button.btn.secondary', { onclick: async () => { if (await confirmSheet('Cancel quote', `Cancel ${q.number}?`, 'Cancel quote', { danger: true })) { await post(`/agency/quotes/${q._id}/cancel`); ctx.render(); } } }, 'Cancel quote'));
  if (q.bookingId) actions.push(h('a.btn', { href: '#/booking?id=' + q.bookingId }, 'Open booking'));
  actions.push(h('button.btn.secondary', { onclick: () => window.print() }, 'Print'));
  view.append(back('#/quotes', 'Back to quotes'), head(q.number, `${custName(q.customerId)} · ${q.currency}`, badge(QSTATUS, q.status), ...actions),
    table(['Item', 'Type', 'Qty', 'Unit price', 'Amount'], q.lines.map(l => h('tr', td('Item', l.description), td('Type', KIND[l.kind] || l.kind), td('Qty', String(l.quantity)),
      td('Unit price', money(l.unitPriceCents, q.currency)), td('Amount', money(l.totalCents, q.currency))))),
    h('div.card', { style: 'margin-top:12px;max-width:420px;margin-left:auto' }, h('dl.kv', h('dt', 'Subtotal'), h('dd', money(q.subtotalCents, q.currency)),
      h('dt', `VAT ${Math.round(q.vatRate * 1000) / 10}%`), h('dd', money(q.vatCents, q.currency)), h('dt', 'Total'), h('dd', h('b', money(q.totalCents, q.currency))),
      q.validUntil ? [h('dt', 'Valid until'), h('dd', q.validUntil)] : null)),
    q.notes ? h('div.card', h('p', { style: 'margin:0;white-space:pre-wrap' }, q.notes)) : null);
}

// ── Bookings ───────────────────────────────────────────────────────────────
function bookingTable(list) {
  return table(['Booking', 'Customer', 'Total', 'Paid', 'Balance', 'Status'], list.map(b => h('tr',
    td('Booking', h('a', { href: '#/booking?id=' + b._id }, h('b', b.number))), td('Customer', custName(b.customerId)),
    td('Total', money(b.totalCents, b.currency)), td('Paid', money(b.paidCents, b.currency)), td('Balance', money(b.balanceCents, b.currency)), td('Status', badge(BSTATUS, b.status)))));
}

async function bookings(view, route) {
  const status = route.query.status || '';
  const { bookings: list } = await get('/agency/bookings' + (status ? '?status=' + status : ''));
  view.append(head('Bookings', 'Accepted quotes and the money received.'),
    h('div.tabs', [['', 'All'], ...Object.entries(BSTATUS).map(([k, [, l]]) => [k, l])].map(([k, l]) => h('a', { href: '#/bookings' + (k ? '?status=' + k : ''), 'aria-current': k === status ? 'page' : null }, l))),
    list.length ? bookingTable(list) : h('div.card', empty('file', 'No bookings here.')));
}

async function booking(view, route, ctx) {
  const { booking: b } = await get('/agency/bookings/' + route.query.id);
  const record = () => sheet('Record a payment', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err,
      h('label.field', 'Method', h('select', { name: 'method' }, ['eft', 'cash', 'card_machine'].map(m => h('option', { value: m }, METHOD[m])))),
      h('label.field', `Amount (${b.currency}, up to ${money(b.balanceCents, b.currency)})`, h('input', { name: 'amount', inputmode: 'decimal', value: (b.balanceCents / 100).toFixed(2) })),
      h('label.field', 'Reference (bank reference or receipt number)', h('input', { name: 'reference', maxlength: 80 })),
      h('button.btn.block', { type: 'submit' }, 'Record payment'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      if (!d.reference) delete d.reference;
      try { await post(`/agency/bookings/${b._id}/payments`, d); close(); toast('Payment recorded'); ctx.render(); } catch (ex) { fail(err, ex); }
    });
    return form;
  });
  view.append(back('#/bookings', 'Back to bookings'),
    head(b.number, `${custName(b.customerId)}${b.customerId && b.customerId.phoneNumber ? ' · ' + b.customerId.phoneNumber : ''}`, badge(BSTATUS, b.status),
      b.status !== 'cancelled' && b.balanceCents > 0 ? h('button.btn', { onclick: record }, icon('plus', 'sm'), 'Record payment') : null,
      b.quoteId ? h('a.btn.secondary', { href: '#/quote?id=' + b.quoteId }, 'Quote') : null,
      b.status !== 'cancelled' && b.paidCents === 0 ? h('button.btn.secondary', { onclick: async () => { if (await confirmSheet('Cancel booking', `Cancel ${b.number}?`, 'Cancel booking', { danger: true })) { try { await post(`/agency/bookings/${b._id}/cancel`); ctx.render(); } catch (e) { toast(e.message); } } } }, 'Cancel') : null),
    h('div.stats',
      h('div.stat', h('b', money(b.totalCents, b.currency)), h('span', 'Total')),
      h('div.stat', h('b', money(b.paidCents, b.currency)), h('span', 'Paid')),
      h('div.stat' + (b.balanceCents && b.status !== 'cancelled' ? '.alert' : ''), h('b', money(b.balanceCents, b.currency)), h('span', 'Balance')),
      h('div.stat', h('b', String((b.payments || []).filter(p => p.status === 'success').length)), h('span', 'Payments'))),
    (b.payments || []).length ? table(['When', 'Method', 'Amount', 'Reference', 'Status'], b.payments.slice().reverse().map(p => h('tr',
      td('When', new Date(p.at).toLocaleString()), td('Method', METHOD[p.method] || p.method), td('Amount', money(p.amountCents, b.currency)), td('Reference', p.reference || '-'),
      td('Status', p.status === 'success' ? h('span.badge.ok', 'Received') : p.status === 'pending' ? h('span.badge', 'Started online, not completed') : h('span.badge.warn', 'Failed')))))
      : h('div.card', empty('file', 'No payments yet.')));
}

// ── Reports ────────────────────────────────────────────────────────────────
async function reports(view, route) {
  const qs = new URLSearchParams(Object.entries({ from: route.query.from, to: route.query.to }).filter(([, v]) => v));
  const r = await get('/agency/reports' + (qs.toString() ? '?' + qs : ''));
  const from = h('input', { type: 'date', value: r.from }), to = h('input', { type: 'date', value: r.to });
  view.append(head('Reports', `${r.from} to ${r.to}`),
    h('div.toolbar', h('label.field', 'From', from), h('label.field', 'To', to), h('button.btn.secondary', { style: 'align-self:end', onclick: () => { location.hash = `#/reports?from=${from.value}&to=${to.value}`; } }, 'Show')),
    h('div.stats',
      h('div.stat', h('b', String(r.quotes.created)), h('span', 'Quotes created')),
      h('div.stat', h('b', String(r.quotes.sent)), h('span', 'Quotes sent')),
      h('div.stat', h('b', r.quotes.acceptanceRate === null ? '-' : r.quotes.acceptanceRate + '%'), h('span', 'Accepted')),
      h('div.stat', h('b', String(r.bookings.count)), h('span', 'Bookings'))),
    Object.keys(r.byCurrency).length ? h('div', Object.entries(r.byCurrency).map(([cur, x]) => h('div.card',
      h('h2', cur), h('div.stats', h('div.stat', h('b', money(x.bookedCents, cur)), h('span', 'Booked')), h('div.stat', h('b', money(x.paidCents, cur)), h('span', 'Received')),
        h('div.stat' + (x.outstandingCents ? '.alert' : ''), h('b', money(x.outstandingCents, cur)), h('span', 'Outstanding'))),
      Object.keys(x.byKind).length ? h('dl.kv', Object.entries(x.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => [h('dt', KIND[k] || k), h('dd', money(v, cur))])) : null)))
      : h('div.card', empty('file', 'No bookings in this period.')),
    h('h2', { style: 'margin-top:20px' }, 'Passports expiring within 6 months'),
    r.passportsExpiring.length ? table(['Customer', 'Expires'], r.passportsExpiring.map(c => h('tr', td('Customer', h('a', { href: '#/customer?id=' + c._id }, c.fullName)), td('Expires', c.passportExpiry))))
      : h('div.card', h('p.muted', { style: 'margin:0' }, 'None.')));
}

export const AGENCY_ROUTES = {
  customers: { title: 'Customers', render: customers },
  customer: { title: 'Customer', render: customer, nav: 'customers' },
  trips: { title: 'Trips', render: trips },
  trip: { title: 'Trip', render: trip, nav: 'trips' },
  quotes: { title: 'Quotes', render: quotes },
  'quote-new': { title: 'Quote', render: quoteEditor, nav: 'quotes' },
  quote: { title: 'Quote', render: quote, nav: 'quotes' },
  bookings: { title: 'Bookings', render: bookings },
  booking: { title: 'Booking', render: booking, nav: 'bookings' },
  reports: { title: 'Reports', render: reports },
};

