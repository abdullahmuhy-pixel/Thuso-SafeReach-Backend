// Notifications on this phone or browser. The server sends them for
// appointment slots, flight price drops, quotes and request updates (the app),
// and SOS alerts and missed check-ins (the staff desk).
// Browsers use Web Push; the Android store app uses Firebase Cloud Messaging
// through the Capacitor push plugin.
import { get, post, request, session } from './api.js';
import { isNative, nativePlugin, nativePlatform } from './native.js';
import { store } from './store.js';
import { go } from './router.js';
import { h, toast } from './ui.js';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 'ok' (browser) | 'app' (Android store app) | 'native' (store app without
// notifications yet: iPhone) | 'install' (iPhone browser: add to home screen first) | 'unsupported'
const appPush = () => nativePlugin('PushNotifications');
export function pushSupport() {
  if (isNative()) return nativePlatform() === 'android' && appPush() ? 'app' : 'native';
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIos() && !standalone()) return 'install';
  return has && window.isSecureContext ? 'ok' : 'unsupported';
}

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register('sw.js');
  await navigator.serviceWorker.ready;
  return reg;
}

function deviceName() {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : isIos() ? 'iPhone or iPad' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${browser}`;
}

// 'on' | 'off' | 'blocked' | support state
export async function pushState() {
  const support = pushSupport();
  if (support === 'app') {
    try {
      const { receive } = await appPush().checkPermissions();
      if (receive === 'denied') return 'blocked';
      return receive === 'granted' && store.get('pushToken') ? 'on' : 'off';
    } catch { return 'off'; }
  }
  if (support !== 'ok') return support;
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  } catch { return 'off'; }
}

// The store app: ask permission, register with Firebase, send the token.
let tokenWaiters = [];
let appListeners = false;
function listenApp() {
  if (appListeners) return;
  appListeners = true;
  const p = appPush();
  p.addListener('registration', ({ value }) => {
    const waiting = tokenWaiters; tokenWaiters = [];
    waiting.forEach(w => w.resolve(value));
    if (!waiting.length && store.get('pushToken') && session.signedIn) saveAppToken(value).catch(() => {}); // token refreshed
  });
  p.addListener('registrationError', ({ error }) => {
    const waiting = tokenWaiters; tokenWaiters = [];
    waiting.forEach(w => w.reject(new Error(error || 'Could not register for notifications')));
  });
  // Tapping a notification opens the screen it is about.
  p.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const url = notification && notification.data && notification.data.url;
    const hash = url && url.includes('#/') ? url.slice(url.indexOf('#/') + 2) : null;
    if (hash) go(hash);
  });
}
async function saveAppToken(token) {
  await post('/push/subscribe', { fcmToken: token, platform: nativePlatform(), app: 'app', device: 'Boardright app, Android' });
  store.set('pushToken', token);
}
async function enableApp() {
  const p = appPush();
  listenApp();
  const { receive } = await p.requestPermissions();
  if (receive !== 'granted') throw new Error('Notifications are blocked. Allow them in Settings > Apps > Boardright > Notifications.');
  try { await p.createChannel({ id: 'alerts', name: 'Alerts', description: 'Appointment slots, price drops, quotes and request updates', importance: 4, visibility: 1, vibration: true }); } catch { /* older Android */ }
  const token = await new Promise((resolve, reject) => {
    tokenWaiters.push({ resolve, reject });
    p.register().catch(reject);
    setTimeout(() => reject(new Error('Could not reach the notification service. Check the connection and try again.')), 20000);
  });
  await saveAppToken(token);
}

export async function enablePush(app = 'app') {
  if (pushSupport() === 'app') { if (!session.signedIn) throw new Error('Sign in first'); return enableApp(); }
  if (pushSupport() !== 'ok') throw new Error('Notifications are not available in this browser');
  if (!session.signedIn) throw new Error('Sign in first');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Notifications are blocked. Allow them in the browser settings for this site.' : 'Notifications were not allowed');
  const reg = await registration();
  const { publicKey } = await get('/push/key', { auth: false });
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey) {
    const current = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (current !== publicKey) { await sub.unsubscribe(); sub = null; } // the server key changed
  }
  if (!sub) {
    sub = await Promise.race([
      reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Could not reach the notification service. Check the connection and try again.')), 20000)),
    ]);
  }
  await post('/push/subscribe', { subscription: sub.toJSON(), app, device: deviceName() });
  return sub;
}

export async function disablePush() {
  if (pushSupport() === 'app') {
    const token = store.get('pushToken');
    store.remove('pushToken');
    if (token && session.signedIn) { try { await request('/push/subscribe', { method: 'DELETE', body: { endpoint: `fcm:${token}` } }); } catch { /* removed on next failed send */ } }
    try { await appPush().unregister(); } catch { /* plugin without unregister */ }
    return;
  }
  if (pushSupport() !== 'ok') return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return;
  if (session.signedIn) { try { await request('/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }); } catch { /* still unsubscribe here */ } }
  await sub.unsubscribe();
}

export const sendTestPush = (app = 'app') => post('/push/test', { app });

// On start: keep this device linked to whoever is signed in now.
export async function refreshPush(app = 'app') {
  if (pushSupport() === 'app') {
    if (!store.get('pushToken') || !session.signedIn) return;
    try {
      listenApp();
      const { receive } = await appPush().checkPermissions();
      if (receive === 'granted') await appPush().register(); // a new token arrives through the listener
    } catch { /* next start */ }
    return;
  }
  if (pushSupport() !== 'ok' || !session.signedIn || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await post('/push/subscribe', { subscription: sub.toJSON(), app, device: deviceName() });
  } catch { /* offline: next start */ }
}

// Settings control: a switch with a short status line and a test button.

const STATE_TEXT = {
  native: 'Notifications in the iPhone app are coming soon. Until then, add Boardright to your home screen from Safari and turn them on there.',
  install: 'On iPhone, first add Boardright to your home screen (Share, then Add to Home Screen), open it from there, and turn notifications on.',
  unsupported: 'This browser cannot show notifications.',
  blocked: isNative() ? 'Notifications are blocked. Allow them in Settings > Apps > Boardright > Notifications.' : 'Notifications are blocked for this site. Allow them in the browser settings, then come back.',
};

export function pushControl(app = 'app', { desc = '' } = {}) {
  const box = h('div', { style: 'display:grid;gap:8px;justify-items:end' });
  const note = h('div.small.muted');
  const draw = async () => {
    const st = await pushState();
    note.textContent = STATE_TEXT[st] || desc;
    if (!['on', 'off'].includes(st)) { box.replaceChildren(h('span.badge', st === 'blocked' ? 'Blocked' : 'Not available')); return; }
    const sw = h('input', { type: 'checkbox', checked: st === 'on', 'aria-label': 'Notifications on this device',
      onchange: async e => {
        sw.disabled = true;
        try {
          if (e.target.checked) { await enablePush(app); toast('Notifications are on for this device'); }
          else { await disablePush(); toast('Notifications are off for this device'); }
        } catch (err) { toast(err.message); }
        draw();
      } });
    const test = h('button.btn.sm.ghost', { type: 'button', onclick: async () => {
      try { await sendTestPush(app); toast('Test sent. It should arrive in a few seconds.'); } catch (err) { toast(err.message); }
    } }, 'Send a test');
    box.replaceChildren(...(st === 'on' ? [sw, test] : [sw]));
  };
  draw();
  return { control: box, note };
}
