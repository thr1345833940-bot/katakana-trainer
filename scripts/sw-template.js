const scope = self.registration.scope;
const prefix = 'katakana-trainer:' + scope + ':';
const cacheName = prefix + __BUILD_ID__;
const index = new URL('index.html', scope).href;
const assets = __PRECACHE_FILES__.map((file) => new URL(file, scope).href);
const assetUrls = new Set(assets);
const offlineCache = caches.open(cacheName);

self.addEventListener('install', (event) => {
  event.waitUntil(offlineCache.then((cache) =>
    cache.addAll(assets.map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(prefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    const rootPath = new URL(scope).pathname;
    if (url.pathname !== rootPath && url.pathname !== rootPath + 'index.html') return;
    event.respondWith(offlineCache.then((cache) => cache.match(index)).then((page) => page ?? fetch(request)));
  } else if (assetUrls.has(url.href)) {
    event.respondWith(offlineCache.then((cache) => cache.match(request)).then((response) => response ?? fetch(request)));
  }
});
