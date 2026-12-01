// Agency desk controller: staff sign-in (with two-factor), navigation for
// phone / tablet / laptop+, live updates over server-sent events with a
// polling fallback, and SOS sound and browser notifications.
import { get, post, session, useSessionNamespace, apiBase, onSessionChange } from './core/api.js';
import { store } from './core/store.js';
import { refreshPush } from './core/push.js';
import { h, errorBox, formData } from './core/ui.js';
import { parseHash } from './core/router.js';
import * as views from './desk/views.js';

useSessionNamespace('desk');

const view = document.getElementById('view');
const body = document.body;
const nav = document.getElementById('nav');
const menuBtn = document.getElementById('menu-btn');
const liveEl = document.getElementById('live-status');
const desktop = window.matchMedia('(min-width: 1024px)');
const wide = window.matchMedia('(min-width: 1280px)');

const ctx = {
  brand: { name: 'Boardright' },
  modules: ['accounts', 'safety'],
  live: false,
  render: () => render(),
  get user() { return session.user; },
  get isAdmin() { return session.user && session.user.role === 'admin'; },
};

// ── Sign-in (password, then a 6-digit code if two-factor is on) ─────────────
function signInView() {
  let challenge = null;
  const err = h('div.notice.danger.hidden');
  const fail = e => { err.textContent = e.message; err.classList.remove('hidden'); };
  const step1 = h('form.form', err,
    h('label.field', 'Mobile number', h('input', { name: 'phoneNumber', type: 'tel', autocomplete: 'username', required: true })),
    h('label.field', 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    h('button.btn.block', { type: 'submit' }, 'Sign in'));
  const step2 = h('form.form.hidden',
    h('p', 'Enter the 6-digit code from your authenticator app, or a recovery code.'),
    h('label.field', 'Code', h('input', { name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', required: true })),
    h('button.btn.block', { type: 'submit' }, 'Verify'));
  const done = r => {
    if (!['coordinator', 'admin'].includes(r.user.role)) { fail(new Error('This sign-in is for agency staff. Travellers use the main app.')); return; }
    session.set(r.token, r.user);
    location.hash = '#/live';
  };
  step1.addEventListener('submit', async e => {
    e.preventDefault();
    const d = formData(step1);
    try {
      const r = await post('/coordinator/auth/login', { phoneNumber: d.phoneNumber.replace(/[\s-]/g, ''), password: d.password }, { auth: false });
      if (r.requires2FA) { challenge = r.challengeToken; step1.classList.add('hidden'); step2.classList.remove('hidden'); step2.code.focus(); step2.prepend(err); err.classList.add('hidden'); }
      else done(r);
    } catch (ex) { fail(ex); }
  });
  step2.addEventListener('submit', async e => {
    e.preventDefault();
    try { done(await post('/coordinator/auth/verify-2fa', { challengeToken: challenge, code: formData(step2).code }, { auth: false })); }
    catch (ex) { fail(ex); }
  });
  return h('div', { style: 'max-width:420px;margin:6vh auto 0' },
    h('div.card', h('h1', 'Agency desk'), h('p.muted', 'Sign in with your staff account.'), step1, step2),
    h('p.small.muted', { style: 'text-align:center;margin-top:14px' }, h('a', { href: './' }, 'Traveller app')));
}

// ── Routing and navigation ──────────────────────────────────────────────────
let seq = 0;
async function render() {
  const signedIn = session.signedIn && session.user && ['coordinator', 'admin'].includes(session.user.role);
  [nav, menuBtn, document.getElementById('account-btn'), liveEl].forEach(el => el.classList.toggle('hidden', !signedIn));
  if (!signedIn) { setMenu(false); view.replaceChildren(signInView()); document.title = 'Sign in · Agency desk'; return; }

  nav.querySelectorAll('[data-admin]').forEach(a => a.classList.toggle('hidden', !ctx.isAdmin));
  nav.querySelectorAll('[data-module]').forEach(a => a.classList.toggle('hidden', !ctx.modules.includes(a.dataset.module)));
  const route = parseHash();
  const name = views.ROUTES[route.name] ? route.name : 'live';
  const navName = views.ROUTES[name].nav || name;
  nav.querySelectorAll('a').forEach(a => (a.dataset.route === navName ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (desktop.matches && !wide.matches) setMenu(false);
  const mine = ++seq;
  const fresh = h('div');
  try {
    await views.ROUTES[name].render(fresh, route, ctx);
    if (mine !== seq) return;
    view.replaceChildren(fresh);
    document.title = `${views.ROUTES[name].title} · Agency desk`;
  } catch (e) {
    if (mine === seq) view.replaceChildren(errorBox(e));
  }
}

function setMenu(open) {
  body.classList.toggle('menu-open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  if (wide.matches) store.set('deskMenuPinned', open);
}
menuBtn.addEventListener('click', () => setMenu(!body.classList.contains('menu-open')));
document.getElementById('scrim').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && body.classList.contains('menu-open') && !wide.matches) setMenu(false); });
const syncMenu = () => setMenu(wide.matches ? store.get('deskMenuPinned', false) : false);
wide.addEventListener('change', syncMenu);
desktop.addEventListener('change', syncMenu);

// ── Theme ───────────────────────────────────────────────────────────────────
const themeBtn = document.getElementById('theme-btn');
function applyTheme(choice = store.get('theme', 'system')) {
  const dark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeBtn.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
themeBtn.addEventListener('click', () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; store.set('theme', t); applyTheme(t); });

// ── Live updates ────────────────────────────────────────────────────────────
// The stream says what changed; the open screen refetches through the
// normal, branch-scoped API. If the stream drops, poll every 30 s.
const RELEVANT = {
  live: ['sos', 'sos_resolved', 'checkin_escalated', 'incident', 'incident_reviewed', 'appointment_slots', 'service_request', 'stay_request'],
  quotes: ['quote_accepted'], quote: ['quote_accepted', 'payment_received'],
  bookings: ['quote_accepted', 'payment_received'], booking: ['payment_received'], reports: ['quote_accepted', 'payment_received'],
  incidents: ['incident', 'incident_reviewed', 'checkin_escalated'],
  checkins: ['checkin_escalated'],
  appointments: ['appointment_slots'],
  requests: ['service_request'], request: ['service_request'],
  stays: ['stay_request'], stay: ['stay_request', 'quote_accepted', 'payment_received'],
};
let streamAbort = null, retryMs = 2000, pollTimer = null, refreshTimer = null;

function setLive(state) {
  ctx.live = state === 'on';
  liveEl.className = 'live ' + (state === 'on' ? 'on' : state === 'off' ? 'off' : '');
  liveEl.querySelector('.live-text').textContent = state === 'on' ? 'Live' : state === 'off' ? 'Reconnecting' : 'Connecting';
  liveEl.title = state === 'on' ? 'Updates arrive instantly' : 'Updates every 30 seconds until the live connection returns';
  clearInterval(pollTimer);
  if (state !== 'on') pollTimer = setInterval(() => { if (document.visibilityState === 'visible') render(); }, 30000);
}

function refreshSoon(type) {
  const current = parseHash().name || 'live';
  if (!(RELEVANT[current] || []).includes(type)) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(render, 250); // several events at once -> one refresh
}

function onEvent(type) {
  if (type === 'sos' || type === 'checkin_escalated') announceSOS(type);
  refreshSoon(type);
}

async function connectStream() {
  if (!session.signedIn) return;
  if (streamAbort) streamAbort.abort();
  const ctrl = new AbortController();
  streamAbort = ctrl;
  setLive('connecting');
  try {
    const res = await fetch(apiBase() + '/coordinator/stream', { headers: { Authorization: 'Bearer ' + session.token, Accept: 'text/event-stream' }, signal: ctrl.signal });
    if (res.status === 401) { session.clear(); return; }
    if (!res.ok || !res.body) throw new Error('stream ' + res.status);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const type = (block.match(/^event: (.+)$/m) || [])[1];
        if (type === 'ready') { setLive('on'); retryMs = 2000; }
        else if (type) onEvent(type);
      }
    }
    throw new Error('stream ended');
  } catch (e) {
    if (ctrl.signal.aborted) return;
    setLive('off');
    setTimeout(connectStream, retryMs);
    retryMs = Math.min(retryMs * 2, 30000);
  }
}

// ── SOS: sound, title and browser notification ─────────────────────────────
let unseen = 0;
function beep() {
  if (!store.get('deskSound', true)) return;
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach(t => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.3, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.25);
      o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.3);
    });
  } catch { /* audio blocked until the page is clicked once */ }
}
function announceSOS(type) {
  beep();
  if (document.visibilityState !== 'visible') { unseen++; document.title = `(${unseen}) SOS · Agency desk`; }
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
    new Notification(type === 'sos' ? 'New SOS alert' : 'Missed check-in escalated', { body: 'Open the agency desk to respond.', tag: 'desk-sos', requireInteraction: true });
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && unseen) { unseen = 0; render(); } });

// ── Boot ────────────────────────────────────────────────────────────────────
async function boot() {
  applyTheme();
  syncMenu();
  try {
    const p = await get('/platform', { auth: false });
    ctx.brand = p.brand;
    ctx.modules = p.modules.map(m => m.id);
  } catch { /* offline: defaults */ }
  document.getElementById('brand-name').textContent = ctx.brand.name;
  document.getElementById('brand-mark').textContent = ctx.brand.name[0];
  window.addEventListener('hashchange', render);
  let wasSignedIn = session.signedIn;
  onSessionChange(() => {
    if (session.signedIn && !wasSignedIn) connectStream();
    if (!session.signedIn && streamAbort) { streamAbort.abort(); clearInterval(pollTimer); }
    wasSignedIn = session.signedIn;
    render();
  });
  await render();
  if (session.signedIn) connectStream();
  // Notifications reach staff phones even when the desk is closed.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(() => refreshPush('desk')).catch(() => {});
  }
}
boot();

