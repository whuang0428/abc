import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { freshProgress } from '../src/progress.ts';
import { simulatePlay, PRESSURE_LEVELS } from '../scripts/simulate.ts';

type Harness = ReturnType<typeof createHarness>;
const step = (h: Harness) => h.document.querySelector('.play-shell')!.dataset.guide;
const pressed = (h: Harness) => h.document.querySelectorAll('.speed-option').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.id);

async function finishLesson(h: Harness, count = 10): Promise<void> {
  for (let i = 0; i < count; i++) {
    h.api.audio.finish(); await flush();
    h.document.click('learn-next'); await flush();
  }
}

test('guide teaches one road selection, with automatic collection and planting', async () => {
  const h = createHarness(undefined, freshProgress());
  await h.prepareBattle(); h.document.click('begin');
  const state = h.api.state().battle!.state;
  assert.equal(step(h), 'lane');
  assert.equal(h.api.state().progress.tutorialDone, false);
  assert.equal(h.document.actions.has('gather-all'), false);
  assert.equal(h.document.actions.has('select-plant'), false);
  assert.equal(h.document.actions.has('shovel'), false);
  h.document.click('lane', '1');
  assert.equal(state.flagRow, 1);
  assert.equal(step(h), '');
  assert.equal(h.api.state().progress.tutorialDone, true);
  h.waitForQuestion();
  assert.equal(state.flagRow, 1);
  assert.ok(state.plants.some(p => p.kind === 'shooter'));
  assert.equal(state.suns.length, 0);
  assert.equal(h.document.querySelectorAll('.lane-choice').filter(el => el.getAttribute('aria-pressed') === 'true').length, 1);
  h.document.click('lane', '2');
  assert.equal(state.flagRow, 1, 'The question owns attention while combat is frozen');
  await h.api.answer(h.api.state().question!.word.id);
  assert.equal(state.ammo, 0, 'Wait for the full pronunciation');
  h.api.audio.finish(); await flush();
  const submitted = h.api.answer(h.api.state().question!.word.id);
  h.api.audio.finish(); await submitted;
  h.document.click('lane', '2');
  assert.equal(state.flagRow, 2);
  assert.equal(state.ammo, 1);
});

test('stored energy powers the first real volley even without a manual selection', async () => {
  const h = createHarness(undefined, freshProgress(), 8);
  await h.startBattle();
  const s = h.api.state().battle!.state;
  assert.equal(step(h), 'listen');
  const id = h.api.state().question!.word.id;
  const first = h.api.answer(id);
  await h.api.answer(id);
  assert.equal(s.ammo, 1);
  assert.equal(h.document.ids.get('ammo-count')!.classList.contains('lit'), true);
  h.api.audio.finish(); await first;
  h.frames(8);
  assert.equal(s.ammoSpent, 0);
  assert.equal(h.document.ids.get('ammo-count')!.classList.contains('lit'), false);
  for (let i = 0; i < 100 && !s.ammoSpent; i++) h.frames(1);
  assert.equal(s.ammoSpent, 1);
  assert.ok(s.projectiles.some(p => p.boosted));
  assert.equal(s.flagRow, null);
});

test('guide can be skipped, paused, restarted on an existing save and dismissed without progress writes', async () => {
  const h = createHarness(undefined, freshProgress());
  await h.prepareBattle(); h.api.begin();
  const writes = h.storageWrites();
  h.document.click('guide'); h.frames(12);
  assert.equal(step(h), '');
  assert.equal(h.storageWrites(), writes);
  assert.equal(h.api.state().progress.tutorialDone, false);
  h.document.click('guide');
  assert.equal(step(h), 'lane');
  h.window.innerHeight = 1200; h.dispatch('resize');
  assert.equal(step(h), '');
  h.window.innerHeight = 600; h.dispatch('resize');
  await h.api.resume();
  assert.equal(step(h), 'lane');
  h.document.visibility(true);
  assert.equal(step(h), '');
  h.document.visibility(false); await h.api.resume();
  assert.equal(step(h), 'lane');
  h.api.pause(); h.document.click('home');
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.raf.size, 0);
  const returning = createHarness();
  await returning.prepareBattle(); returning.api.begin();
  assert.equal(step(returning), '');
  returning.document.click('guide');
  assert.equal(step(returning), 'lane');
});

test('portrait cover allows its own exit without operating hidden battle controls', async () => {
  const h = createHarness(undefined, freshProgress());
  await h.prepareBattle();
  h.window.innerHeight = 1200; h.dispatch('resize');
  h.document.click('speed', '1'); h.document.click('begin');
  assert.equal(h.api.state().battle!.state.slow, false);
  assert.equal(h.api.state().battle!.state.phase, 'ready');
  h.window.innerHeight = 600; h.dispatch('resize');
  h.api.begin(); h.frames(10);
  h.window.innerHeight = 1200; h.dispatch('resize');
  h.document.click('lane', '1');
  assert.equal(h.api.state().battle!.state.flagRow, null);
  h.document.click('portrait-exit');
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.raf.size, 0);
});

test('wrong-answer pause hides the guide and feedback does not grant energy', async () => {
  const h = createHarness(undefined, freshProgress());
  await h.startBattle();
  const q = h.api.state().question!;
  const wrong = h.api.answer(q.options.find(o => o !== q.word)!.id);
  assert.equal(step(h), '');
  h.api.audio.finish(); await wrong;
  h.frames(30); h.document.click('mistake-continue');
  assert.equal(step(h), 'lane');
  assert.equal(h.api.state().battle!.state.ammo, 0);
});

test('lesson speed survives a failed preload, ready selection reaches the battle and new levels reset', async () => {
  const initial = freshProgress(); initial.completed = [1];
  const h = createHarness(undefined, initial);
  await h.api.openLevel(1);
  await finishLesson(h, 9);
  assert.deepEqual(pressed(h), ['0']);
  h.document.click('speed', '1');
  assert.deepEqual(pressed(h), ['1']);
  let fail!: () => void;
  h.images.gate = new Promise((_resolve, reject) => { fail = () => reject(new Error('preload failed')); });
  await finishLesson(h, 1);
  fail(); await flush();
  assert.equal(h.api.state().battle!.state.slow, true);
  h.images.gate = null;
  h.document.click('retry-load'); await flush();
  assert.deepEqual(pressed(h), ['1']);
  h.document.click('speed', '0');
  assert.equal(h.api.state().battle!.state.slow, false);
  h.document.click('speed', '1'); h.document.click('begin');
  assert.equal(h.api.state().battle!.state.slow, true);
  h.api.state().battle!.state.phase = 'lost'; h.frames(1);
  h.document.click('retry'); await finishLesson(h);
  assert.equal(h.api.state().battle!.state.slow, true);
  await h.prepareBattle(2);
  assert.equal(h.api.state().battle!.state.slow, false);
});

test('the original slow retry and the ready selector on a review battle remain available', async () => {
  const h = createHarness();
  await h.prepareBattle(); h.api.begin();
  assert.equal(h.api.state().battle!.state.slow, false);
  h.api.state().battle!.state.phase = 'lost'; h.frames(1);
  h.document.click('slow-retry'); await finishLesson(h);
  assert.equal(h.api.state().battle!.state.slow, true);
  await h.api.openLevel(1, true);
  h.document.click('speed', '1'); h.api.begin();
  assert.equal(h.api.state().battle!.state.slow, true);
});

test('a simulation with no answer waits for the child without advancing combat', () => {
  const options = { ...PRESSURE_LEVELS[1], seed: 22, accuracy: 0, responseSeconds: Infinity, wallUnlocked: false };
  assert.equal(simulatePlay(options).outcome, 'waiting');
  assert.equal(simulatePlay({ ...options, horizonSeconds: 1200 }).outcome, 'waiting');
  assert.throws(() => simulatePlay({ ...options, horizonSeconds: Infinity }), RangeError);
});
