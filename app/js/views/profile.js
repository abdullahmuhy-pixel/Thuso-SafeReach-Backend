// Profile: sign in / create account, password, settings.
import { get, post, patch, request, session, apiBase, setApiBase, queuedCount } from '../core/api.js';
import { go } from '../core/router.js';
import { store } from '../core/store.js';
import { pushControl, disablePush } from '../core/push.js';
import { h, icon, sheet, toast, formData, confirmSheet, errorBox, skeleton } from '../core/ui.js';

export const title = 'Profile';
let themeHandler = () => {};
export function setThemeHandler(fn) { themeHandler = fn; }

const PASSWORD_RULE = 'At least 8 characters with a capital letter, a number and one of @ $ ! % * ? &';

// Individual or agency: two choice cards, plus the agency name for agencies.
function accountTypeChoice(current, agencyName = '') {
  const nameField = h('label.field' + (current === 'agency' ? '' : '.hidden'), 'Agency or business name',
    h('input', { name: 'agencyName', autocomplete: 'organization', maxlength: 100, value: agencyName, placeholder: 'e.g. Kemi Travel & Visas' }));
  const option = (value, title, text) => h('label.choice',
    h('input', { type: 'radio', name: 'accountType', value, checked: current === value, onchange: () => nameField.classList.toggle('hidden', value !== 'agency') }),
    h('span', h('b', title), h('span.small.muted', text)));
  return h('fieldset.choices', h('legend', 'Who is this account for?'),
    option('individual', 'Just me', 'Book flights and appointments for yourself and keep safe on your trips.'),
    option('agency', 'An agency or business', 'Help several people: keep a client list, their documents and their bookings.'),
    nameField);
}

function changeAccountType(user) {
  sheet('Account type', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', { novalidate: true }, err, accountTypeChoice(user.accountType || 'individual', user.agencyName || ''),
      h('p.small.muted', 'Switching back to Just me keeps your clients; they come back if you switch to agency again.'),
      h('button.btn.block', { type: 'submit' }, 'Save'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      try {
        const r = await patch('/auth/account', d.accountType === 'agency' ? d : { accountType: 'individual' });
        session.set(session.token, r.user);
        close();
        toast(r.user.accountType === 'agency' ? 'You are using an agency account' : 'You are using a personal account');
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

// ── Sign-in sheet, usable from any view ─────────────────────────────────────
export function openAuth(mode = 'signin', onDone) {
  sheet(mode === 'signin' ? 'Sign in' : 'Create your account', close => {
    const err = h('div.notice.danger.hidden');
    const fail = e => { err.textContent = e.message; err.classList.remove('hidden'); };
    const form = h('form.form', { novalidate: true },
      err,
      mode === 'register' ? accountTypeChoice('individual') : null,
      mode === 'register' ? h('label.field', 'Your full name', h('input', { name: 'fullName', autocomplete: 'name', required: true })) : null,
      h('label.field', 'Mobile number', h('input', { name: 'phoneNumber', type: 'tel', autocomplete: 'tel', placeholder: '+27821234567', required: true })),
      h('label.field', 'Password', h('input', { name: 'password', type: 'password', autocomplete: mode === 'signin' ? 'current-password' : 'new-password', required: true })),
      mode === 'register' ? h('p.small.muted', PASSWORD_RULE) : null,
      h('button.btn.block', { type: 'submit' }, mode === 'signin' ? 'Sign in' : 'Create account'),
      h('button.btn.ghost.block', { type: 'button', onclick: () => { close(); openAuth(mode === 'signin' ? 'register' : 'signin', onDone); } },
        mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = formData(form);
      d.phoneNumber = d.phoneNumber.replace(/[\s-]/g, '');
      if (d.accountType !== 'agency') delete d.agencyName;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const r = await post(mode === 'signin' ? '/auth/login' : '/auth/register', d, { auth: false });
        session.set(r.token, r.user);
        close();
        toast(mode === 'signin' ? 'Signed in' : 'Account created');
        if (onDone) onDone();
      } catch (ex) { fail(ex); btn.disabled = false; }
    });
    return form;
  });
}

// Placeholder shown by features that need an account.
export function signInPrompt(text) {
  return h('div.card', h('div.empty', icon('user'), h('p', text),
    h('div.row', { style: 'justify-content:center' },
      h('button.btn', { onclick: () => openAuth('signin') }, 'Sign in'),
      h('button.btn.secondary', { onclick: () => openAuth('register') }, 'Create account'))));
}

function changePassword() {
  sheet('Change password', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form',
      err,
      h('label.field', 'Current password', h('input', { name: 'currentPassword', type: 'password', autocomplete: 'current-password' })),
      h('label.field', 'New password', h('input', { name: 'newPassword', type: 'password', autocomplete: 'new-password' })),
      h('p.small.muted', PASSWORD_RULE),
      h('button.btn.block', { type: 'submit' }, 'Save new password'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const r = await patch('/auth/password', formData(form));
        if (r.token) session.set(r.token, session.user);
        close();
        toast('Password changed');
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

// Store rules (Google Play and the App Store) require in-app account deletion.
function deleteAccount() {
  sheet('Delete account', close => {
    const err = h('div.notice.danger.hidden');
    const form = h('form.form', err,
      h('p', 'This permanently deletes your account and what the app stores for you: check-ins, SOS alerts, incident reports, price watches, appointment alerts with their document details, and booking requests.'),
      h('p.small.muted', 'If you booked travel with us, the agency keeps its booking and payment records as the law requires, but they are no longer linked to an app account. Data saved only on this phone (trips, safety profile) stays until you clear it.'),
      h('label.field', 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
      h('button.btn.block.danger', { type: 'submit' }, 'Delete my account'));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await request('/auth/me', { method: 'DELETE', body: { password: formData(form).password } });
        session.clear();
        close();
        toast('Your account has been deleted');
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    });
    return form;
  });
}

function settingRow(label, desc, control) {
  return h('li', h('div.row.between', h('div', { style: 'flex:1;min-width:200px' }, h('b', label), desc ? h('div.small.muted', desc) : null), control));
}


// ── Agency plan ─────────────────────────────────────────────────────────────
// Agency accounts pay monthly by how many clients they keep. Invoices are
// ordinary quotes, paid in Trips > Quotes.
const PLAN_STATUS = { trial: ['brand', 'Free trial'], active: ['ok', 'Active'], past_due: ['warn', 'Payment due'], expired: ['danger', 'Ended'], none: ['', 'No plan'] };
const price = (cents, cur) => `${cur} ${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = d => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function planSummary(p, { compact = false } = {}) {
  const s = p.subscription;
  const [tone, label] = PLAN_STATUS[s.status] || PLAN_STATUS.none;
  const pct = Math.min(100, Math.round((p.clients / Math.max(1, s.maxClients)) * 100));
  const when = s.status === 'trial' ? `Trial ends ${day(s.periodEnd)}`
    : s.status === 'active' ? `Renews ${day(s.periodEnd)}`
    : s.status === 'past_due' ? `Pay by ${day(s.endsOn)} to keep adding clients`
    : `Ended ${day(s.periodEnd)}`;
  const next = s.nextPlanCode ? p.plans.find(x => x.code === s.nextPlanCode) : null;
  return h('div',
    h('div.row.between', h('div', h('b', s.planName), h('div.small.muted', when)), h('span.badge' + (tone ? '.' + tone : ''), label)),
    h('div.progress', { role: 'progressbar', 'aria-valuenow': p.clients, 'aria-valuemax': s.maxClients, 'aria-label': 'Clients used' }, h('span', { style: `width:${pct}%` })),
    h('div.small', `${p.clients} of ${s.maxClients} clients`),
    next ? h('div.small.muted', `Changes to ${next.name} on ${day(s.periodEnd)}.`) : null,
    s.pending && !compact ? h('div.notice', { style: 'margin:12px 0 0' },
      h('b', 'Invoice waiting. '), `${price(s.pending.amountCents, p.currency)} for ${(p.plans.find(x => x.code === s.pending.planCode) || {}).name || 'your plan'}. `,
      h('a', { href: '#/trips/quotes' }, 'Pay it in Trips')) : null);
}

export async function agencyPlanCard() {
  const box = h('div.card', skeleton(1));
  get('/agency/plan').then(p => {
    box.replaceChildren(h('h2', 'Agency plan'), planSummary(p, { compact: true }),
      h('a.btn.secondary.sm', { href: '#/profile/plan', style: 'margin-top:12px' }, p.subscription.status === 'active' ? 'Change plan' : 'See plans'));
  }).catch(e => box.replaceChildren(errorBox(e)));
  return box;
}

async function planPage(view) {
  view.append(h('a.btn.ghost.sm', { href: '#/profile', style: 'padding-left:0;margin-bottom:6px' }, 'Back to Profile'), h('h1', 'Agency plan'));
  const user = session.user;
  if (!user || user.accountType !== 'agency') { view.append(h('div.card', h('p', 'Plans are for agency accounts. Change your account type in Profile to book for clients.'))); return; }
  const box = h('div', skeleton(2));
  view.append(box);
  let p;
  try { p = await get('/agency/plan'); } catch (e) { box.replaceChildren(errorBox(e)); return; }
  const vat = p.vatRate ? ` plus ${Math.round(p.vatRate * 1000) / 10}% VAT` : '';
  const choose = async plan => {
    const c = plan.choice;
    const msg = c.kind === 'upgrade' ? `Upgrade to ${plan.name} now. You pay ${price(c.amountCents, p.currency)}${vat} for the rest of this month, then ${price(plan.monthlyCents, p.currency)} a month.`
      : c.kind === 'change' ? `Move to ${plan.name} from ${day(c.periodStart)}. Nothing to pay now; renewals will be ${price(plan.monthlyCents, p.currency)} a month.`
      : `Start ${plan.name}: ${price(plan.monthlyCents, p.currency)}${vat} a month, from the day you pay.`;
    if (!await confirmSheet(plan.name, msg, c.kind === 'change' ? 'Switch at renewal' : 'Get invoice')) return;
    try {
      const r = await post('/agency/plan/choose', { planCode: plan.code });
      if (r.quote) { toast('Invoice ready. Accept it and pay to switch the plan on.'); go('trips/quotes'); }
      else { toast(r.kind === 'change' ? `You move to ${plan.name} at renewal` : `${plan.name} is active`); view.replaceChildren(); planPage(view); }
    } catch (e) { toast(e.message); }
  };
  const actionFor = plan => {
    if (plan.current) return h('span.badge.ok', 'Your plan');
    const c = plan.choice;
    if (c.error) return h('span.small.muted', { style: 'max-width:220px;text-align:right' }, c.error);
    const label = c.kind === 'upgrade' ? `Upgrade, ${price(c.amountCents, p.currency)} now` : c.kind === 'change' ? 'Switch at renewal' : 'Choose';
    return h('button.btn.sm' + (c.kind === 'change' ? '.secondary' : ''), { onclick: () => choose(plan) }, label);
  };
  box.replaceChildren(
    h('div.card', planSummary(p)),
    h('div.card', { style: 'margin-top:16px' }, h('h2', 'Plans'),
      h('p.small.muted', { style: 'margin-top:0' }, `Monthly, by how many clients you keep${vat ? ` (prices exclude VAT)` : ''}. Upgrading starts straight away; moving to a smaller plan starts at your next renewal.`),
      h('ul.list', p.plans.map(plan => h('li.row.between', { style: 'gap:12px;flex-wrap:wrap' },
        h('div', h('b', plan.name), h('div.small.muted', `Up to ${plan.maxClients} clients`)),
        h('div.row', { style: 'gap:12px' }, h('b', `${price(plan.monthlyCents, p.currency)}/month`), actionFor(plan)))))),
    h('p.small.muted', { style: 'margin-top:12px' }, 'Plans are paid like any quote: accept it in Trips > Quotes, then pay by card or bank transfer. Clients you already have stay if a plan ends, but adding clients and booking for them stops until you renew.'));
}

export async function render(view, route, ctx) {
  if (route.rest && route.rest[0] === 'plan') return planPage(view);
  const user = session.user;
  view.append(h('div.page-head', h('div', h('h1', 'Profile and settings'))));

  const account = user
    ? h('div.card',
      h('div.row', h('span.brand-mark', (user.fullName || '?')[0]), h('div', h('b', user.fullName), h('div.small.muted', user.phoneNumber))),
      user.role === 'member' ? h('div.row.between', { style: 'margin-top:14px;gap:8px' },
        h('div', h('div.small.muted', 'Account type'), h('b', user.accountType === 'agency' ? `Agency: ${user.agencyName}` : 'Just me')),
        h('button.btn.sm.ghost', { onclick: () => changeAccountType(user) }, 'Change')) : null,
      h('div.row', { style: 'margin-top:14px' },
        h('button.btn.secondary', { onclick: changePassword }, 'Change password'),
        h('button.btn.secondary', { onclick: async () => { if (await confirmSheet('Sign out', 'Sign out on this device?', 'Sign out')) { await disablePush().catch(() => {}); session.clear(); toast('Signed out'); } } },
          icon('logout', 'sm'), 'Sign out')),
      user.role === 'member' ? h('p.small', { style: 'margin:14px 0 0' }, h('a', { href: '#', onclick: e => { e.preventDefault(); deleteAccount(); } }, 'Delete account')) : null)
    : signInPrompt('Sign in to save price watches, get appointment alerts and use check-ins and SOS alerts.');

  const theme = store.get('theme', 'system');
  const themeSelect = h('select', { 'aria-label': 'Theme', style: 'width:auto', onchange: e => { store.set('theme', e.target.value); themeHandler(e.target.value); } },
    ['system', 'light', 'dark'].map(t => h('option', { value: t, selected: t === theme }, t === 'system' ? 'Match device' : t[0].toUpperCase() + t.slice(1))));

  const shakeOn = store.get('shake', false);
  const shake = h('input', { type: 'checkbox', checked: shakeOn, 'aria-label': 'Shake to open SOS',
    onchange: async e => {
      if (e.target.checked && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        try { if (await DeviceMotionEvent.requestPermission() !== 'granted') { e.target.checked = false; toast('Motion access was not allowed'); return; } } catch { e.target.checked = false; return; }
      }
      store.set('shake', e.target.checked);
      toast(e.target.checked ? 'Shake to SOS is on' : 'Shake to SOS is off');
    } });

  const apiInput = h('input', { value: store.get('apiBase') || '', placeholder: apiBase(), style: 'max-width:340px' });

  view.append(account,
    user && user.role === 'member' && user.accountType === 'agency' ? await agencyPlanCard() : null,
    h('div.card', h('h2', 'Settings'), h('ul.list',
      session.signedIn ? (() => { const p = pushControl('app'); return h('li.row.between', { style: 'gap:12px;align-items:flex-start' },
        h('div', h('b', 'Notifications on this device'), h('div.small.muted', 'Appointment slots, flight price drops, quotes and updates on your requests.'), p.note), p.control); })() : null,
      settingRow('Theme', null, themeSelect),
      settingRow('Shake to SOS', 'Shake your phone firmly to open the SOS screen. A 5-second countdown lets you cancel before your coordinators are alerted.', shake),
      settingRow('Queued actions', 'SOS alerts, check-in updates and reports waiting for a connection.', h('b', String(queuedCount()))),
      settingRow('Server address', 'Only change this if your agency gives you a different address.',
        h('div.row', apiInput, h('button.btn.sm.secondary', { onclick: () => { setApiBase(apiInput.value.trim()); toast('Saved. Reloading'); setTimeout(() => location.reload(), 600); } }, 'Save'))),
      settingRow('Data on this device', 'Trips, safety profile with medication photos, saved places and settings.',
        h('button.btn.sm.secondary', { onclick: async () => {
          if (!await confirmSheet('Clear data on this device', 'This removes trips, your safety profile and settings from this device. Your account and server data stay.', 'Clear', { danger: true })) return;
          Object.keys(localStorage).filter(k => k.startsWith('tt_') && k !== 'tt_token' && k !== 'tt_user').forEach(k => localStorage.removeItem(k));
          try { indexedDB.deleteDatabase('boardright-device'); } catch { /* medication photos */ }
          toast('Cleared'); setTimeout(() => location.reload(), 600);
        } }, 'Clear'))),
    ),
    h('p.small.muted', { style: 'margin-top:16px' }, `${ctx.brand.name}. Emergency services come first: in danger, call the local emergency number before using this app. `,
      h('a', { href: 'privacy.html', target: '_blank', rel: 'noopener' }, 'Privacy policy')));
}
