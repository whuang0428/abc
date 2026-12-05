import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { STORAGE_KEY } from '../src/progress.ts';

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

test('backgrounding the final kill waits for resumed feedback and then completes the level', async () => {
  const { api, document, frames, startBattle } = createHarness();
  await startBattle();
  for (let answer = 0; answer < 11; answer++) {
    const question = api.state().question!;
    const answering = api.answer(question.word.id);
    api.audio.finish(); await answering;
    for (let frame = 0; frame < 80 && api.state().question?.id === question.id; frame++) frames(1);
    assert.notEqual(api.state().question?.id, question.id, 'The next wave/question must appear');
    api.audio.finish(); await flush();
  }
  const answering = api.answer(api.state().question!.word.id);
  frames(20);
  assert.equal(api.state().battle!.state.phase, 'won');
  assert.equal(api.state().view, 'battle', 'Victory must wait for the last pronunciation');
  document.visibility(true); await answering;
  frames(40);
  assert.equal(api.state().view, 'battle', 'Hidden-page cancellation is not completed feedback');
  assert.equal(api.state().progress.completed.length, 0);
  document.visibility(false);
  const resuming = api.resume(); await flush();
  frames(20);
  assert.equal(api.state().view, 'battle');
  api.audio.finish(); await resuming;
  frames(20);
  assert.equal(api.state().view, 'result');
  assert.equal(api.state().battle!.state.shots, 12);
  assert.equal(api.state().progress.completed.join(','), '1');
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
  api.audio.finish(); await flush();
  frames(5);
  assert.equal(raf.size, 1, 'A running game owns one frame callback');
  api.pause();
  assert.equal(raf.size, 0);
  const elapsed = api.state().battle!.state.elapsed;
  frames(600);
  assert.equal(api.state().battle!.state.elapsed, elapsed);
  const resuming = api.resume(); await flush(); api.audio.finish(); await resuming;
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

test('overlay and portrait input cannot plant behind the blocking notice', async () => {
  const h = createHarness(); await h.prepareBattle();
  const original = structuredClone(h.api.state().battle!.state);
  h.api.pause(); h.document.click('plant', '0,1');
  assert.deepEqual(h.api.state().battle!.state, original);
  await h.api.resume();
  h.window.innerWidth = 600; h.window.innerHeight = 1024; h.dispatch('resize');
  h.document.click('plant', '0,1'); h.api.begin();
  assert.deepEqual(h.api.state().battle!.state, original);
  h.window.innerWidth = 1024; h.window.innerHeight = 600; h.dispatch('resize');
  h.document.click('plant', '0,1');
  assert.equal(h.api.state().battle!.state.plants.length, 4);
  assert.equal(h.api.state().battle!.state.sun, 0);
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

test('battle pictures must finish loading before Begin, including recovery after a failure', async () => {
  const h = createHarness();
  await h.api.openLevel(1);
  let rejectImages!: (error: Error) => void;
  for (let i = 0; i < 5; i++) {
    h.api.audio.finish(); await flush();
    if (i === 4) h.images.gate = new Promise((_resolve, reject) => { rejectImages = reject; });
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
  assert.ok(h.api.state().question);
  h.api.home();
});
