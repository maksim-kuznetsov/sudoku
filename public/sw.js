const CACHE = 'sudoku-__VERSION__';
const PRECACHE = /*__PRECACHE__*/[];
const matchOptions = { ignoreVary: true };

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('sudoku-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function respond(request) {
  const cache = await caches.open(CACHE);
  if (request.mode !== 'navigate') return (await cache.match(request, matchOptions)) ?? fetch(request);

  let response;
  try {
    response = await fetch(request);
    if (response.status < 500) return response;
  } catch {
    // No network connection.
  }
  return (await cache.match('/', matchOptions)) ?? response ?? Response.error();
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});