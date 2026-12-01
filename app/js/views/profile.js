// Profile: sign in / create account, password, settings.
import { post, patch, request, session, apiBase, setApiBase, queuedCount } from '../core/api.js';
import { store } from '../core/store.js';
import { pushControl, disablePush } from '../core/push.js';
import { h, icon, sheet, toast, formData, confirmSheet } from '../core/ui.js';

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

export async function render(view, route, ctx) {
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
