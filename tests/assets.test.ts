import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BATTLE_ART, gardenFile, preloadImages } from '../src/assets.ts';
import { THEMES } from '../src/content.ts';

test('shared art, victory trophy and twelve optional ornaments are separate WebP files', () => {
  const names = new Set([...BATTLE_ART, 'trophy', ...Object.keys(THEMES)]);
  assert.equal(names.size, BATTLE_ART.length + 1 + Object.keys(THEMES).length);
  for (const name of names) {
    const bytes = readFileSync(new URL('../public/' + gardenFile(name), import.meta.url));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', name);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', name);
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, name);
  }
});

test('the preloaded pose strips fit the complete walking, biting and firing cycles', () => {
  for (const [name, frames] of [['zombie-poses', 8 + 6], ['shooter-poses', 4]] as const) {
    assert.ok(BATTLE_ART.includes(name));
    const bytes = readFileSync(new URL('../public/' + gardenFile(name), import.meta.url));
    // Extended WebP stores the canvas dimensions minus one as 24-bit integers.
    assert.equal(bytes.toString('ascii', 12, 16), 'VP8X');
    assert.ok(bytes[20] & 0x10, 'transparent poses');
    assert.equal(bytes.readUIntLE(24, 3) + 1, frames * 224);
    assert.equal(bytes.readUIntLE(27, 3) + 1, 192);
  }
});

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';
  naturalWidth = 0;
  cancelled = false;
  removeAttribute(name: string) { assert.equal(name, 'src'); this.src = ''; this.cancelled = true; }
  finish() { this.naturalWidth = 64; this.onload?.(); }
}

function setup(t: { after: (fn: () => void) => void }) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  const created: FakeImage[] = [];
  Object.defineProperty(globalThis, 'Image', {
    configurable: true, writable: true,
    value: class extends FakeImage { constructor() { super(); created.push(this); } },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Image', descriptor);
    else Reflect.deleteProperty(globalThis, 'Image');
  });
  return created;
}

test('image preloading waits for actual load and shares concurrent and successful URLs', async t => {
  const created = setup(t);
  let ready = false;
  const first = preloadImages(['test/shared.svg', 'test/shared.svg']).then(() => { ready = true; });
  const second = preloadImages(['test/shared.svg']);
  assert.equal(created.length, 1);
  assert.equal(ready, false);
  assert.equal(created[0].src, 'test/shared.svg');
  created[0].finish();
  await Promise.all([first, second]);
  assert.equal(ready, true);
  assert.equal(created[0].onload, null);
  assert.equal(created[0].onerror, null);
  await preloadImages(['test/shared.svg']);
  assert.equal(created.length, 1);
});

test('failed image loads reject all waiters and permit a fresh retry', async t => {
  const created = setup(t);
  const first = assert.rejects(preloadImages(['test/retry.svg']), /加载失败/);
  const second = assert.rejects(preloadImages(['test/retry.svg']), /加载失败/);
  assert.equal(created.length, 1);
  created[0].onerror?.();
  await Promise.all([first, second]);
  assert.equal(created[0].cancelled, true);
  assert.equal(created[0].onload, null);
  const retry = preloadImages(['test/retry.svg']);
  assert.equal(created.length, 2);
  created[1].finish();
  await retry;
});

test('image timeout cancels the request and a late callback cannot complete or replace its retry', async t => {
  const created = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = assert.rejects(preloadImages(['test/timeout.svg']), /超时/);
  const lateLoad = created[0].onload!;
  t.mock.timers.tick(15_000);
  await failed;
  assert.equal(created[0].cancelled, true);
  assert.equal(created[0].src, '');
  assert.equal(created[0].onload, null);
  assert.equal(created[0].onerror, null);
  let ready = false;
  const retry = preloadImages(['test/timeout.svg']).then(() => { ready = true; });
  assert.equal(created.length, 2);
  created[0].naturalWidth = 64;
  lateLoad();
  await Promise.resolve();
  assert.equal(ready, false);
  created[1].finish();
  await retry;
  assert.equal(ready, true);
  await preloadImages(['test/timeout.svg']);
  assert.equal(created.length, 2);
});

test('all requested images must load and zero-width results are treated as failures', async t => {
  const created = setup(t);
  const failed = assert.rejects(preloadImages(['test/good.svg', 'test/empty.svg']), /无法显示/);
  assert.equal(created.length, 2);
  created[0].finish();
  created[1].onload?.();
  await failed;
  const retry = preloadImages(['test/good.svg', 'test/empty.svg']);
  assert.equal(created.length, 3);
  created[2].finish();
  await retry;
  await preloadImages([]);
});
