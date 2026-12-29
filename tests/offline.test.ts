import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { BATTLE_ART, gardenFile } from '../src/assets.ts';
import { OFFLINE_WORDS, THEMES, WORDS } from '../src/content.ts';
import { offlineBundle } from '../scripts/offline.mjs';

const scope = 'https://example.test/abc/';
const assets = ['index-A.js', 'defense-B.js', 'index-C.css', 'logo.svg'];
const read = (file: string) => /\.(js|css|html)$/.test(file)
  ? Buffer.from(file) : readFileSync(new URL('../public/' + file, import.meta.url));
const digest = (bytes: Uint8Array) => 'sha256-' + createHash('sha256').update(bytes).digest('base64');

test('the first two lessons cache ten animals, five fruits, both scenes and each shared asset once', () => {
  const reads: string[] = [];
  const bundle = offlineBundle(assets, (path: string) => { reads.push(path); return read(path); });
  assert.deepEqual(offlineBundle([...assets].reverse(), read), bundle);
  const { files } = JSON.parse(bundle.manifest);
  assert.deepEqual(reads, Object.keys(files));
  const animals = WORDS.filter(w => w.theme === 'animals');
  const fruits = WORDS.filter(w => w.theme === 'fruit').slice(0, 5);
  assert.equal(animals.length, 10);
  assert.equal(fruits.length, 5);
  assert.deepEqual(OFFLINE_WORDS, [...animals, ...fruits]);
  assert.equal(reads.filter(file => file === 'assets/words/apple.svg').length, 1);
  assert.deepEqual(new Set(Object.keys(files)), new Set([
    'index.html', 'assets/index-A.js', 'assets/defense-B.js', 'assets/index-C.css', 'fonts/NotoSans-LatinIPA.woff2',
    ...BATTLE_ART.map(gardenFile), 'garden/animals.webp', 'garden/fruit.webp', 'garden/trophy.webp',
    'assets/seed.svg', 'assets/leaf.svg', 'assets/flower.svg', 'assets/sunflower.svg',
    ...OFFLINE_WORDS.flatMap(w => [w.audio, w.image]),
  ]));
  for (const file of Object.keys(files)) assert.equal(files[file], digest(read(file)));
  for (const theme of Object.keys(THEMES)) assert.equal(gardenFile(theme) in files, theme === 'animals' || theme === 'fruit');
  assert.ok(gzipSync(bundle.worker).length < 1_100);
  assert.throws(() => offlineBundle(assets, (file: string) => read(file === 'audio/cat.ogg' ? 'missing' : file)), /ENOENT/);
});

// Execute the shipped script. Model browser-managed integrity checks and
// Cache.addAll's atomic commit; actual offline navigation is a browser check.
type Store = Map<string, Map<string, string>>;
type Respond = (response: Promise<Response>) => void;
type Lifecycle = (event: { waitUntil: (promise: Promise<void>) => void }) => void;

function release(stores: Store, revision: string) {
  const { manifest, worker } = offlineBundle(assets, (file: string) => Buffer.from(file + revision));
  const server = new Map<string, string>([['offline.json', manifest]]);
  for (const path of Object.keys(JSON.parse(manifest).files)) server.set(path, path + revision);
  const fetch = async (request: Request) => {
    const bytes = server.get(request.url.slice(scope.length));
    if (!bytes) throw Error('unavailable');
    if (request.integrity && request.integrity !== digest(Buffer.from(bytes))) throw Error('bad digest');
    return new Response(bytes);
  };
  const caches = {
    has: (name: string) => stores.has(name),
    keys: () => [...stores.keys()],
    delete: (name: string) => stores.delete(name),
    open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      return {
        async addAll(requests: Request[]) {
          const next = new Map<string, string>();
          for (const request of requests) {
            assert.equal(request.cache, 'no-store');
            assert.equal(request.redirect, 'error');
            next.set(request.url, await (await fetch(request)).text());
          }
          stores.set(name, next);
        },
      };
    },
    async match(key: string | Request, options: CacheQueryOptions) {
      const url = typeof key === 'string' ? new URL(key, scope).href : key.url;
      const bytes = stores.get(options.cacheName!)?.get(options.ignoreSearch ? url.split('?')[0] : url);
      return bytes && new Response(bytes);
    },
  };
  let claimed = false;
  const self = {
    registration: { scope }, clients: { claim() { claimed = true; } },
    oninstall: null as Lifecycle | null, onactivate: null as Lifecycle | null,
    onmessage: null as ((event: { data: string; source: { url: string }; ports: Pick<MessagePort, 'postMessage'>[];
      waitUntil: (promise: Promise<void>) => void }) => void) | null,
    onfetch: null as ((event: { request: Request; respondWith: Respond }) => void) | null,
  };
  class ScopedRequest extends Request {
    constructor(path: string, options: RequestInit) { super(new URL(path, scope), options); }
  }
  runInNewContext(worker, { self, caches, fetch, Request: ScopedRequest, AbortSignal });
  return {
    server, worker,
    install: () => new Promise<void>(waitUntil => self.oninstall!({ waitUntil })),
    activate: () => new Promise<void>(waitUntil => self.onactivate!({ waitUntil })),
    claimed: () => claimed,
    async repair() {
      let result: unknown;
      await new Promise<void>(waitUntil => self.onmessage!({ data: 'repair', source: { url: scope },
        ports: [{ postMessage(value) { result = value; } }], waitUntil }));
      return result;
    },
    get(path: string, method = 'GET') {
      let reply: Promise<string> | undefined;
      self.onfetch!({ request: new Request(new URL(path, scope), { method }),
        respondWith(promise) { reply = promise.then(response => response.text()); } });
      return reply;
    },
  };
}

test('offline navigation, recording queries, fonts and lazy battle work under a subdirectory', async () => {
  const page = release(new Map(), '1');
  await page.install();
  assert.equal(page.claimed(), false);
  await page.activate();
  assert.ok(page.claimed());
  page.server.clear();
  for (const path of ['', '?home', 'index.html']) assert.equal(await page.get(path), 'index.html1');
  for (const path of ['fonts/NotoSans-LatinIPA.woff2', 'assets/defense-B.js', 'garden/fruit.webp',
    ...OFFLINE_WORDS.flatMap(w => [w.image, w.audio + '?v=commons-20261205'])]) {
    assert.equal(await page.get(path), path.split('?')[0] + '1');
  }
  assert.equal(page.get('/other/'), undefined);
  assert.equal(page.get('index.html', 'POST'), undefined);
  page.server.set('audio/mango.ogg', 'online');
  assert.equal(await page.get('audio/mango.ogg'), 'online');
  page.server.clear();
  await assert.rejects(page.get('audio/mango.ogg')!, /unavailable/);
});

test('invalid or interrupted updates preserve the active pack, retry stages a complete replacement', async () => {
  const stores: Store = new Map([['word-garden:animals:https://example.test/abc/other/|x', new Map()]]);
  const old = release(stores, '1');
  const next = release(stores, '2');
  assert.notEqual(next.worker, old.worker);
  await old.install();
  await old.activate();
  const before = [...stores.keys()];
  for (const path of ['offline.json', 'audio/dog.ogg', 'audio/peach.ogg', 'garden/zombie-poses.webp']) {
    const value = next.server.get(path)!;
    if (path === 'garden/zombie-poses.webp') next.server.delete(path);
    else next.server.set(path, value.slice(0, -1) + 'x');
    await assert.rejects(next.install(), /bad digest|unavailable/);
    assert.deepEqual([...stores.keys()], before);
    assert.equal(await old.get('audio/dog.ogg'), 'audio/dog.ogg1');
    assert.equal(await old.get('audio/peach.ogg'), 'audio/peach.ogg1');
    next.server.set(path, value);
  }
  await next.install();
  assert.equal(stores.size, 3);
  assert.equal(await old.get(''), 'index.html1');
  await next.activate();
  assert.equal(await next.get(''), 'index.html2');
  assert.equal(stores.size, 2);
  assert.ok(stores.has(before[0]));
  assert.ok(!stores.has(before[1]));
  next.server.clear();
  await assert.rejects(next.install(), /unavailable/);
  assert.equal(await next.get('audio/dog.ogg'), 'audio/dog.ogg2');
});

test('an animal-only cache remains usable until the expanded pack activates', async () => {
  const legacy = 'word-garden:animals:' + scope + '|old';
  const stores: Store = new Map([[legacy, new Map([[scope + 'audio/cow.ogg', 'cow']])]]);
  const next = release(stores, '2');
  next.server.delete('audio/apple.ogg');
  await assert.rejects(next.install(), /unavailable/);
  assert.equal(stores.get(legacy)?.get(scope + 'audio/cow.ogg'), 'cow');
  next.server.set('audio/apple.ogg', 'audio/apple.ogg2');
  await next.install();
  assert.ok(stores.has(legacy));
  await next.activate();
  assert.ok(!stores.has(legacy));
  next.server.clear();
  assert.equal(await next.get('audio/cow.ogg'), 'audio/cow.ogg2');
  assert.equal(await next.get('audio/apple.ogg'), 'audio/apple.ogg2');
});

test('repair restores evicted entries without replacing still usable files on a failed retry', async () => {
  const stores: Store = new Map();
  const page = release(stores, '1');
  await page.install();
  await page.activate();
  const active = [...stores.values()][0];
  assert.ok(active.delete(scope + 'audio/dog.ogg'));
  page.server.delete('audio/dog.ogg');
  assert.equal(await page.repair(), false);
  assert.equal(await page.get('audio/cow.ogg'), 'audio/cow.ogg1');
  await assert.rejects(page.get('audio/dog.ogg')!, /unavailable/);
  page.server.set('audio/dog.ogg', 'audio/dog.ogg1');
  assert.deepEqual(await Promise.all([page.repair(), page.repair()]), [true, true]);
  page.server.clear();
  assert.equal(await page.get('audio/dog.ogg?v=1'), 'audio/dog.ogg1');
});
