// Change CACHE_NAME with each release so old saved copies are removed. It must end with the
// APP_VERSION in index.html: the app's Check for Update reads the latest version from this line.
const CACHE_NAME = 'feeder-daily-log-v3.985.0';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './slic-directory.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/jspdf.umd.min.js'
];
// On a weak signal, open the saved copy instead of waiting longer than this.
const NETWORK_WAIT_MS = 4000;

// Install - cache core files (skipping the browser's own cache, so they are current)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })));
    })
  );
  self.skipWaiting();
});

// Activate - clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// The app page - newest version when online, saved copy when offline, slow or unavailable.
async function openApp(event) {
  const cache = await caches.open(CACHE_NAME);
  const saved = await cache.match('./');
  const network = fetch(event.request).then(async (response) => {
    if (response.ok && !response.redirected) await cache.put('./', response.clone());
    return response;
  });
  if (!saved) return network;

  // Lets a slow download finish in the background, ready for the next time the app opens.
  event.waitUntil(network.catch(() => {}));
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS));
  const response = await Promise.race([network.catch(() => null), timeout]);
  return response && response.ok ? response : saved;
}

self.addEventListener('fetch', (event) => {
  const { pathname } = new URL(event.request.url);
  if (event.request.mode === 'navigate' && (pathname === '/' || pathname === '/index.html')) {
    event.respondWith(openApp(event));
    return;
  }
  // Everything else - serve from cache first, then network
  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request);
    })
  );
});
