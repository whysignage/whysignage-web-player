const CACHE_PREFIX = 'whysignage-web-player-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v2.32.0-r1';
const SHELL_URL = new URL('./index.html', self.location.href);
const SHELL_ROOT = new URL('./', SHELL_URL);
const CORE_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_SHELL_ASSETS)).then(() => {
      // Only activate immediately on first-ever installation; when an existing
      // signage session is already active, stage silently in WAITING state until
      // the player explicitly authorizes WHYSIGNAGE_SKIP_WAITING during an off-duty window.
      if (!self.registration || !self.registration.active) {
        return self.skipWaiting();
      }
      return undefined;
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'WHYSIGNAGE_SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Pairing links carry parameters consumed by the page. Return the same
    // canonical document without storing (or redirecting away from) that URL.
    if (url.pathname !== SHELL_ROOT.pathname && url.pathname !== SHELL_URL.pathname) return;
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => cache.match(SHELL_URL.href))
        .then((shell) => shell || fetch(req, { cache: 'no-store' }))
    );
    return;
  }

  // Cache only static player assets, never API traffic or parameterized requests.
  if (url.search || !url.pathname.startsWith(SHELL_ROOT.pathname)) return;
  const path = url.pathname.slice(SHELL_ROOT.pathname.length);
  const isStatic = path === 'manifest.webmanifest' || path === 'icon.svg' ||
    /^(?:assets|chunks)\/[\w-]+-[\w-]+\.(?:js|css)$/.test(path);
  if (!isStatic) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => cache.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then(async (resp) => {
        if (resp && resp.ok && resp.type === 'basic' && !resp.redirected) {
          // A storage error must not prevent playback while online.
          try { await cache.put(req, resp.clone()); } catch {}
        }
        return resp;
      });
    }))
  );
});
