// Notifications on this phone or browser (Web Push). The server sends them
// for appointment slots, flight price drops, quotes and request updates (the
// app), and SOS alerts and missed check-ins (the staff desk).
import { get, post, request, session } from './api.js';
import { isNative } from './native.js';
import { h, toast } from './ui.js';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 'ok' | 'native' (store app) | 'install' (iPhone: add to home screen first) | 'unsupported'
export function pushSupport() {
  if (isNative()) return 'native';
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
  if (support !== 'ok') return support;
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  } catch { return 'off'; }
}

export async function enablePush(app = 'app') {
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
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return;
  if (session.signedIn) { try { await request('/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }); } catch { /* still unsubscribe here */ } }
  await sub.unsubscribe();
}

export const sendTestPush = (app = 'app') => post('/push/test', { app });

// On start: keep this device linked to whoever is signed in now.
export async function refreshPush(app = 'app') {
  if (pushSupport() !== 'ok' || !session.signedIn || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await post('/push/subscribe', { subscription: sub.toJSON(), app, device: deviceName() });
  } catch { /* offline: next start */ }
}

// Settings control: a switch with a short status line and a test button.

const STATE_TEXT = {
  native: 'Notifications in the store app are coming with the next app update. Until then, open Boardright in Chrome or Safari to turn them on.',
  install: 'On iPhone, first add Boardright to your home screen (Share, then Add to Home Screen), open it from there, and turn notifications on.',
  unsupported: 'This browser cannot show notifications.',
  blocked: 'Notifications are blocked for this site. Allow them in the browser settings, then come back.',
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
