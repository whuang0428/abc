import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioBus } from '../src/audio.ts';
import { WORDS } from '../src/content.ts';

class FakeGain {
  gain = { value: 0 };
  disconnected = false;
  connect() { return this; }
  disconnect() { this.disconnected = true; }
}

class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  started = false;
  stopped = false;
  disconnected = false;
  connect(gain: FakeGain) { return gain; }
  start() { this.started = true; }
  stop() { this.stopped = true; }
  disconnect() { this.disconnected = true; }
  finish() { this.onended?.(); }
}

class FakeAudioContext {
  state = 'running';
  destination = {};
  sources: FakeSource[] = [];
  async resume() { this.state = 'running'; }
  async decodeAudioData(data: ArrayBuffer) { return { data }; }
  createGain() { return new FakeGain(); }
  createBufferSource() {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(t: { after: (fn: () => void) => void }) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const previousFetch = globalThis.fetch;
  const context = new FakeAudioContext();
  const requests: string[] = [];
  const responses = new Map<string, Promise<Response>>();
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true, writable: true, value: class { constructor() { return context; } },
  });
  globalThis.fetch = async input => {
    const url = String(input);
    requests.push(url);
    return responses.get(url) ?? new Response(new Uint8Array([1, 2, 3, 4]));
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (descriptor) Object.defineProperty(globalThis, 'AudioContext', descriptor);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  });
  return { bus: new AudioBus(), context, requests, responses };
}

async function audioReady() {
  // Let fetch, arrayBuffer, decoding and source creation settle without a timer delay.
  await new Promise<void>(resolve => setImmediate(resolve));
}

test('a word completes only after its source naturally ends and reuses its decoded audio', async t => {
  const { bus, context, requests } = setup(t);
  let settled = false;
  const first = bus.say(WORDS[0]).then(completed => { settled = true; return completed; });
  await audioReady();
  assert.equal(settled, false);
  assert.equal(context.sources[0].started, true);
  context.sources[0].finish();
  assert.equal(await first, true);
  assert.equal(context.sources[0].disconnected, true);
  const replay = bus.say(WORDS[0]);
  await audioReady();
  context.sources[1].finish();
  assert.equal(await replay, true);
  assert.equal(requests.length, 1);
});

test('stopping a playing word reports cancellation instead of completing its learning gate', async t => {
  const { bus, context } = setup(t);
  const playback = bus.say(WORDS[0]);
  await audioReady();
  bus.stop();
  assert.equal(await playback, false);
  assert.equal(context.sources[0].stopped, true);
  assert.equal(context.sources[0].disconnected, true);
  assert.equal(context.sources[0].onended, null);
});

test('stopping while loading prevents delayed playback after navigation', async t => {
  const { bus, context, responses } = setup(t);
  const response = deferred<Response>();
  responses.set(`./${WORDS[0].audio}`, response.promise);
  const playback = bus.say(WORDS[0]);
  await audioReady();
  bus.stop();
  response.resolve(new Response(new Uint8Array([1, 2, 3, 4])));
  assert.equal(await playback, false);
  assert.equal(context.sources.length, 0);
});

test('rapid word changes stop the old word immediately and only play the latest request', async t => {
  const { bus, context, responses } = setup(t);
  const first = bus.say(WORDS[0]);
  await audioReady();
  const delayedResponse = deferred<Response>();
  responses.set(`./${WORDS[1].audio}`, delayedResponse.promise);
  const second = bus.say(WORDS[1]);
  assert.equal(context.sources[0].stopped, true);
  assert.equal(await first, false);
  const third = bus.say(WORDS[2]);
  await audioReady();
  assert.equal(context.sources.length, 2);
  delayedResponse.resolve(new Response(new Uint8Array([1, 2, 3, 4])));
  assert.equal(await second, false);
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[1].stopped, false);
  context.sources[1].finish();
  assert.equal(await third, true);
});

test('an active load failure rejects but a superseded failure remains cancelled', async t => {
  const { bus, context, responses } = setup(t);
  responses.set(`./${WORDS[0].audio}`, Promise.resolve(new Response(null, { status: 503 })));
  await assert.rejects(bus.say(WORDS[0]), /声音没有加载成功/);
  const response = deferred<Response>();
  responses.set(`./${WORDS[1].audio}`, response.promise);
  const cancelled = bus.say(WORDS[1]);
  await audioReady();
  bus.stop();
  response.resolve(new Response(null, { status: 503 }));
  assert.equal(await cancelled, false);
  assert.equal(context.sources.length, 0);
});
