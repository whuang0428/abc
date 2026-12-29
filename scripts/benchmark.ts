import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { LESSON_SIZE } from '../src/content.ts';
import { PRESSURE_LEVELS, simulatePlay } from './simulate.ts';

// The longer campaign has a different workload from previous versions.
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const samples: number[] = [];
let expectedResults = '';
let simulatedFrames = 0;
let simulatedSeconds = 0;
for (let round = 0; round < 9; round++) {
  const started = performance.now();
  const results = Array.from({ length: 24 }, (_, index) => simulatePlay({
    ...PRESSURE_LEVELS[Math.min(index, 5)], seed: index, accuracy: 1, lesson: true,
    responseSeconds: 6, wallUnlocked: index >= 2, step: 1 / 60,
  }));
  const milliseconds = performance.now() - started;
  for (const result of results) {
    assert.equal(result.outcome, 'won');
    assert.equal(result.answers, LESSON_SIZE);
  }
  const serialized = JSON.stringify(results);
  if (round === 0) {
    expectedResults = serialized;
    simulatedFrames = results.reduce((sum, result) => sum + result.frames, 0);
    simulatedSeconds = results.reduce((sum, result) => sum + result.activeSeconds, 0);
  } else assert.equal(serialized, expectedResults, 'Fixed seeds and actions must reproduce identical outcomes');
  if (round >= 2) samples.push(milliseconds);
}
const medianMs = median(samples);
console.log(JSON.stringify({
  node: process.version, version: 4, workload: `${LESSON_SIZE}-word campaign`, warmups: 2, samples: samples.length,
  caveat: 'Node CPU benchmark of the battle engine plus deterministic gardening and question scheduling. No browser, rendering, audio, network or FPS is measured.',
  gamesPerSample: 24, framesPerSample: simulatedFrames, activeSecondsPerSample: simulatedSeconds,
  medianMs, minMs: Math.min(...samples), maxMs: Math.max(...samples),
  microsecondsPerSimulatedFrame: medianMs * 1000 / simulatedFrames,
}, null, 2));
