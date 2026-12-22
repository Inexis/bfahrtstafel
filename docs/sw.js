/*
 * Abfahrtstafel Zürich – Service Worker
 * ---------------------------------------------------------------------------
 * Cached die App-Hülle (HTML, CSS, JS, Schrift, Icons), damit die App auf dem
 * Handy auch ohne Verbindung startet und wie eine App wirkt.
 *
 * - Gleiche Herkunft (App-Dateien): erst Netz, damit Aktualisierungen sofort
 *   ankommen; ohne Netz kommt der zuletzt gecachte Stand.
 * - Abfahrtsdaten (transport.opendata.ch): werden nie abgefangen – die App
 *   zeigt bei fehlender Verbindung ihre eigenen Hinweise.
 */
const CACHE = 'abfahrtstafel-shell-v5';

const SHELL = [
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './fonts/jersey10-latin.woff2',
  './fonts/jersey10-latin-ext.woff2',
  './fonts/pressstart2p-latin.woff2',
  './fonts/pressstart2p-latin-ext.woff2',
  './fonts/vt323-latin.woff2',
  './fonts/vt323-latin-ext.woff2',
  './fonts/pixelifysans-latin.woff2',
  './fonts/pixelifysans-latin-ext.woff2',
  './icons/logo.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // API & Co. immer direkt ans Netz

  event.respondWith(
    // cache: 'no-cache' umgeht die HTTP-Cache-Dauer von GitHub Pages (10 Min.)
    // und prüft beim Server, ob sich HTML/CSS/JS geändert haben.
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') return caches.match('./index.html');
          return Response.error();
        })
      )
  );
});
