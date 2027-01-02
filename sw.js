/* Service worker: makes the app open offline after the first visit.
 * App files: served from cache, refreshed in the background (so updates arrive on the next launch).
 * Bump VERSION when you publish changes to force a clean cache. */
const VERSION = 'tt-1.16.0';
const SHELL = [
  './', './styles.css', './manifest.webmanifest',
  './js/calc.js', './js/gas.js', './js/real.js', './js/tax.js', './js/parser.js', './js/store.js', './js/ocr.js', './js/charts.js', './js/budget.js', './js/app.js',
  './icons/icon-192.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isVendor = req.url.includes('/vendor/');
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
    if (hit) {
      if (!isVendor) e.waitUntil(net.catch(() => {}));   // OCR files never change for a version
      return hit;
    }
    return net;
  }));
});
