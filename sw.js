// Offline support. Network first (so updates show at once), cache as fallback.
const CACHE = 'meal-tracking-v15';
const FILES = ['./', 'index.html', 'styles.css', 'db.js', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'vendor/zxing.min.js', 'vendor/supabase.min.js', 'backend.js', 'auth.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // Cloud data and login (Supabase) always go to the network, never to the cache.
  if (new URL(e.request.url).hostname.endsWith('.supabase.co')) return;
  e.respondWith(
    // Same-origin files skip the browser's HTTP cache, so a new release shows at once.
    fetch(e.request, new URL(e.request.url).origin === self.location.origin ? { cache: 'no-cache' } : {}).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
