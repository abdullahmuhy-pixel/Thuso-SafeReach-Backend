// Service worker: the app shell works offline; API calls always go to the
// network (the app itself queues SOS, check-in actions and reports).
const CACHE = 'boardright-app-v6';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg',
  'js/app.js', 'js/core/api.js', 'js/core/ui.js', 'js/core/store.js', 'js/core/geo.js', 'js/core/router.js',
  'js/views/home.js', 'js/views/flights.js', 'js/views/appointments.js', 'js/views/safety.js',
  'js/views/trips.js', 'js/views/profile.js', 'desk.html', 'js/desk.js', 'js/desk/views.js', 'js/desk/agency.js', 'js/desk/requests.js', 'js/privacy.js', 'js/core/native.js', 'js/boot-guard.js', 'js/views/documents.js', 'js/views/stays.js', 'js/desk/stays.js', 'js/core/devicefiles.js',
  'data/emergency-numbers.json', 'data/phrases.json', 'data/guide.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Stale-while-revalidate for the shell and data files.
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(e.request);
    const fresh = fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => cached);
    return cached || fresh;
  }));
});
