const scope = self.registration.scope;
const prefix = 'word-garden:animals:' + scope + '|';
const version = '__MANIFEST_HASH__';
const cacheName = prefix + version;

async function install() {
  const signal = AbortSignal.timeout(60_000);
  const request = (path, integrity) => new Request(path, { cache: 'no-store', redirect: 'error', integrity, signal });
  const response = await fetch(request('offline.json', version));
  if (!response.ok) throw Error();
  const { files } = await response.json();
  const requests = Object.entries(files).map(([url, hash]) => request(url, hash));
  // Cache.addAll is atomic. Even a rollback to the current release must not
  // discard that active cache on an interrupted download.
  const fresh = !await caches.has(cacheName);
  const cache = await caches.open(cacheName);
  try { await cache.addAll(requests); }
  catch (error) {
    if (fresh) await caches.delete(cacheName);
    throw error;
  }
}

self.oninstall = event => event.waitUntil(install());

// A device can evict entries without changing the server's version. Coalesce
// repairs from multiple tabs and report only after the atomic write finishes.
let repair;
self.onmessage = event => {
  const port = event.ports[0];
  if (event.data !== 'repair' || !port || !event.source?.url?.startsWith(scope)) return;
  repair ??= install().finally(() => { repair = null; });
  event.waitUntil(repair.then(() => port.postMessage(true), () => port.postMessage(false)));
};

// Let existing games finish on their own version. No forced reloads.
self.onactivate = event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
  }
  await self.clients.claim();
})());

self.onfetch = event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const key = request.url.split('?')[0] === scope ? 'index.html' : request;
  // The recording URL has a version query. Its bytes are pinned by this pack.
  event.respondWith(caches.match(key, { cacheName, ignoreSearch: true, ignoreVary: true })
    .then(response => response || fetch(request)));
};
