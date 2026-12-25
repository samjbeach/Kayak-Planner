// Keeps the app itself available offline. Forecasts are not cached here:
// the app saves the last one it fetched and shows it when there is no signal.
// The beta copy at /beta/ keeps its own cache, so neither copy clears the other's.
const PREFIX = self.registration.scope.includes('/beta/') ? 'kayak-beta-' : 'kayak-v';
const CACHE = PREFIX + '11';
const SHELL = ['./', 'index.html', 'app.js?v=11', 'map.js?v=11', 'launches.js?v=11', 'saved.js?v=11', 'data/boat-ramps.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first so updates arrive; fall back to the cached copy offline.
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./')))
  );
});
