// sw.js: offline mode's service worker. Lets the app open with no signal.
//   App files (same site)  network first, so you always get the latest when online;
//                          the saved copy when offline (or after 4 s of weak signal).
//   Leaflet (unpkg)        saved once (the URL includes the exact version).
//   Map tiles (OSM)        tiles you have already looked at are kept (up to ~800, about
//                          20 MB). Nothing is downloaded in advance: OpenStreetMap's tile
//                          policy forbids bulk downloading.
// Calls to Apps Script are POSTs and pass straight through (the app's outbox handles them).

const VERSION = 'v12.1';
const APP_CACHE = 'rt-app-' + VERSION;
const LIB_CACHE = 'rt-libs';
const TILE_CACHE = 'rt-tiles';
const MAX_TILES = 800;

const APP_FILES = [
  './', './index.html', './manifest.webmanifest', './css/styles.css', './css/app.css',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './js/api.js', './js/app.js', './js/auth.js', './js/checkin.js', './js/colour-key.js', './js/config.js', './js/filters.js', './js/geo.js', './js/home.js', './js/import.js', './js/links.js', './js/list-screen.js', './js/map-screen.js', './js/map.js', './js/matchday.js', './js/outbox.js', './js/pacing.js', './js/place-card.js', './js/place-form.js', './js/rate-form.js', './js/recap.js', './js/route-plan.js', './js/route-planner.js', './js/route-screen.js', './js/settings-screen.js', './js/store.js', './js/trip-edit.js', './js/trip-screen.js', './js/ui.js', 
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    // One by one, so a single missing file does not stop the rest being saved.
    await Promise.all(APP_FILES.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('rt-app-') && key !== APP_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'tile.openstreetmap.org') { event.respondWith(cacheFirst(TILE_CACHE, req, true)); return; }
  if (url.hostname === 'unpkg.com') { event.respondWith(cacheFirst(LIB_CACHE, req, false)); return; }
  if (url.origin === self.location.origin) { event.respondWith(networkFirst(req)); }
  // Anything else (Google sign-in, Google Maps links) goes to the network as normal.
});

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  const key = req.mode === 'navigate' ? './index.html' : req;
  try {
    const res = await withTimeout(fetch(req), 4000);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch {
    const hit = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = await cache.match('./');
      if (shell) return shell;
    }
    return new Response('Offline and not saved on this phone yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

let tilePuts = 0;
async function cacheFirst(name, req, isTile) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') {
      await cache.put(req, res.clone());
      if (isTile && ++tilePuts % 40 === 0) trimTiles(cache);
    }
    return res;
  } catch (err) {
    // A tile we never saw: Leaflet shows a blank square, which is fine.
    return new Response('', { status: 504 });
  }
}

/** Keep the newest MAX_TILES tiles (cache keys come back oldest first). */
async function trimTiles(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
