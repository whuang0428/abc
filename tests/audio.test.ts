import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioBus } from '../src/audio.ts';
import { WORDS } from '../src/content.ts';

class FakeGain {
  gain = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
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
  connectedGain: FakeGain | null = null;
  connect(gain: FakeGain) { this.connectedGain = gain; return gain; }
  start() { this.started = true; }
  stop() { this.stopped = true; }
  disconnect() { this.disconnected = true; }
  finish() { this.onended?.(); }
}

class FakeAudioContext {
  state = 'running';
  onstatechange: (() => void) | null = null;
  currentTime = 0;
  destination = {};
  sources: FakeSource[] = [];
  oscillators: Array<FakeSource & { frequency: { value: number }; type: string }> = [];
  decodes = 0;
  channels = [new Float32Array(480)];
  reads = 0;
  async resume() { this.state = 'running'; }
  async decodeAudioData(data: ArrayBuffer) {
    this.decodes++;
    const channels = this.channels;
    return {
      data, numberOfChannels: channels.length, sampleRate: 48_000,
      getChannelData: (i: number) => { this.reads++; return channels[i]; },
    };
  }
  createGain() { return new FakeGain(); }
  createOscillator() {
    const oscillator = Object.assign(new FakeSource(), { frequency: { value: 0 }, type: '' });
    this.oscillators.push(oscillator);
    return oscillator;
  }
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
  const signals: Array<AbortSignal | null | undefined> = [];
  const responses = new Map<string, Promise<Response>>();
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true, writable: true, value: class { constructor() { return context; } },
  });
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    signals.push(init?.signal);
    return responses.get(url) ?? new Response(new Uint8Array([1, 2, 3, 4]));
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (descriptor) Object.defineProperty(globalThis, 'AudioContext', descriptor);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  });
  return { bus: new AudioBus(), context, requests, signals, responses };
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
  assert.deepEqual(requests, [`./${WORDS[0].audio}?v=commons-20261205`]);
  assert.equal(context.reads, 1, 'Gain is measured once and cached with the decoded word');
  assert.equal(context.sources[1].buffer, context.sources[0].buffer);
});

test('quiet and loud words approach the same RMS without boosting long silent gaps', async t => {
  const { bus, context } = setup(t);
  for (const [i, level] of [0.03, 0.25].entries()) {
    const data = new Float32Array(480 * 30);
    data.fill(level, 480, 960);
    const original = data.slice();
    context.channels = [data];
    const playing = bus.say(WORDS[i]);
    await audioReady();
    const source = context.sources[i];
    assert.ok(Math.abs(source.connectedGain!.gain.value * level - 0.076) < 1e-6);
    assert.deepEqual(data, original, 'The decoded samples are unchanged');
    source.finish();
    assert.equal(await playing, true);
  }
});

test('silent and low-noise buffers stay unboosted, quiet words are capped and stereo peaks have headroom', async t => {
  const { bus, context } = setup(t);
  const flat = (v: number) => new Float32Array(960).fill(v);
  const right = flat(0.03);
  right[right.length - 1] = -1.125;
  const cases = [
    { channels: [flat(0)], expected: 0.85 },
    { channels: [flat(0.005)], expected: 0.85 },
    { channels: [flat(0.015)], expected: 3.4 },
    { channels: [flat(0.03), right], expected: 0.8 / 1.125 },
  ];
  for (const [i, { channels, expected }] of cases.entries()) {
    context.channels = channels;
    const playing = bus.say(WORDS[i]);
    await audioReady();
    const source = context.sources[i];
    assert.equal(source.connectedGain!.gain.value, expected);
    source.finish();
    assert.equal(await playing, true);
  }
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
  responses.set(`./${WORDS[0].audio}?v=commons-20261205`, response.promise);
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
  responses.set(`./${WORDS[1].audio}?v=commons-20261205`, delayedResponse.promise);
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
  responses.set(`./${WORDS[0].audio}?v=commons-20261205`, Promise.resolve(new Response(null, { status: 503 })));
  await assert.rejects(bus.say(WORDS[0]), /声音没有加载成功/);
  const response = deferred<Response>();
  responses.set(`./${WORDS[1].audio}?v=commons-20261205`, response.promise);
  const cancelled = bus.say(WORDS[1]);
  await audioReady();
  bus.stop();
  response.resolve(new Response(null, { status: 503 }));
  assert.equal(await cancelled, false);
  assert.equal(context.sources.length, 0);
});

test('overlapping preload and rapid replays share one download and one decode', async t => {
  const { bus, context, requests, responses } = setup(t);
  const response = deferred<Response>();
  responses.set(`./${WORDS[0].audio}?v=commons-20261205`, response.promise);
  const preload = bus.prepare([WORDS[0], WORDS[0]]);
  const playback = Array.from({ length: 20 }, () => bus.say(WORDS[0]));
  await audioReady();
  assert.equal(requests.length, 1);
  response.resolve(new Response(new Uint8Array([1, 2, 3, 4])));
  await preload; await audioReady();
  assert.equal(context.decodes, 1);
  assert.equal(context.sources.length, 1);
  context.sources[0].finish();
  assert.deepEqual(await Promise.all(playback), [...Array(19).fill(false), true]);
});

test('an unresponsive load times out, aborts the request and permits a fresh retry', async t => {
  const { bus, context, responses, requests, signals } = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delayed = deferred<Response>();
  responses.set(`./${WORDS[0].audio}?v=commons-20261205`, delayed.promise);
  const failed = assert.rejects(bus.say(WORDS[0]), /超时/);
  await audioReady();
  t.mock.timers.tick(15_000);
  await failed;
  assert.equal(signals[0]?.aborted, true);
  responses.delete(`./${WORDS[0].audio}?v=commons-20261205`);
  const retry = bus.say(WORDS[0]);
  await audioReady();
  assert.equal(requests.length, 2);
  assert.equal(context.sources.length, 1);
  context.sources[0].finish();
  assert.equal(await retry, true);
  delayed.resolve(new Response(new Uint8Array([1, 2, 3, 4])));
  await audioReady();
  assert.equal(context.sources.length, 1, 'A late timed-out response must not start another word');
});

test('short sound effects disconnect both nodes after playback', async t => {
  const { bus, context } = setup(t);
  await bus.unlock();
  bus.effect('correct');
  assert.equal(context.oscillators.length, 2);
  for (const oscillator of context.oscillators) {
    oscillator.finish();
    assert.equal(oscillator.disconnected, true);
    assert.equal(oscillator.connectedGain?.disconnected, true);
  }
  bus.effect('volley');
  assert.equal(context.oscillators.length, 3);
  context.oscillators[2].finish();
  bus.sfx = false;
  bus.effect('correct');
  bus.effect('volley');
  assert.equal(context.oscillators.length, 3);
});

test('system audio interruption rejects the active word and a user retry can complete', async t => {
  const { bus, context } = setup(t);
  const interrupted = assert.rejects(bus.say(WORDS[0]), /系统暂停/);
  await audioReady();
  context.state = 'interrupted';
  context.onstatechange?.();
  await interrupted;
  assert.equal(context.sources[0].stopped, true);
  assert.equal(context.sources[0].connectedGain?.disconnected, true);
  const retry = bus.say(WORDS[0]);
  await audioReady();
  assert.equal(context.state, 'running');
  context.sources[1].finish();
  assert.equal(await retry, true);

  const cancelled = bus.say(WORDS[0]);
  await audioReady();
  bus.stop();
  context.state = 'suspended';
  context.onstatechange?.();
  assert.equal(await cancelled, false, 'Normal hidden-page cancellation must not become a playback error');
});

test('interruption while loading never starts an inaudible source in a suspended context', async t => {
  const { bus, context, responses } = setup(t);
  const response = deferred<Response>();
  responses.set(`./${WORDS[0].audio}?v=commons-20261205`, response.promise);
  const interrupted = assert.rejects(bus.say(WORDS[0]), /系统暂停/);
  await audioReady();
  context.state = 'suspended';
  context.onstatechange?.();
  response.resolve(new Response(new Uint8Array([1, 2, 3, 4])));
  await interrupted;
  assert.equal(context.sources.length, 0);
});

test('a stalled decoder also times out and frees the loading entry for retry', async t => {
  const { bus, context, requests } = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const decoded = deferred<Awaited<ReturnType<FakeAudioContext['decodeAudioData']>>>();
  const decode = context.decodeAudioData.bind(context);
  context.decodeAudioData = () => decoded.promise;
  const failed = assert.rejects(bus.say(WORDS[0]), /超时/);
  await audioReady();
  t.mock.timers.tick(15_000);
  await failed;
  context.decodeAudioData = decode;
  const retry = bus.say(WORDS[0]);
  await audioReady();
  assert.equal(requests.length, 2);
  context.sources[0].finish();
  assert.equal(await retry, true);
  decoded.resolve(await decode(new ArrayBuffer(0)));
  await audioReady();
  assert.equal(context.sources.length, 1);
});

test('a blocked context resume has a deadline and can be retried from a later user gesture', async t => {
  const { bus, context, requests } = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  context.state = 'suspended';
  const resume = context.resume.bind(context);
  const blocked = deferred<void>();
  context.resume = () => blocked.promise;
  const failed = assert.rejects(bus.say(WORDS[0]), /超时/);
  await audioReady();
  t.mock.timers.tick(15_000);
  await failed;
  assert.equal(requests.length, 0);
  context.resume = resume;
  const retry = bus.say(WORDS[0]);
  await audioReady();
  context.sources[0].finish();
  assert.equal(await retry, true);
  blocked.resolve();
  await audioReady();
  assert.equal(context.sources.length, 1);
});
