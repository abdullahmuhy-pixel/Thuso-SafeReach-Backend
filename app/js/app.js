// App controller: routing, navigation (tab bar / rail / hamburger menu),
// theme, brand, offline handling and the alerts badge.
import { refreshPush } from './core/push.js';
import { get, session, onSessionChange, flushQueue } from './core/api.js';
import { store } from './core/store.js';
import { errorBox, toast, h, sheet } from './core/ui.js';
import { parseHash, go } from './core/router.js';
import { initNative, isNative, setStatusBar } from './core/native.js';
import * as home from './views/home.js';
import * as flights from './views/flights.js';
import * as appointments from './views/appointments.js';
import * as safety from './views/safety.js';
import * as trips from './views/trips.js';
import * as stays from './views/stays.js';
import * as profile from './views/profile.js';

const VIEWS = { home, flights, stays, appointments, safety, trips, profile };
profile.setThemeHandler(choice => applyTheme(choice));
const view = document.getElementById('view');
const body = document.body;
const desktop = window.matchMedia('(min-width: 1024px)');
const wide = window.matchMedia('(min-width: 1280px)');

const ctx = {
  brand: { name: 'Boardright', shortName: 'Boardright', currency: 'ZAR', country: 'ZA' },
  modules: ['accounts', 'safety', 'flights', 'appointments', 'stays'],
  apiReachable: false,
  render: () => render(),
  refreshAlerts: () => refreshAlertsDot(),
};

let renderSeq = 0;
async function render() {
  const route = parseHash();
  const mod = VIEWS[route.name] || home;
  const seq = ++renderSeq;
  document.querySelectorAll('#nav a').forEach(a => {
    const routes = [a.dataset.route, ...(a.dataset.also || '').split(' ')];
    if (routes.includes(route.name)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (desktop.matches && !wide.matches) setMenu(false); // overlay menu closes after choosing
  view.replaceChildren();
  try {
    await mod.render(view, route, ctx);
  } catch (e) {
    if (seq === renderSeq) view.replaceChildren(errorBox(e));
  }
  if (seq === renderSeq) {
    document.title = `${mod.title || 'Home'} · ${ctx.brand.name}`;
    window.scrollTo(0, 0);
  }
}

// ── Menu: hamburger on laptops and desktops ─────────────────────────────────
const menuBtn = document.getElementById('menu-btn');
function setMenu(open) {
  body.classList.toggle('menu-open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  if (wide.matches) store.set('menuPinned', open);
}
menuBtn.addEventListener('click', () => setMenu(!body.classList.contains('menu-open')));
document.getElementById('scrim').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && body.classList.contains('menu-open') && !wide.matches) setMenu(false); });
function syncMenuToScreen() {
  // Wide screens remember the user's choice (open by default); smaller laptops start closed.
  if (wide.matches) setMenu(store.get('menuPinned', false));
  else if (!desktop.matches) setMenu(false);
  else setMenu(false);
}
wide.addEventListener('change', syncMenuToScreen);
desktop.addEventListener('change', syncMenuToScreen);

// ── Theme ───────────────────────────────────────────────────────────────────
const themeBtn = document.getElementById('theme-btn');
function applyTheme(choice = store.get('theme', 'system')) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeBtn.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  document.querySelector('meta[name="theme-color"]').content = dark ? '#151d22' : '#0f6b63';
  setStatusBar(dark);
}
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  store.set('theme', next);
  applyTheme(next);
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

// ── SOS buttons (always reachable) ──────────────────────────────────────────
for (const id of ['sos-fab', 'sos-top']) document.getElementById(id).addEventListener('click', () => safety.openSOS(ctx));

// ── Brand and modules from the API ──────────────────────────────────────────
async function loadPlatform() {
  try {
    const p = await get('/platform', { auth: false });
    ctx.brand = { ...ctx.brand, ...p.brand };
    ctx.modules = p.modules.map(m => m.id);
    ctx.apiReachable = true;
    store.set('platform', { brand: ctx.brand, modules: ctx.modules });
  } catch {
    const cached = store.get('platform');
    if (cached) Object.assign(ctx, cached);
  }
  document.getElementById('brand-name').textContent = ctx.brand.name;
  document.getElementById('brand-mark').textContent = (ctx.brand.shortName || ctx.brand.name)[0];
  // Hide navigation for modules the business has switched off.
  document.querySelectorAll('#nav a[data-module]').forEach(a => a.classList.toggle('hidden', !ctx.modules.includes(a.dataset.module)));
}

// ── Alerts badge ────────────────────────────────────────────────────────────
async function refreshAlertsDot() {
  const dot = document.getElementById('alerts-dot');
  if (!session.signedIn) { dot.classList.add('hidden'); return; }
  const calls = [];
  if (ctx.modules.includes('flights')) calls.push(get('/flights/alerts?unread=true').then(r => r.alerts.length).catch(() => 0));
  if (ctx.modules.includes('appointments')) calls.push(get('/appointments/alerts?unread=true').then(r => r.alerts.length).catch(() => 0));
  const total = (await Promise.all(calls)).reduce((a, b) => a + b, 0);
  dot.classList.toggle('hidden', total === 0);
}

// ── Offline ─────────────────────────────────────────────────────────────────
const offlineBar = document.getElementById('offline-bar');
async function onOnline() {
  offlineBar.classList.add('hidden');
  const sent = await flushQueue();
  if (sent) toast(`${sent} queued action${sent > 1 ? 's' : ''} sent`);
}
window.addEventListener('online', onOnline);
window.addEventListener('plan-limit', e => {
  if (document.querySelector('.sheet-wrap[data-plan]')) return;
  const close = sheet('Agency plan', c => h('div.form',
    h('p', { style: 'margin:0' }, e.detail.message),
    h('div.row', h('button.btn', { onclick: () => { c(); go('profile/plan'); } }, 'See plans'), h('button.btn.ghost', { onclick: c }, 'Not now'))));
  const wrap = document.querySelector('.sheet-wrap:last-of-type'); if (wrap) wrap.dataset.plan = '1';
  return close;
});
window.addEventListener('offline', () => offlineBar.classList.remove('hidden'));

// ── Boot ────────────────────────────────────────────────────────────────────
async function boot() {
  applyTheme();
  syncMenuToScreen();
  if (!navigator.onLine) offlineBar.classList.remove('hidden');
  await loadPlatform();
  window.addEventListener('hashchange', render);
  onSessionChange(() => { refreshAlertsDot(); render(); });
  // Back from the card payment form: confirm the booking.
  const back = new URLSearchParams(location.search).get('checkout');
  if (back && /^[a-f0-9]{24}$/i.test(back)) history.replaceState(null, '', location.pathname + '#/stays/paid/' + back);
  if (!location.hash) history.replaceState(null, '', '#/home');
  await render();
  if (window.__appStarted) window.__appStarted();
  refreshAlertsDot();
  setInterval(refreshAlertsDot, 120000);
  if (navigator.onLine) flushQueue();
  safety.initShake(ctx);
  try { initNative(); } catch (e) { console.error('native setup failed', e); }
  if (isNative()) refreshPush('app');
  // The store apps ship their files inside the app, so they need no service worker.
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !isNative()) {
    navigator.serviceWorker.register('sw.js').then(() => refreshPush('app')).catch(() => {});
  }
}
boot();

