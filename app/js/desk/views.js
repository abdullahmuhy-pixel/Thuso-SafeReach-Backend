// Agency desk screens. Lists render as tables on wide screens and as stacked
// rows on phones (see .rows in app.css).
import { get, post, patch, put, session } from '../core/api.js';
import { store } from '../core/store.js';
import { pushControl, disablePush } from '../core/push.js';
import { h, icon, sheet, toast, empty, errorBox, formData, relTime, confirmSheet } from '../core/ui.js';

const SOURCE = { manual: 'SOS button', shake: 'Shake to SOS', checkin_timeout: 'Missed check-in' };
const INCIDENT = { theft: 'Theft', assault: 'Assault', accident: 'Accident', fire: 'Fire', medical: 'Medical', checkin: 'Missed check-in', other: 'Other' };
const name = u => (u && u.fullName) || 'Unknown traveller';
const phone = u => (u && u.phoneNumber) || '';
const osm = (lat, lng) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

function head(title, sub, ...actions) {
  return h('div.page-head', h('div', h('h1', title), sub ? h('p.muted', sub) : null), actions.length ? h('div.row', actions) : null);
}
function table(cols, rows) {
  return h('div.card.table-card', h('table.rows',
    h('thead', h('tr', cols.map(c => h('th', c)))),
    h('tbody', rows)));
}
const td = (label, ...content) => h('td', { 'data-label': label }, ...content);

// ── Live ────────────────────────────────────────────────────────────────────
function sosCard(a, ctx) {
  const resolve = async () => {
    if (!await confirmSheet('Resolve SOS', `Mark ${name(a.userId)}'s alert as resolved? Only do this once they are safe or handed to emergency services.`, 'Resolve')) return;
    try { await patch(`/sos/${a._id}/resolve`); toast('Resolved'); ctx.render(); } catch (e) { toast(e.message); }
  };
  const fresh = Date.now() - new Date(a.triggeredAt) < 60000;
  return h('div.card.sos-card' + (fresh ? '.flash' : ''),
    h('div.row.between', h('h3', { style: 'margin:0' }, name(a.userId)), h('span.badge.danger', SOURCE[a.triggerSource] || 'SOS')),
    h('p.small.muted', `Raised ${relTime(a.triggeredAt)} · ${new Date(a.triggeredAt).toLocaleTimeString()}`),
    h('div.row',
      phone(a.userId) ? h('a.btn.sm', { href: 'tel:' + phone(a.userId) }, icon('phone', 'sm'), 'Call ' + phone(a.userId)) : null,
      a.lat != null ? h('a.btn.sm.secondary', { href: osm(a.lat, a.lng), target: '_blank', rel: 'noopener' }, icon('pin', 'sm'), 'Location') : h('span.small.muted', 'No location shared'),
      h('button.btn.sm.secondary', { onclick: resolve }, icon('check', 'sm'), 'Resolve')));
}

async function live(view, route, ctx) {
  const notifyBtn = 'Notification' in window && Notification.permission === 'default'
    ? h('button.btn.sm.secondary', { onclick: async () => { await Notification.requestPermission(); ctx.render(); } }, icon('bell', 'sm'), 'Turn on desktop alerts') : null;
  const d = await get('/coordinator/dashboard');
  let appt = null;
  if (ctx.modules.includes('appointments')) appt = await get('/appointments/desk').catch(() => null);
  const scope = d.scope.all ? 'All branches' : d.scope.branch ? `${d.scope.branch.branchName}, ${d.scope.branch.region}` : 'Unassigned travellers';
  const now = Date.now();
  const running = d.recentCheckIns.filter(c => c.status === 'active');
  const escalatedToday = d.recentCheckIns.filter(c => c.status === 'escalated' && now - new Date(c.updatedAt || c.expiresAt) < 86400000);
  const unreviewed = d.recentIncidents.filter(i => !i.reviewedBy);

  view.append(head('Live', scope, notifyBtn),
    h('div.stats',
      h('div.stat' + (d.activeAlerts.length ? '.alert' : ''), h('b', String(d.activeAlerts.length)), h('span', 'Active SOS')),
      h('div.stat', h('b', String(running.length)), h('span', 'Check-ins running')),
      h('div.stat' + (escalatedToday.length ? '.alert' : ''), h('b', String(escalatedToday.length)), h('span', 'Missed check-ins, 24 h')),
      h('div.stat', h('b', String(unreviewed.length)), h('span', 'Incidents to review'))));

  view.append(h('h2', 'SOS alerts'),
    d.activeAlerts.length ? h('div.grid.two', d.activeAlerts.map(a => sosCard(a, ctx))) : h('div.card', empty('check', 'No active SOS alerts.')));

  const ciRows = running.slice(0, 8).map(c => {
    const left = Math.round((new Date(c.expiresAt) - now) / 60000);
    return h('tr', td('Traveller', h('b', name(c.userId)), h('div.small.muted', phone(c.userId))), td('Going to', c.destination || '-'),
      td('Due', left >= 0 ? `in ${left} min` : h('span.badge.danger', `${-left} min overdue`)));
  });
  const incRows = unreviewed.slice(0, 6).map(i => h('tr',
    td('Type', h('span.badge' + (i.severity === 'high' ? '.danger' : ''), INCIDENT[i.type] || i.type)),
    td('Traveller', name(i.userId)), td('What happened', i.description), td('When', relTime(i.reportedAt)),
    td('', h('button.btn.sm.secondary', { onclick: () => review(i, ctx) }, 'Mark reviewed'))));

  view.append(h('div.split', { style: 'margin-top:24px;grid-template-columns:1fr' },
    h('div', h('div.row.between', h('h2', 'Check-ins running'), h('a.small', { href: '#/checkins' }, 'All check-ins')),
      ciRows.length ? table(['Traveller', 'Going to', 'Due'], ciRows) : h('div.card', h('p.muted', { style: 'margin:0' }, 'No check-ins running.'))),
    h('div', h('div.row.between', h('h2', 'Incidents to review'), h('a.small', { href: '#/incidents' }, 'All incidents')),
      incRows.length ? table(['Type', 'Traveller', 'What happened', 'When', ''], incRows) : h('div.card', h('p.muted', { style: 'margin:0' }, 'Nothing to review.')))));

  if (appt) {
    view.append(h('div', { style: 'margin-top:24px' }, h('div.row.between', h('h2', 'Appointment alerts'), h('a.small', { href: '#/appointments' }, 'Open')),
      h('div.card', h('div.row',
        h('span.badge' + (appt.worker.connected ? '.ok' : '.warn'), appt.worker.connected ? 'Checker connected' : 'Checker not connected'),
        h('span', `${appt.summary.active} active · `, h('b', `${appt.summary.withOpenSlots} with open slots`))))));
  }
}

async function review(i, ctx) {
  try { await patch(`/incidents/${i._id}/review`); toast('Marked reviewed'); ctx.render(); } catch (e) { toast(e.message); }
}

// ── Check-ins ───────────────────────────────────────────────────────────────
async function checkins(view, route) {
  const status = ['active', 'safe', 'escalated'].includes(route.query.status) ? route.query.status : '';
  const r = await get('/coordinator/checkins' + (status ? `?status=${status}` : ''));
  const BADGE = { active: ['brand', 'Running'], safe: ['ok', 'Safe'], escalated: ['danger', 'Escalated'] };
  view.append(head('Check-ins', 'Every timer travellers started, and how it ended.'),
    h('div.tabs', [['', 'All'], ['active', 'Running'], ['escalated', 'Escalated'], ['safe', 'Safe']].map(([v, l]) =>
      h('a', { href: '#/checkins' + (v ? '?status=' + v : ''), 'aria-current': v === status ? 'page' : null }, l))),
    r.checkIns.length ? table(['Traveller', 'Going to', 'Started', 'Length', 'Status', 'Last location'], r.checkIns.map(c => {
      const b = BADGE[c.status] || ['', c.status];
      return h('tr', td('Traveller', h('b', name(c.userId)), h('div.small.muted', phone(c.userId))), td('Going to', c.destination || '-'),
        td('Started', new Date(c.startTime || c.createdAt).toLocaleString()), td('Length', `${c.durationMinutes} min`),
        td('Status', h('span.badge.' + b[0], b[1])),
        td('Last location', c.lastLat != null ? h('a', { href: osm(c.lastLat, c.lastLng), target: '_blank', rel: 'noopener' }, relTime(c.lastLocationAt || c.updatedAt)) : '-'));
    })) : h('div.card', empty('clock', 'No check-ins here.')));
}

// ── Incidents ───────────────────────────────────────────────────────────────
async function incidents(view, route, ctx) {
  const list = await get('/incidents');
  const show = route.query.show === 'all' ? list : list.filter(i => !i.reviewedBy);
  view.append(head('Incidents', 'Reports from travellers and missed check-ins.'),
    h('div.tabs', [['', 'To review'], ['all', 'All']].map(([v, l]) => h('a', { href: '#/incidents' + (v ? '?show=' + v : ''), 'aria-current': (route.query.show || '') === v ? 'page' : null }, l))),
    show.length ? table(['Type', 'Severity', 'Traveller', 'What happened', 'Where', 'When', ''], show.map(i => h('tr',
      td('Type', INCIDENT[i.type] || i.type), td('Severity', h('span.badge' + (i.severity === 'high' ? '.danger' : i.severity === 'medium' ? '.warn' : ''), i.severity)),
      td('Traveller', h('b', name(i.userId)), h('div.small.muted', phone(i.userId))), td('What happened', i.description),
      td('Where', i.lat != null ? h('a', { href: osm(i.lat, i.lng), target: '_blank', rel: 'noopener' }, i.location || 'Map') : (i.location || '-')),
      td('When', new Date(i.reportedAt).toLocaleString()),
      td('', i.reviewedBy ? h('span.badge.ok', 'Reviewed') : h('button.btn.sm.secondary', { onclick: () => review(i, ctx) }, 'Mark reviewed'))))) : h('div.card', empty('check', 'Nothing to review.')));
}

// ── Appointments ────────────────────────────────────────────────────────────
const APPT_STATUS = { no_slots: ['', 'No slots'], available: ['ok', 'Slots open'], captcha: ['warn', 'Verification'], blocked: ['warn', 'Portal busy'], maintenance: ['warn', 'Maintenance'], layout_changed: ['danger', 'Portal changed'], error: ['warn', 'Check failed'] };
async function appointments(view) {
  const d = await get('/appointments/desk');
  view.append(head('Appointments', 'Customers waiting for hard-to-get appointment slots to open.'), appointmentTabs('alerts'),
    d.worker.connected ? null : h('div.notice', h('b', 'The portal checker is not connected. '), 'No checks are running. Start it with: python -m slotwatch platform (see workers/slotwatch).'),
    h('div.stats',
      h('div.stat', h('b', String(d.summary.active)), h('span', 'Active alerts')),
      h('div.stat' + (d.summary.withOpenSlots ? '.alert' : ''), h('b', String(d.summary.withOpenSlots)), h('span', 'With open slots')),
      h('div.stat', h('b', d.worker.lastResultAt ? relTime(d.worker.lastResultAt) : 'Never'), h('span', 'Last check result')),
      h('div.stat', h('b', String(d.summary.total)), h('span', 'All alerts'))),
    d.watches.length ? table(['Customer', 'Request', 'Document', 'Status', 'Open slots', 'Checked'], d.watches.map(w => {
      const st = w.status === 'paused' ? ['', 'Paused'] : (APPT_STATUS[w.lastStatus] || ['', 'Waiting']);
      return h('tr', td('Customer', h('b', name(w.userId)), h('div.small.muted', phone(w.userId))), td('Request', w.title), td('Document', w.identityHint),
        td('Status', h('span.badge' + (st[0] ? '.' + st[0] : ''), st[1])), td('Open slots', (w.activeSlots || []).map(s => s.office).join('; ') || '-'),
        td('Checked', w.lastCheckedAt ? relTime(w.lastCheckedAt) : '-'));
    })) : h('div.card', empty('calendar', 'No appointment alerts yet.')));
}

// ── Staff (admins) ──────────────────────────────────────────────────────────
const PASSWORD_RULE = 'At least 8 characters with a capital letter, a number and one of @ $ ! % * ? &';
const ROLE_LABEL = { member: 'Traveller', coordinator: 'Agent', admin: 'Admin' };

async function staff(view, route, ctx) {
  if (!ctx.isAdmin) { view.append(errorBox('Only admins can manage staff.')); return; }
  const role = ['member', 'coordinator', 'admin'].includes(route.query.role) ? route.query.role : 'coordinator';
  const [users, branches] = await Promise.all([get('/admin/users?role=' + role), get('/admin/branches')]);
  const me = session.user.id || session.user._id;
  const act = async (fn, msg) => { try { await fn(); toast(msg); ctx.render(); } catch (e) { toast(e.message); } };
  const branchSelect = u => h('select', { 'aria-label': 'Branch', style: 'min-width:150px', disabled: u.role === 'admin',
    onchange: e => act(() => patch(`/admin/users/${u._id}/branch`, { ngoBranch: e.target.value || null }), 'Branch updated') },
  h('option', { value: '' }, 'No branch'), branches.map(b => h('option', { value: b._id, selected: u.ngoBranch && (u.ngoBranch._id || u.ngoBranch) === b._id }, b.branchName)));
  const roleSelect = u => h('select', { 'aria-label': 'Role', disabled: String(u._id) === String(me),
    onchange: e => act(() => patch(`/admin/users/${u._id}/role`, { role: e.target.value }), 'Role updated') },
  Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v, selected: v === u.role }, l)));

  view.append(head('Staff and accounts', 'Create agents, set roles and branches, reset passwords.',
    h('button.btn', { onclick: () => createStaff(branches, ctx) }, icon('plus', 'sm'), 'New staff account')),
  h('div.tabs', [['coordinator', 'Agents'], ['admin', 'Admins'], ['member', 'Travellers']].map(([v, l]) => h('a', { href: '#/staff?role=' + v, 'aria-current': v === role ? 'page' : null }, l))),
  users.length ? table(['Name', 'Role', 'Branch', 'Two-factor', 'Status', ''], users.map(u => h('tr',
    td('Name', h('b', u.fullName), h('div.small.muted', u.phoneNumber)), td('Role', roleSelect(u)), td('Branch', branchSelect(u)),
    td('Two-factor', u.totpEnabled ? h('span.badge.ok', 'On') : h('span.badge', 'Off')),
    td('Status', u.active === false ? h('span.badge.warn', 'Deactivated') : h('span.badge.ok', 'Active')),
    td('', String(u._id) === String(me) ? h('span.small.muted', 'You') : h('div.row',
      h('button.btn.sm.secondary', { onclick: () => act(() => patch(`/admin/users/${u._id}/active`, { active: u.active === false }), u.active === false ? 'Reactivated' : 'Deactivated') }, u.active === false ? 'Reactivate' : 'Deactivate'),
      h('button.btn.sm.secondary', { onclick: () => resetPassword(u) }, 'Reset password'),
      u.totpEnabled ? h('button.btn.sm.secondary', { onclick: async () => { if (await confirmSheet('Reset two-factor', `Turn off two-factor for ${u.fullName}? They will set it up again at next sign-in.`, 'Reset')) act(() => post(`/admin/users/${u._id}/reset-2fa`), 'Two-factor reset'); } }, 'Reset 2FA') : null))))) : h('div.card', empty('users', 'No accounts with this role.')));
}

function createStaff(branches, ctx) {
  sheet('New staff account', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err,
      h('label.field', 'Full name', h('input', { name: 'fullName', required: true })),
      h('label.field', 'Mobile number', h('input', { name: 'phoneNumber', type: 'tel', placeholder: '+27821234567', required: true })),
      h('label.field', 'Temporary password', h('input', { name: 'password', type: 'text', autocomplete: 'off', required: true })),
      h('p.small.muted', PASSWORD_RULE + '. Share it privately; they should change it after signing in.'),
      h('div.cols', h('label.field', 'Role', h('select', { name: 'role' }, h('option', { value: 'coordinator' }, 'Agent'), h('option', { value: 'admin' }, 'Admin'))),
        h('label.field', 'Branch', h('select', { name: 'ngoBranch' }, h('option', { value: '' }, 'No branch'), branches.map(b => h('option', { value: b._id }, b.branchName))))),
      h('button.btn.block', { type: 'submit' }, 'Create account'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      d.phoneNumber = d.phoneNumber.replace(/[\s-]/g, '');
      if (!d.ngoBranch || d.role === 'admin') delete d.ngoBranch;
      try { await post('/admin/users', d); close(); toast('Account created'); ctx.render(); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

function resetPassword(u) {
  sheet(`Reset password: ${u.fullName}`, close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err, h('label.field', 'New temporary password', h('input', { name: 'newPassword', autocomplete: 'off', required: true })),
      h('p.small.muted', PASSWORD_RULE), h('button.btn.block', { type: 'submit' }, 'Set password'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try { await post(`/admin/users/${u._id}/reset-password`, formData(form)); close(); toast('Password reset'); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

// ── Agency plans (admins) ───────────────────────────────────────────────────
const PLAN_STATUS = { trial: ['', 'Free trial'], active: ['ok', 'Active'], past_due: ['warn', 'Payment due'], expired: ['danger', 'Ended'] };
const amount = (c, cur) => `${cur} ${(c / 100).toFixed(2)}`;
const grid = (cols, rows) => table(cols, rows.map(cells => h('tr', cells.map((c, i) => td(cols[i] || ' ', c)))));
async function plans(view, route, ctx) {
  if (!ctx.isAdmin) { view.append(errorBox('Only admins can manage agency plans.')); return; }
  const r = await get('/agency/plans');
  const edit = p => sheet(`${p.name} plan`, close => {
    const form = h('form.form',
      h('label.field', 'Name', h('input', { name: 'name', value: p.name, maxlength: 40, required: true })),
      h('div.cols',
        h('label.field', 'Up to how many clients', h('input', { name: 'maxClients', type: 'number', min: 1, max: 1000, value: p.maxClients, required: true })),
        h('label.field', `Monthly price (${r.currency}, excluding VAT)`, h('input', { name: 'monthlyPrice', inputmode: 'decimal', value: (p.monthlyCents / 100).toFixed(2), required: true }))),
      h('label.row', { style: 'gap:8px' }, h('input', { type: 'checkbox', name: 'active', checked: p.active !== false }), 'On sale'),
      h('p.small.muted', { style: 'margin:0' }, 'New prices apply to new plans, upgrades and the next renewal. Invoices already sent keep their amount.'),
      h('button.btn', { type: 'submit' }, 'Save'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      try { await patch(`/agency/plans/${p.code}`, { name: d.name, maxClients: Number(d.maxClients), monthlyPrice: d.monthlyPrice, active: d.active }); close(); toast('Plan saved'); ctx.render(); }
      catch (ex) { toast(ex.message); }
    });
    return form;
  });
  view.append(head('Agency plans', 'Monthly fees for agency accounts, by how many clients they keep'),
    grid(['Plan', 'Clients', 'Price a month', 'On sale', ''], r.plans.map(p => [
      h('b', p.name), `Up to ${p.maxClients}`, amount(p.monthlyCents, r.currency),
      p.active !== false ? h('span.badge.ok', 'Yes') : h('span.badge', 'No'),
      h('button.btn.sm.secondary', { onclick: () => edit(p) }, 'Edit')])),
    h('h2', { style: 'margin:24px 0 12px' }, 'Agencies'),
    r.subscriptions.length ? grid(['Agency', 'Plan', 'Clients', 'Status', 'Until', 'Waiting'], r.subscriptions.map(s => {
      const [tone, label] = PLAN_STATUS[s.status] || ['', s.status];
      return [h('div', h('b', s.agency || 'Unknown'), h('div.small.muted', s.phone || '')), s.planName, `${s.clients} of ${s.maxClients}`,
        h('span.badge' + (tone ? '.' + tone : ''), label), s.periodEnd,
        s.pending ? `${s.pending.kind === 'renewal' ? 'Renewal' : s.pending.kind === 'upgrade' ? 'Upgrade' : 'New plan'}, ${amount(s.pending.amountCents, r.currency)}` : ''];
    })) : h('div.card', empty('users', 'No agency accounts yet.')),
    h('p.small.muted', { style: 'margin-top:12px' }, 'Plan invoices are quotes. When an agency pays by bank transfer, record the payment on its booking in Bookings and the plan switches on.'));
}

// ── Service fees (admins) ───────────────────────────────────────────────────
// With a fee set, a traveller's request for booking help gets its quote
// straight away and can be paid without waiting for anyone.
async function fees(view, route, ctx) {
  if (!ctx.isAdmin) { view.append(errorBox('Only admins can set fees.')); return; }
  const r = await get('/agency/fees');
  const row = s => {
    const amt = h('input', { inputmode: 'decimal', placeholder: 'No fee', value: s.fee ? (s.fee.cents / 100).toFixed(2) : '', 'aria-label': `Fee for ${s.name}`, style: 'max-width:120px' });
    const cur = h('select', { 'aria-label': 'Currency', style: 'width:auto' }, r.currencies.map(c => h('option', { value: c, selected: c === (s.fee ? s.fee.currency : r.currency) }, c)));
    const save = h('button.btn.sm.secondary', { onclick: async () => {
      try { await put(`/agency/fees/service/${s.id}`, { amount: amt.value.trim() || null, currency: cur.value }); toast(amt.value.trim() ? 'Fee saved: quotes now go out automatically' : 'Fee removed: requests wait for you'); }
      catch (ex) { toast(ex.message); }
    } }, 'Save');
    return h('tr', td('Service', h('b', s.name), h('div.small.muted', s.countryName)), td('Your fee', h('div.row', { style: 'gap:6px' }, cur, amt)), td('', save));
  };
  const pct = h('input', { inputmode: 'decimal', value: String(r.commissions.hotels ?? 0), style: 'max-width:90px', 'aria-label': 'Hotel commission percent' });
  const commissionCard = h('div.card', { style: 'margin-bottom:16px' }, h('h2', 'Your commission'),
    h('p.small.muted', { style: 'margin-top:0' }, 'Added on top of the supplier price. Travellers see and pay the full price by card; the supplier pays your share to you.'),
    h('div.row', { style: 'gap:8px;align-items:center' }, h('b', 'Hotels'), pct, h('span', '%'),
      h('button.btn.sm', { onclick: async () => { try { const x = await put('/agency/fees/commission/hotels', { percent: Number(pct.value) }); toast(`Hotel commission: ${x.percent}%`); } catch (ex) { toast(ex.message); } } }, 'Save')),
    h('p.small.muted', { style: 'margin:8px 0 0' }, 'Flights and car hire: coming with their booking suppliers.'));
  view.append(head('Prices', 'Your commission on bookings, and your fee for appointment help'), commissionCard,
    table(['Service', 'Your fee', ''], r.services.map(row)),
    h('p.small.muted', { style: 'margin-top:12px' }, 'Official government fees are never included: travellers pay those on the official portal. Live-priced hotels are quoted automatically at the supplier price.'));
}

// ── Branches (admins) ───────────────────────────────────────────────────────
async function branches(view, route, ctx) {
  if (!ctx.isAdmin) { view.append(errorBox('Only admins can manage branches.')); return; }
  const list = await get('/admin/branches');
  const err = h('div.notice.danger.hidden');
  const form = h('form.form', err, h('div.cols', h('label.field', 'Branch name', h('input', { name: 'branchName', required: true })), h('label.field', 'Region', h('input', { name: 'region', required: true }))),
    h('button.btn', { type: 'submit', style: 'justify-self:start' }, icon('plus', 'sm'), 'Add branch'));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await post('/admin/branches', formData(form)); toast('Branch added'); ctx.render(); }
    catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
  view.append(head('Branches', 'Agents see the travellers and alerts of their own branch.'),
    h('div.split', h('div.card.sticky', h('h2', 'New branch'), form),
      list.length ? table(['Branch', 'Region', 'Created'], list.map(b => h('tr', td('Branch', h('b', b.branchName)), td('Region', b.region), td('Created', new Date(b.createdAt).toLocaleDateString()))))
        : h('div.card', empty('building', 'No branches yet.'))));
}

// ── My account ──────────────────────────────────────────────────────────────
async function account(view, route, ctx) {
  const u = session.user;
  const sound = h('input', { type: 'checkbox', checked: store.get('deskSound', true), 'aria-label': 'Sound for SOS alerts', onchange: e => store.set('deskSound', e.target.checked) });
  view.append(head('My account', `${u.fullName} · ${ROLE_LABEL[u.role]}`),
    h('div.grid.two',
      h('div.card', h('h2', 'Two-factor sign-in'),
        u.twoFactorEnabled ? h('p', h('span.badge.ok', 'On'), ' A code from your authenticator app is needed at every sign-in.')
          : h('div', h('p', h('span.badge.warn', 'Off'), ' Staff accounts can see travellers\' locations. Turn on two-factor sign-in.'),
            h('button.btn', { onclick: () => setup2fa(ctx) }, 'Set up two-factor'))),
      h('div.card', h('h2', 'Preferences'), h('ul.list',
        h('li.row.between', h('span', 'Sound for SOS and missed check-ins'), sound),
        (() => { const p = pushControl('desk'); return h('li.row.between', { style: 'gap:12px;align-items:flex-start' },
          h('div', h('span', 'Phone and desktop notifications'), h('div.small.muted', 'SOS alerts and missed check-ins, even when the desk is closed.'), p.note), p.control); })())),
      h('div.card', h('h2', 'Password'), h('button.btn.secondary', { onclick: changePassword }, 'Change password')),
      h('div.card', h('h2', 'Sign out'), h('button.btn.secondary', { onclick: async () => { if (await confirmSheet('Sign out', 'Sign out of the desk on this device?', 'Sign out')) { await disablePush().catch(() => {}); session.clear(); } } }, icon('logout', 'sm'), 'Sign out'))));
}

function changePassword() {
  sheet('Change password', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err,
      h('label.field', 'Current password', h('input', { name: 'currentPassword', type: 'password', autocomplete: 'current-password' })),
      h('label.field', 'New password', h('input', { name: 'newPassword', type: 'password', autocomplete: 'new-password' })),
      h('p.small.muted', PASSWORD_RULE), h('button.btn.block', { type: 'submit' }, 'Save'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await patch('/auth/password', formData(form)); if (r && r.token) session.set(r.token, session.user); close(); toast('Password changed'); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

function setup2fa(ctx) {
  sheet('Set up two-factor sign-in', close => {
    const err = h('div.notice.danger.hidden');
    const box = h('div.form');
    const step1 = h('form.form', err, h('p', 'Confirm your password to start.'),
      h('label.field', 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password' })),
      h('button.btn.block', { type: 'submit' }, 'Continue'));
    step1.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const r = await post('/coordinator/auth/2fa/setup', formData(step1));
        const step2 = h('form.form', err,
          h('p', 'In your authenticator app (Google Authenticator, Microsoft Authenticator, Authy), add an account with this key:'),
          h('p', h('code', { style: 'font-size:1.05rem;letter-spacing:.08em;word-break:break-all;user-select:all' }, r.secret)),
          h('p.small', h('a', { href: r.otpauthUrl }, 'Open in an authenticator app on this device')),
          h('label.field', 'Then enter the 6-digit code it shows', h('input', { name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code' })),
          h('button.btn.block', { type: 'submit' }, 'Turn on'));
        step2.addEventListener('submit', async ev => {
          ev.preventDefault();
          try {
            const done = await post('/coordinator/auth/2fa/enable', formData(step2));
            session.set(session.token, { ...session.user, twoFactorEnabled: true });
            box.replaceChildren(h('p', h('b', 'Two-factor is on. Save these recovery codes somewhere safe. Each works once if you lose your phone.')),
              h('pre', { style: 'background:var(--surface-2);padding:12px;border-radius:10px;user-select:all' }, (done.recoveryCodes || []).join('\n')),
              h('button.btn.block', { onclick: () => { close(); ctx.render(); } }, 'I have saved them'));
          } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
        });
        box.replaceChildren(step2);
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    box.append(step1);
    return box;
  });
}

// ── More (phones: the screens that do not fit in the tab bar) ───────────────
async function more(view, route, ctx) {
  const items = [
    ['#/checkins', 'clock', 'Check-ins'],
    ['#/incidents', 'file', 'Incidents'],
    ctx.modules.includes('agency') ? ['#/trips', 'calendar', 'Trips'] : null,
    ctx.modules.includes('agency') ? ['#/reports', 'live', 'Reports'] : null,
    ctx.modules.includes('appointments') ? ['#/requests', 'calendar', 'Appointments'] : null,
    ctx.modules.includes('stays') ? ['#/stays', 'bed', 'Hotels and car hire'] : null,
    ctx.isAdmin ? ['#/staff', 'key', 'Staff and accounts'] : null,
    ctx.isAdmin ? ['#/branches', 'building', 'Branches'] : null,
    ctx.isAdmin && ctx.modules.includes('agency') ? ['#/plans', 'wallet', 'Agency plans'] : null,
    ctx.isAdmin && ctx.modules.includes('agency') ? ['#/fees', 'quote', 'Prices and commission'] : null,
    ['#/account', 'user', 'My account'],
  ].filter(Boolean);
  view.append(head('More'), h('div.grid.two', items.map(([href, ic, label]) => h('a.card.link.tool', { href }, h('span.tool-icon', icon(ic)), h('div', h('h3', { style: 'margin:10px 0 0' }, label))))));
}

import { AGENCY_ROUTES } from './agency.js';
import { REQUEST_ROUTES, appointmentTabs } from './requests.js';
import { STAY_ROUTES } from './stays.js';

export const ROUTES = {
  ...AGENCY_ROUTES,
  ...REQUEST_ROUTES,
  ...STAY_ROUTES,
  live: { title: 'Live', render: live },
  checkins: { title: 'Check-ins', render: checkins },
  incidents: { title: 'Incidents', render: incidents },
  appointments: { title: 'Slot alerts', render: appointments, nav: 'requests' },
  staff: { title: 'Staff', render: staff },
  branches: { title: 'Branches', render: branches },
  plans: { title: 'Agency plans', render: plans },
  fees: { title: 'Prices', render: fees },
  account: { title: 'My account', render: account },
  more: { title: 'More', render: more },
};


