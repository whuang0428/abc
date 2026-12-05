import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { performance } from 'node:perf_hooks';
import { Battle } from '../src/battle.ts';
import { createHarness } from '../tests/helpers/game-harness.ts';

// Deterministic CPU/DOM-call microbenchmark, NOT a browser FPS or load-time test.
// The same DOM substitute and current simulation drive both renderer versions.
const revision = process.argv[2] ?? '0b33e7a';
const root = new URL('../', import.meta.url);
const baseline = (file: string) => execFileSync('git', ['show', `${revision}:${file}`], { cwd: root, encoding: 'utf8' });
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const versions = {
  baseline: baseline('src/main.ts'),
  current: readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8'),
};
const samples: Record<string, number[]> = { baseline: [], current: [] };
const calls: Record<string, { writes: number; queries: number }> = {};
const idle: Record<string, { home: number; ready: number; paused: number }> = {};

async function renderSample(source: string) {
  const h = createHarness(source);
  const home = h.raf.size;
  await h.prepareBattle();
  const ready = h.raf.size;
  h.api.begin(); h.api.audio.finish();
  h.api.drawBattle();
  assert.equal(h.document.querySelectorAll('.plant-card').length, 3);
  assert.equal(h.document.querySelectorAll('.plant-slot').length, 15);
  h.document.resetCounts();
  const start = performance.now();
  for (let frame = 0; frame < 3600; frame++) {
    h.api.state().battle!.update(1 / 60);
    h.api.drawBattle();
  }
  const milliseconds = performance.now() - start;
  const { writes, queries } = h.document.counts;
  assert.ok(Math.abs(h.api.state().battle!.state.elapsed - 60) < 1e-7);
  const finalState = JSON.stringify(h.api.state().battle!.state);
  h.api.pause();
  const paused = h.raf.size;
  h.api.home();
  return { milliseconds, calls: { writes, queries }, idle: { home, ready, paused }, finalState };
}

let expectedState: string | undefined;
for (let round = 0; round < 9; round++) {
  const order = round % 2 ? ['current', 'baseline'] as const : ['baseline', 'current'] as const;
  for (const name of order) {
    const result = await renderSample(versions[name]);
    expectedState ??= result.finalState;
    assert.equal(result.finalState, expectedState, 'Both renderers receive identical simulation state');
    if (round >= 2) samples[name].push(result.milliseconds); // Two warmups, seven measured samples.
    calls[name] = result.calls; idle[name] = result.idle;
  }
}

// Load both engines as modules in the same realm. This isolates simulation from
// the renderer's VM and DOM instrumentation without writing temporary files.
const engine = async (source: string): Promise<typeof Battle> => (await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString('base64')}`)).Battle;
const engines = { baseline: await engine(baseline('src/battle.ts')), current: await engine(readFileSync(new URL('../src/battle.ts', import.meta.url), 'utf8')) };
const engineSamples: Record<string, number[]> = { baseline: [], current: [] };
function simulate(Ctor: typeof Battle) {
  let frames = 0;
  for (let game = 0; game < 150; game++) {
    const b = new Ctor({ waves: 6, slow: game % 2 === 0 });
    b.plant('sunflower', 0, 1); b.plant('wall', 1, 2); b.start();
    let since = 6; let question = 0;
    while (b.state.phase === 'playing') {
      if (b.canAsk && since >= 6) { b.shoot(`q-${question++}`); since = 0; }
      b.update(1 / 60); since += 1 / 60; frames++;
    }
    assert.equal(b.state.phase, 'won'); assert.equal(b.state.shots, 18);
  }
  return frames;
}
let simulatedFrames = 0;
for (let round = 0; round < 9; round++) for (const name of (round % 2 ? ['current', 'baseline'] : ['baseline', 'current'])) {
  const start = performance.now(); simulatedFrames = simulate(engines[name as keyof typeof engines]);
  if (round >= 2) engineSamples[name].push(performance.now() - start);
}
const speed = (values: Record<string, number[]>) => ({
  baselineMedianMs: median(values.baseline), currentMedianMs: median(values.current),
  ratio: median(values.baseline) / median(values.current),
});
console.log(JSON.stringify({
  node: process.version, baselineRevision: revision, samples: 7,
  caveat: 'Node VM with a shared DOM substitute; API-call counts and instrumented CPU only, not browser FPS.',
  rendering: { seconds: 60, frames: 3600, ...speed(samples), calls, idleScheduledFrames: idle },
  simulation: { gamesPerSample: 150, framesPerSample: simulatedFrames, ...speed(engineSamples) },
}, null, 2));
