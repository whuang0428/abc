import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { STORAGE_KEY, freshProgress, recordFirstChoice } from '../src/progress.ts';
import { WORDS, LEVELS } from '../src/content.ts';
import { BATTLE_ART, gardenFile } from '../src/assets.ts';

test('backgrounding an unfinished lesson does not unlock Next until a complete replay', async () => {
  const { api, document } = createHarness();
  await api.openLevel(1);
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  document.visibility(true); await flush();
  assert.equal(api.state().learnReady, false);
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  document.visibility(false);
  document.click('learn-next');
  assert.equal(api.state().learnIndex, 0);
  document.click('learn-audio'); await flush();
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  api.audio.finish(); await flush();
  assert.equal(document.ids.get('learn-next')!.disabled, false);
  document.click('learn-next');
  assert.equal(api.state().learnIndex, 1);
});

test('resuming an accepted answer replays feedback without another shot or score', async () => {
  const { api, frames, startBattle } = createHarness();
  await startBattle();
  const word = api.state().question!.word.id;
  const answering = api.answer(word);
  const recorded = structuredClone(api.state().progress.stats);
  api.pause(); await answering;
  assert.equal(api.state().battle!.state.phase, 'paused');
  const playedBefore = api.audio.spoken.length;
  const resuming = api.resume(); await flush();
  assert.equal(api.audio.spoken.length, playedBefore + 1);
  assert.equal(api.audio.spoken.at(-1), word);
  frames(30);
  assert.equal(api.state().question!.word.id, word, 'Wait for resumed feedback before choosing another question');
  assert.equal(api.state().battle!.state.shots, 1);
  assert.deepEqual(structuredClone(api.state().progress.stats), recorded);
  api.audio.finish(); await resuming;
  assert.equal(api.state().audioPlaying, false);
  assert.equal(api.state().questionReady, false, 'An accepted answer must not become answerable again');
});

test('feedback playback failure actually retries audio when the answer is already accepted', async () => {
  const { api, document, startBattle } = createHarness();
  await startBattle();
  const word = api.state().question!.word.id;
  const answering = api.answer(word);
  api.audio.fail(); await answering;
  assert.equal(api.state().battle!.state.phase, 'paused');
  assert.match(document.ids.get('overlay-root')!.innerHTML, /重试声音并继续/);
  const playedBefore = api.audio.spoken.length;
  const resuming = api.resume(); await flush();
  assert.equal(api.audio.spoken.length, playedBefore + 1);
  assert.equal(api.audio.spoken.at(-1), word);
  api.audio.finish(); await resuming;
  assert.equal(api.state().battle!.state.phase, 'playing');
  assert.equal(api.state().battle!.state.shots, 1);
  assert.equal(api.state().progress.stats[word].attempts, 1);
});

test('clearing the battlefield does not end learning and backgrounding preserves final feedback', async () => {
  const { api, document, frames, startBattle, waitForQuestion } = createHarness();
  await startBattle();
  const state = api.state().battle!.state;
  state.spawned = state.totalZombies;
  state.zombies = [{ id: 'last-zombie', row: state.plants[0].row, x: 2, hp: 1, biteElapsed: 0, targetId: null }];
  for (let i = 0; i < 9; i++) {
    const answer = api.answer(api.state().question!.word.id);
    api.audio.finish(); await answer;
    waitForQuestion();
    assert.equal(state.zombies.length, 0);
    assert.equal(state.phase, 'playing');
    assert.equal(api.state().progress.completed.length, 0);
    api.audio.finish(); await flush();
  }
  const answering = api.answer(api.state().question!.word.id);
  frames(20);
  assert.equal(state.phase, 'won');
  assert.equal(api.state().view, 'battle', 'Victory must wait for the last pronunciation');
  document.visibility(true); await answering;
  frames(40);
  assert.equal(api.state().view, 'battle', 'Hidden-page cancellation is not completed feedback');
  assert.deepEqual(api.state().progress.completed, [1]);
  document.visibility(false);
  const resuming = api.resume(); await flush();
  frames(20);
  assert.equal(api.state().view, 'battle');
  api.audio.finish(); await resuming;
  frames(20);
  assert.equal(api.state().view, 'result');
  assert.equal(state.shots, 10);
  assert.equal(api.state().progress.pendingLesson, undefined);
});

test('sound preference updates the learning-page button and saved value immediately', async () => {
  const { api, document, saved } = createHarness();
  await api.openLevel(1);
  const button = document.actions.get('sound')!;
  assert.equal(button.getAttribute('aria-label'), '关闭游戏音效');
  document.click('sound');
  assert.equal(button.getAttribute('aria-label'), '开启游戏音效');
  assert.match(button.innerHTML, /muted-mark/);
  assert.equal(JSON.parse(saved.get(STORAGE_KEY)!).sfx, false);
  assert.equal(api.audio.sfx, false);
  assert.equal(api.state().view, 'learn');
  document.click('sound');
  assert.equal(button.getAttribute('aria-label'), '关闭游戏音效');
  assert.doesNotMatch(button.innerHTML, /muted-mark/);
  assert.equal(JSON.parse(saved.get(STORAGE_KEY)!).sfx, true);
  api.audio.finish(); await flush();
  assert.equal(api.state().learnReady, true, 'Changing effects must not interrupt the word pronunciation');
});

test('home, teaching, ready and paused screens do not schedule simulation frames', async () => {
  const { api, raf, frames, prepareBattle } = createHarness();
  assert.equal(raf.size, 0);
  await api.openLevel(1);
  assert.equal(raf.size, 0);
  await prepareBattle();
  assert.equal(raf.size, 0);
  api.begin();
  assert.equal(raf.size, 1);
  assert.equal(api.state().question, null, 'Questions wait for the first planted shooter');
  frames(5);
  assert.equal(raf.size, 1, 'A running game owns one frame callback');
  api.pause();
  assert.equal(raf.size, 0);
  const elapsed = api.state().battle!.state.elapsed;
  frames(600);
  assert.equal(api.state().battle!.state.elapsed, elapsed);
  await api.resume();
  assert.equal(raf.size, 1);
  api.home();
  assert.equal(raf.size, 0);
});

test('repeated Begin does not replace an active question or start another loop', async () => {
  const { api, raf, startBattle } = createHarness();
  await startBattle();
  const question = api.state().question;
  const plays = api.audio.spoken.length;
  api.begin(); api.begin();
  assert.equal(api.state().question, question);
  assert.equal(api.audio.spoken.length, plays);
  assert.equal(raf.size, 1);
});

test('orientation changes during a delayed audio unlock cannot resume the battle', async () => {
  const { api, window, dispatch, raf, startBattle } = createHarness();
  await startBattle(); api.pause();
  let unlock!: () => void;
  api.audio.unlockGate = new Promise(resolve => { unlock = resolve; });
  const resuming = api.resume();
  window.innerWidth = 600; window.innerHeight = 1024; dispatch('resize');
  unlock(); await resuming;
  assert.equal(api.state().battle!.state.phase, 'paused');
  assert.equal(raf.size, 0);
  assert.equal(api.state().audioPlaying, false);
});

test('another tab changing storage pauses this tab and blocks stale writes', async () => {
  const h = createHarness();
  await h.startBattle();
  const oldValue = h.saved.get(STORAGE_KEY)!;
  const newValue = JSON.stringify({ ...JSON.parse(oldValue), sfx: false });
  h.dispatch('storage', { storageArea: {}, key: STORAGE_KEY, oldValue, newValue });
  assert.equal(h.api.state().battle!.state.phase, 'playing', 'Session storage is unrelated');
  h.saved.set(STORAGE_KEY, newValue);
  const writes = h.storageWrites();
  h.dispatch('storage', { storageArea: h.localStorage, key: STORAGE_KEY, oldValue, newValue });
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  assert.equal(h.raf.size, 0);
  assert.match(h.document.ids.get('overlay-root')!.innerHTML, /另一页面更新了进度/);
  await h.api.resume(); h.frames(600);
  assert.equal(h.storageWrites(), writes);
  assert.equal(h.saved.get(STORAGE_KEY), newValue);
  assert.equal(h.raf.size, 0);

  const cleared = createHarness(); await cleared.startBattle();
  cleared.dispatch('storage', { storageArea: cleared.localStorage, key: null, oldValue: null, newValue: null });
  assert.equal(cleared.api.state().battle!.state.phase, 'paused', 'localStorage.clear also conflicts');
  assert.equal(cleared.raf.size, 0);
});

test('an overlay, portrait cover or unanswered prompt blocks changes to the priority road', async () => {
  const h = createHarness(); await h.startBattle();
  const state = h.api.state().battle!.state;
  h.api.pause(); h.document.click('lane', '1');
  assert.equal(state.flagRow, null);
  const resuming = h.api.resume(); await flush(); h.api.audio.finish(); await resuming;
  h.window.innerWidth = 600; h.window.innerHeight = 1024; h.dispatch('resize');
  h.document.click('lane', '1'); h.api.begin();
  assert.equal(state.flagRow, null);
  h.window.innerWidth = 1024; h.window.innerHeight = 600; h.dispatch('resize');
  assert.equal(state.phase, 'paused', 'Returning to landscape still waits for an explicit resume');
  const resumed = h.api.resume(); await flush(); h.api.audio.finish(); await resumed;
  h.document.click('lane', '1');
  assert.equal(state.flagRow, null);
  const answer = h.api.answer(h.api.state().question!.word.id);
  h.api.audio.finish(); await answer;
  h.document.click('lane', '1');
  assert.equal(state.flagRow, 1);
});

test('a missing lesson picture blocks Next and a successful retry restores the lesson', async () => {
  const h = createHarness();
  h.images.gate = Promise.reject(new Error('Test missing picture'));
  await h.api.openLevel(1); await flush();
  assert.equal(h.api.state().learnReady, false);
  assert.equal(h.document.ids.get('learn-next')!.disabled, true);
  assert.match(h.document.ids.get('learn-status')!.textContent, /图片/);
  h.images.gate = null;
  h.document.click('learn-audio');
  h.api.audio.finish(); await flush();
  assert.equal(h.document.ids.get('learn-next')!.disabled, false);
  assert.equal(h.api.state().learnReady, true);
});

test('a late load error from another garden cannot replace a new lesson', async () => {
  const initial = freshProgress();
  initial.completed = [1, 2];
  const h = createHarness(undefined, initial);
  let rejectOld!: (error: Error) => void;
  h.images.gate = new Promise((_resolve, reject) => { rejectOld = reject; });
  await h.api.openLevel(1);
  h.api.home();
  h.images.gate = null;
  await h.api.openLevel(3);
  h.api.audio.finish(); await flush();
  rejectOld(new Error('Old image failed')); await flush();
  assert.match(h.document.app.innerHTML, /data-garden="fruit"/);
  assert.equal(h.document.ids.get('learn-next')!.disabled, false);
  assert.doesNotMatch(h.document.ids.get('learn-status')!.textContent, /失败/);
});

test('battle pictures must finish loading before Begin, including recovery after a failure', async () => {
  const h = createHarness();
  await h.api.openLevel(1);
  let rejectImages!: (error: Error) => void;
  for (let i = 0; i < 10; i++) {
    h.api.audio.finish(); await flush();
    if (i === 9) h.images.gate = new Promise((_resolve, reject) => { rejectImages = reject; });
    h.document.click('learn-next'); await flush();
  }
  h.api.begin();
  assert.equal(h.api.state().battle!.state.phase, 'ready');
  assert.equal(h.api.state().question, null);
  assert.equal(h.raf.size, 0);
  rejectImages(new Error('Test battle image failure')); await flush();
  assert.match(h.document.ids.get('overlay-root')!.innerHTML, /图片/);
  h.api.begin();
  assert.equal(h.api.state().battle!.state.phase, 'ready');
  h.images.gate = null;
  h.document.click('retry-load'); await flush();
  h.api.begin();
  assert.equal(h.api.state().battle!.state.phase, 'playing');
  assert.equal(h.raf.size, 1);
  assert.equal(h.api.state().question, null, 'Successful loading does not skip empty-lawn preparation');
  h.api.home();
});

test('empty-lawn opening collects four suns before the first shooter starts the first question', async () => {
  const h = createHarness(); await h.prepareBattle();
  const state = h.api.state().battle!.state;
  assert.equal(state.sun, 0); assert.equal(state.ammo, 0); assert.equal(state.plants.length, 0);
  h.api.begin();
  h.frames(10);
  assert.equal(state.sun, 25);
  assert.equal(state.suns.length, 0);
  h.frames(60);
  assert.equal(h.api.state().question, null);
  assert.equal(state.sun, 0); assert.equal(state.plants.length, 1);
  assert.equal(state.plants[0].kind, 'shooter');
  h.waitForQuestion();
  assert.ok(h.api.state().question);
  assert.equal(h.api.state().questionReady, false);
  await h.api.answer(h.api.state().question!.word.id);
  assert.equal(state.ammo, 0, 'Cannot answer before the pronunciation ends');
  h.api.audio.finish(); await flush();
  assert.equal(h.api.state().questionReady, true);
});

test('one correct submission locks all choices and repeated clicks cannot duplicate ammo or statistics', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!, state = h.api.state().battle!.state;
  const answer = h.api.answer(q.word.id);
  assert.equal(q.answered, true); assert.equal(q.correct, true); assert.equal(q.selectedId, q.word.id);
  assert.equal(state.ammo, 1); assert.equal(state.shots, 1);
  for (const option of q.options) await h.api.answer(option.id);
  assert.ok(h.document.querySelectorAll('.answer-option').every(button => button.disabled));
  assert.equal(state.ammo, 1);
  assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
  h.api.audio.finish(); await answer;
  assert.equal(h.api.state().questionReady, false);
});

test('wrong answer pauses battle, pays no ammo, and requires both three seconds and finished audio', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!, state = h.api.state().battle!.state;
  const wrong = q.options.find(w => w.id !== q.word.id)!;
  const answer = h.api.answer(wrong.id);
  const elapsed = state.elapsed;
  assert.equal(q.correct, false); assert.equal(q.selectedId, wrong.id);
  assert.equal(state.phase, 'paused'); assert.equal(state.ammo, 0);
  assert.match(h.document.ids.get('overlay-root')!.innerHTML, new RegExp(q.word.english));
  assert.ok(h.document.ids.get('overlay-root')!.innerHTML.includes(q.word.ipa));
  assert.ok(h.document.ids.get('overlay-root')!.innerHTML.includes(q.word.chinese));
  await h.api.answer(q.word.id);
  h.api.audio.finish(); await answer;
  h.frames(29); h.api.continueMistake();
  assert.equal(state.phase, 'paused');
  assert.equal(h.document.ids.get('mistake-continue')!.disabled, true);
  h.frames(1);
  assert.equal(h.document.ids.get('mistake-continue')!.disabled, false);
  h.document.click('mistake-continue');
  assert.equal(state.phase, 'playing');
  assert.equal(state.elapsed, elapsed);
  assert.equal(state.ammo, 0);
  assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
  assert.equal(h.api.state().progress.stats[q.word.id].needsReview, true);
});

test('three elapsed seconds alone cannot end a mistake explanation before pronunciation finishes', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!;
  const answer = h.api.answer(q.options.find(w => w.id !== q.word.id)!.id);
  h.frames(40); h.api.continueMistake();
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  assert.equal(h.document.ids.get('mistake-continue')!.disabled, true);
  h.api.audio.finish(); await answer;
  assert.equal(h.document.ids.get('mistake-continue')!.disabled, false);
  h.document.click('mistake-continue');
  assert.equal(h.api.state().battle!.state.phase, 'playing');
});

test('a long mistake pause cannot bypass the active battle interval', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!, start = h.api.state().battle!.state.elapsed;
  const answer = h.api.answer(q.options.find(w => w.id !== q.word.id)!.id);
  h.frames(600); h.api.audio.finish(); await answer;
  h.document.click('mistake-continue');
  h.frames(79);
  assert.equal(h.api.state().question, null);
  h.waitForQuestion();
  assert.notEqual(h.api.state().question, q);
  assert.ok(h.api.state().battle!.state.elapsed - start >= 8);
  h.api.audio.finish(); await flush();
});

test('finishing mistake feedback never clears an independent manual, background, or portrait pause', async () => {
  for (const reason of ['manual', 'background', 'portrait']) {
    const h = createHarness(); await h.startBattle();
    const q = h.api.state().question!;
    const answer = h.api.answer(q.options.find(w => w.id !== q.word.id)!.id);
    h.frames(30); h.api.audio.finish(); await answer;
    h.api.pause(reason);
    h.api.continueMistake();
    assert.equal(h.api.state().battle!.state.phase, 'paused', reason);
    assert.ok(h.api.state().pauseReasons.has(reason));
    assert.equal(h.raf.size, 0);
  }
});

test('mistake-audio retry preserves the submitted answer and waits for a fresh completed explanation', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!;
  const answer = h.api.answer(q.options.find(w => w.id !== q.word.id)!.id);
  h.api.audio.fail(); await answer;
  assert.ok(h.api.state().pauseReasons.has('feedback'));
  assert.ok(h.api.state().pauseReasons.has('resource'));
  const resuming = h.api.resume(); await flush();
  h.frames(30); h.api.audio.finish(); await resuming;
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  h.document.click('mistake-continue');
  assert.equal(h.api.state().battle!.state.phase, 'playing');
  assert.equal(h.api.state().battle!.state.ammo, 0);
  assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
});

test('visibility and orientation interruptions restart mistake feedback without resuming the battlefield', async () => {
  for (const interrupt of ['visibility', 'orientation']) {
    const h = createHarness(); await h.startBattle();
    const q = h.api.state().question!, elapsed = h.api.state().battle!.state.elapsed;
    const answer = h.api.answer(q.options.find(w => w.id !== q.word.id)!.id);
    h.frames(20);
    if (interrupt === 'visibility') h.document.visibility(true);
    else { h.window.innerWidth = 600; h.window.innerHeight = 1024; h.dispatch('resize'); }
    await answer;
    h.frames(100); h.api.continueMistake(); await h.api.resume();
    assert.equal(h.api.state().battle!.state.phase, 'paused');
    assert.ok(h.api.state().pauseReasons.has('feedback'));
    assert.equal(h.raf.size, 0);
    if (interrupt === 'visibility') h.document.visibility(false);
    else { h.window.innerWidth = 1024; h.window.innerHeight = 600; h.dispatch('resize'); }
    const resume = h.api.resume(); await flush();
    h.api.audio.finish(); await resume;
    h.frames(29);
    assert.equal(h.document.ids.get('mistake-continue')!.disabled, true);
    assert.equal(h.api.state().battle!.state.elapsed, elapsed);
    h.frames(1); h.document.click('mistake-continue');
    assert.equal(h.api.state().battle!.state.phase, 'playing');
    assert.equal(h.api.state().battle!.state.ammo, 0);
    assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
  }
});

test('new questions wait for both picture and sound and ignore projectiles already in flight', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!;
  const answer = h.api.answer(q.word.id); h.api.audio.finish(); await answer;
  h.frames(159);
  let resolvePicture!: () => void;
  h.images.gate = new Promise(resolve => { resolvePicture = resolve; });
  h.api.state().battle!.state.projectiles.push({ id: 'in-flight', row: 1, x: 0 });
  h.frames(2);
  assert.notEqual(h.api.state().question, q);
  assert.ok(h.api.state().battle!.state.projectiles.length);
  h.api.audio.finish(); await flush();
  assert.equal(h.api.state().questionReady, false);
  resolvePicture(); await flush();
  assert.equal(h.api.state().questionReady, true);
});

test('resource retry keeps battle paused until both picture and audio preparation succeed', async () => {
  const h = createHarness(); await h.startBattle();
  h.document.click('question-audio'); h.api.audio.fail(); await flush();
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  const elapsed = h.api.state().battle!.state.elapsed;
  let imageReady!: () => void, audioReady!: () => void;
  h.images.gate = new Promise(resolve => { imageReady = resolve; });
  h.api.audio.prepareGate = new Promise(resolve => { audioReady = resolve; });
  const resuming = h.api.resume(); await flush(); h.frames(20);
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  assert.equal(h.api.state().battle!.state.elapsed, elapsed);
  imageReady(); await flush(); h.frames(20);
  assert.equal(h.api.state().battle!.state.phase, 'paused', 'Audio preparation is still pending');
  assert.equal(h.api.state().battle!.state.elapsed, elapsed);
  audioReady(); await flush();
  assert.equal(h.api.state().battle!.state.phase, 'playing');
  assert.equal(h.api.state().questionReady, false, 'The restored question still needs its full pronunciation');
  h.api.audio.finish(); await resuming;
  assert.equal(h.api.state().questionReady, true);
});

test('a loss inside a partial frame records only actual simulated battle time', async () => {
  const h = createHarness(); await h.startBattle();
  const state = h.api.state().battle!.state;
  const result = h.api.answer(h.api.state().question!.word.id); h.api.audio.finish(); await result;
  state.rescues[1] = false;
  state.zombies.push({ id: 'breaching', row: 1, x: -0.51, hp: 3, biteElapsed: 0, targetId: null });
  const elapsed = state.elapsed, seconds = h.api.state().progress.seconds;
  h.frames(1);
  assert.equal(state.phase, 'lost');
  assert.equal(h.api.state().view, 'result');
  assert.ok(state.elapsed - elapsed < .1);
  assert.ok(Math.abs((h.api.state().progress.seconds - seconds) - (state.elapsed - elapsed)) < 1e-9);
});

test('a reserve of unused attacks never blocks the next lesson word or its score', async () => {
  const h = createHarness(); await h.startBattle();
  const q = h.api.state().question!, state = h.api.state().battle!.state;
  const answer = h.api.answer(q.word.id); h.api.audio.finish(); await answer;
  state.ammo = 20; h.waitForQuestion(); h.api.audio.finish(); await flush();
  const stored = state.ammo;
  assert.ok(stored >= 12);
  const second = h.api.state().question!;
  assert.notEqual(second.word.id, q.word.id);
  const next = h.api.answer(second.word.id);
  assert.equal(state.ammo, stored + 1);
  assert.equal(h.api.state().progress.pendingLesson?.words.length, 2);
  h.api.audio.finish(); await next;
});

test('later lessons preload five unit words and five review words and render all five roads', async () => {
  const initial = freshProgress(); initial.tutorialDone = true;
  initial.completed = LEVELS.slice(0, 22).map(level => level.id); initial.seen = WORDS.slice(0, 115).map(word => word.id);
  const h = createHarness(undefined, initial); await h.prepareBattle(23);
  assert.equal(h.api.state().battle!.state.rows, 5);
  assert.equal(h.document.querySelectorAll('.lane-choice').length, 5);
  assert.equal(h.document.querySelectorAll('.rescue').length, 5);
  assert.ok(h.document.ids.get('battle-board')!.attributes.style.includes('--rows:5'));
  assert.equal(h.api.audio.prepared.length, 1);
  assert.equal(h.api.audio.prepared[0].length, 10);
  assert.ok(LEVELS[22].wordIds.every(id => h.api.audio.prepared[0].includes(id)));
  const expected = WORDS.filter(word => h.api.audio.prepared[0].includes(word.id)).map(word => './' + word.image);
  expected.push(...BATTLE_ART.map(name => './' + gardenFile(name)));
  assert.deepEqual(new Set(h.images.calls.flat()), new Set(expected), 'Only prepared words and shared art block play');
});

test('review victory never grants a new course level or plant reward', async () => {
  const initial = freshProgress(); initial.tutorialDone = true; initial.seen = WORDS.slice(0, 5).map(w => w.id);
  recordFirstChoice(initial, 'cat', false);
  const h = createHarness(undefined, initial);
  await h.api.openLevel(1, true); h.api.begin();
  assert.match(h.document.app.innerHTML, /data-garden="base"/);
  h.api.state().battle!.state.phase = 'won'; h.frames(1);
  assert.equal(h.api.state().view, 'result');
  assert.match(h.document.app.innerHTML, /data-garden="base"/);
  assert.deepEqual(h.api.state().progress.completed, []);
  assert.doesNotMatch(h.document.app.innerHTML, /新的植物伙伴/);
});
