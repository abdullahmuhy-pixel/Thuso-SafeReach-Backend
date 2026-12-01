// API client: base URL, session, errors, and an offline queue for the
// actions that must never be lost (SOS, check-in updates, incident reports).
import { store } from './store.js';

const TIMEOUT_MS = 12000;
const QUEUE_KEY = 'queue';
const listeners = new Set();

export function apiBase() {
  const override = store.get('apiBase');
  if (override) return override.replace(/\/$/, '');
  const meta = document.querySelector('meta[name="api-base"]');
  return (meta && meta.content) || '/api';
}
export function setApiBase(url) { url ? store.set('apiBase', url) : store.remove('apiBase'); }

// The staff desk keeps its own session ('desk'), so a traveller account and a
// staff account can be signed in on the same browser without clashing.
let ns = '';
export function useSessionNamespace(name) { ns = name ? name + '_' : ''; }
export const session = {
  get token() { return store.get(ns + 'token'); },
  get user() { return store.get(ns + 'user'); },
  set(token, user) { store.set(ns + 'token', token); store.set(ns + 'user', user); emit(); },
  clear() { store.remove(ns + 'token'); store.remove(ns + 'user'); emit(); },
  get signedIn() { return !!store.get(ns + 'token'); },
};
export function onSessionChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach(fn => fn(session.user)); }

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function request(path, { method = 'GET', body, auth = true } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && session.token) headers.Authorization = 'Bearer ' + session.token;
  let res;
  try {
    res = await fetch(apiBase() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    throw new ApiError(navigator.onLine ? 'The server did not answer. Please try again.' : 'You are offline.', 0);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session.token) session.clear();
    // An agency reached its plan's limit: the app offers an upgrade.
    if (res.status === 402 && data.upgrade) window.dispatchEvent(new CustomEvent('plan-limit', { detail: { message: data.error, code: data.code } }));
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data;
}

// Files: send raw bytes (uploads) or fetch them as a Blob (downloads).
export async function sendFile(path, blob, { timeoutMs = 120000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { Accept: 'application/json', 'Content-Type': 'application/octet-stream' };
  if (session.token) headers.Authorization = 'Bearer ' + session.token;
  let res;
  try { res = await fetch(apiBase() + path, { method: 'POST', headers, body: blob, signal: ctrl.signal }); }
  catch { throw new ApiError(navigator.onLine ? 'The upload did not finish. Please try again.' : 'You are offline.', 0); }
  finally { clearTimeout(timer); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status === 413 ? 'That file is too big (10 MB at most).' : data.error || `Upload failed (${res.status})`, res.status);
  return data;
}

export async function getBlob(path) {
  const headers = {};
  if (session.token) headers.Authorization = 'Bearer ' + session.token;
  const res = await fetch(apiBase() + path, { headers });
  if (!res.ok) throw new ApiError(`Could not open the file (${res.status})`, res.status);
  return res.blob();
}

export const get = (p, o) => request(p, o);
export const post = (p, body, o) => request(p, { ...o, method: 'POST', body });
export const patch = (p, body, o) => request(p, { ...o, method: 'PATCH', body });
export const put = (p, body, o) => request(p, { ...o, method: 'PUT', body });
export const del = (p, o) => request(p, { ...o, method: 'DELETE' });

// ── Offline queue ──────────────────────────────────────────────────────────
// Only for actions where "late" is still far better than "never".
export async function sendOrQueue(path, method, body) {
  try {
    return { sent: true, data: await request(path, { method, body }) };
  } catch (e) {
    if (e.status !== 0) throw e; // a real refusal from the server is not retried
    const q = store.get(QUEUE_KEY, []);
    q.push({ path, method, body, at: Date.now() });
    store.set(QUEUE_KEY, q.slice(-50));
    return { sent: false, queued: true };
  }
}

export async function flushQueue() {
  const q = store.get(QUEUE_KEY, []);
  if (!q.length || !session.signedIn) return 0;
  const left = [];
  let sent = 0;
  for (const item of q) {
    try { await request(item.path, { method: item.method, body: item.body }); sent++; }
    catch (e) { if (e.status === 0) left.push(item); }
  }
  store.set(QUEUE_KEY, left);
  return sent;
}
export const queuedCount = () => store.get(QUEUE_KEY, []).length;
