import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { WORDS, LEVELS } from '../src/content.ts';
import { freshProgress, recordFirstChoice, loadProgress, studySummary, STORAGE_KEY } from '../src/progress.ts';

const seen = (count: number) => {
  const initial = freshProgress();
  initial.seen = WORDS.slice(0, count).map(w => w.id);
  return initial;
};

test('opening a late garden and returning home both reset the previous page scroll', () => {
  const initial = seen(120);
  initial.completed = LEVELS.map(level => level.id);
  const h = createHarness(undefined, initial);
  h.window.scrollY = 1120;
  h.document.click('level', '24');
  assert.equal(h.api.state().view, 'learn');
  assert.equal(h.window.scrollY, 0);
  h.window.scrollY = 50;
  h.document.click('home');
  assert.equal(h.window.scrollY, 0);
});

test('only the completed lesson image and sound mark a word seen, including after retry', async () => {
  const h = createHarness();
  const savedWords = () => JSON.parse(h.saved.get(STORAGE_KEY)!).seen;
  await h.api.openLevel(1);
  assert.deepEqual(savedWords(), []);
  h.api.audio.fail(); await flush();
  assert.deepEqual(savedWords(), []);
  let finishImage!: () => void;
  h.images.gate = new Promise(resolve => { finishImage = resolve; });
  h.document.click('learn-audio'); h.api.audio.finish(); await flush();
  assert.deepEqual(savedWords(), []);
  h.api.home(); finishImage(); await flush();
  assert.deepEqual(savedWords(), [], 'The stale image callback cannot complete the lesson after leaving');
  await h.api.openLevel(1);
  h.document.visibility(true); h.document.visibility(false); await flush();
  assert.deepEqual(savedWords(), []);
  h.document.click('learn-audio'); h.api.audio.finish(); await flush();
  assert.deepEqual(savedWords(), ['cat']);
  assert.equal(h.document.ids.get('seen-count')!.textContent, '1/120');
  h.document.click('learn-audio'); h.api.audio.finish(); await flush();
  assert.deepEqual(savedWords(), ['cat']);
});

test('live guidance starts with the actual lawn and preserves the single reward after replay', async () => {
  const h = createHarness(undefined, freshProgress());
  await h.prepareBattle();
  h.document.click('begin'); h.frames(70);
  const state = h.api.state().battle!.state;
  assert.match(h.document.ids.get('battle-tip')!.textContent, /100/);
  h.document.click('gather-all');
  h.document.click('select-plant', 'shooter'); h.document.click('select-plant', 'shooter');
  assert.match(h.document.ids.get('battle-tip')!.textContent, /空格/);
  h.document.click('plant', '0,1'); h.frames(1);
  assert.equal(state.plants.length, 1);
  assert.equal(h.api.state().progress.tutorialDone, true);
  const hint = h.document.querySelector('.toast')!;
  assert.equal(hint.parent, h.document.querySelector('.play-header'), 'Use the header gap, not a floating box over battle progress');
  const t = state.elapsed;
  h.frames(14); assert.equal(state.elapsed, t);
  h.api.audio.finish(); await flush(); h.frames(10);
  assert.ok(Math.abs(state.elapsed - t - .5) < 1e-6);
  const word = h.api.state().question!.word.id;
  h.document.click('question-audio'); h.frames(10);
  assert.ok(Math.abs(state.elapsed - t - .5) < 1e-6);
  assert.equal(hint.removed, true);
  h.api.audio.finish(); await flush();
  h.document.click('question-audio'); h.frames(10);
  assert.ok(Math.abs(state.elapsed - t - 1) < 1e-6, 'another replay cannot renew the freeze');
  h.api.audio.finish(); await flush();
  h.document.click('answer', word); h.frames(10);
  assert.equal(state.shots, 1); assert.equal(state.ammo, 1);
  assert.match(h.document.ids.get('question-panel')!.innerHTML, /齐射能量 \+1/);
  assert.ok(Math.abs(state.elapsed - t - 2) < 1e-6);
});

for (const count of [3, 120]) {
  test('short practice is finite, one answer per word and no battle or unlock with ' + count + ' seen words', async () => {
    const initial = seen(count);
    if (count === 120) initial.completed = LEVELS.map(l => l.id);
    const h = createHarness(undefined, initial);
    if (count === 120) assert.doesNotMatch(h.document.app.innerHTML, /继续冒险/);
    h.document.click('practice');
    const answered = new Set<string>();
    for (let i = 0; i < Math.min(count, 5); i++) {
      const q = h.api.state().question!;
      assert.equal(h.api.state().view, 'practice');
      assert.equal(h.api.state().battle, null); assert.equal(h.raf.size, 0);
      assert.equal(q.options.length, 3); assert.ok(!answered.has(q.word.id));
      assert.ok(q.options.every(w => w.theme === q.word.theme));
      assert.ok(h.document.ids.get('question-panel')!.innerHTML.includes(q.word.ipa));
      h.document.click('answer', q.word.id); assert.equal(q.answered, false);
      h.api.audio.finish(); await flush();
      h.document.click('answer', q.word.id); h.document.click('answer', q.word.id);
      assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
      assert.doesNotMatch(h.document.ids.get('question-panel')!.innerHTML, /弹药|能量|齐射/);
      h.document.click('practice-next'); assert.equal(h.api.state().question, q);
      answered.add(q.word.id);
      h.api.audio.finish(); await flush();
      h.document.click('practice-next');
    }
    assert.equal(h.api.state().view, 'result');
    assert.equal(h.raf.size, 0);
    assert.deepEqual(h.api.state().progress.completed, initial.completed);
    assert.equal(h.api.state().progress.seconds, 0);
    const restored = loadProgress(h.localStorage, new Set(WORDS.map(w => w.id)));
    assert.equal(restored.status, 'ok');
    assert.equal(studySummary(restored.progress).todayCorrect, answered.size);
    assert.equal(studySummary(restored.progress).todayWords, answered.size);
    const pictures = WORDS.filter(word => answered.has(word.id)).map(word => './' + word.image);
    assert.deepEqual(new Set(h.images.calls.flat()), new Set(pictures));
  });
}

test('practice hides below three compatible words and never serves the same opening five by default', async () => {
  const two = createHarness(undefined, seen(2));
  assert.equal(two.document.actions.has('practice'), false);
  const h = createHarness(undefined, seen(120));
  const ids = new Set<string>();
  for (let round = 0; round < 3; round++) {
    h.document.click('practice');
    for (let i = 0; i < 5; i++) {
      const q = h.api.state().question!;
      ids.add(q.word.id);
      h.api.audio.finish(); await flush();
      h.document.click('answer', q.word.id); h.api.audio.finish(); await flush();
      h.document.click('practice-next');
    }
    h.api.home();
  }
  assert.equal(ids.size, 15);
});

test('wrong answer allows paired replay only after the target, cannot skip or double score', async () => {
  const h = createHarness(undefined, seen(5));
  h.document.click('practice'); h.api.audio.finish(); await flush();
  const q = h.api.state().question!, other = q.options.find(w => w.id !== q.word.id)!;
  h.document.click('answer', other.id);
  assert.equal(h.api.audio.spoken.at(-1), q.word.id);
  h.document.click('compare', other.id);
  assert.equal(h.api.audio.spoken.at(-1), q.word.id);
  h.api.audio.finish(); await flush();
  h.document.click('compare', other.id); h.frames(31);
  assert.equal(h.api.audio.spoken.at(-1), other.id);
  h.document.click('mistake-continue');
  assert.equal(h.api.state().question, q, 'Wait for the chosen comparison audio');
  h.api.audio.finish(); await flush();
  h.document.click('compare', q.word.id); h.api.audio.fail(); await flush();
  assert.equal(h.document.ids.get('mistake-continue')!.disabled, false);
  h.document.click('mistake-continue');
  assert.notEqual(h.api.state().question, q);
  const stat = h.api.state().progress.stats[q.word.id];
  assert.equal(stat.attempts, 1); assert.equal(stat.firstCorrect, 0);
  assert.equal(stat.confusions?.[other.id], 1);
  assert.equal(h.api.state().battle, null);
});

test('practice resumes the same word after background, then retries accepted feedback without another record', async () => {
  const h = createHarness(undefined, seen(5));
  h.document.click('practice');
  const q = h.api.state().question!;
  h.document.visibility(true); await flush(); h.frames(50);
  h.document.visibility(false); h.document.click('resume'); await flush();
  assert.equal(h.api.state().question, q);
  h.api.audio.finish(); await flush();
  h.document.click('answer', q.word.id);
  h.api.audio.fail(); await flush();
  assert.ok(h.api.state().pauseReasons.has('resource'));
  h.document.click('resume'); await flush(); h.api.audio.finish(); await flush();
  assert.equal(h.api.state().questionReady, false);
  assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
  h.document.click('practice-next');
  assert.notEqual(h.api.state().question, q);
  h.document.click('home'); await flush();
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.raf.size, 0);
});

test('zero submissions allow a clear but offer the actual missed lesson without any extra unlock', async () => {
  const initial = seen(30); initial.completed = [1, 2, 3, 4, 5];
  const h = createHarness(undefined, initial);
  await h.prepareBattle(6); h.api.begin();
  h.api.state().battle!.state.phase = 'won'; h.frames(1);
  assert.equal(h.api.state().view, 'result');
  assert.match(h.document.app.innerHTML, /还有 5 个词没练到/);
  h.document.click('practice-level');
  assert.equal(h.api.state().battle, null);
  const targets = [];
  for (let i = 0; i < 5; i++) {
    const q = h.api.state().question!;
    targets.push(q.word.id);
    h.api.audio.finish(); await flush();
    h.document.click('answer', q.word.id); h.api.audio.finish(); await flush();
    h.document.click('practice-next');
  }
  assert.deepEqual(targets.sort(), [...LEVELS[5].wordIds].sort());
  assert.deepEqual(h.api.state().progress.completed, [1, 2, 3, 4, 5, 6]);
});

test('parent and collection distinguish delayed recall, confusion pairs, and new practice', () => {
  const initial = seen(5);
  const date = new Date();
  const today = date.getTime(), yesterday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 12).getTime();
  recordFirstChoice(initial, 'cat', false, yesterday, 'dog');
  recordFirstChoice(initial, 'cat', false, yesterday, 'dog');
  recordFirstChoice(initial, 'cat', true, today);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /隔天首答选对的词.*?1 \/ 1/);
  assert.match(h.document.app.innerHTML, /常混淆的词/);
  assert.match(h.document.app.innerHTML, /共 2 次/);
  h.document.click('collection');
  assert.match(h.document.app.innerHTML, /开花<i/);
  assert.match(h.document.app.innerHTML, /再练练/);
  assert.equal(h.api.state().progress.stats.cat.attempts, 3);
});

test('the incomplete lesson starts with a missed word, while the last two targets remain spaced', async () => {
  const h = createHarness();
  await h.startBattle();
  const answered = new Set<string>();
  for (let i = 0; i < 4; i++) {
    const id = h.api.state().question!.word.id;
    answered.add(id);
    h.document.click('answer', id); h.api.audio.finish(); await flush();
    if (i < 3) { h.frames(82); h.api.audio.finish(); await flush(); }
  }
  assert.equal(answered.size, 4);
  h.api.state().battle!.state.phase = 'won'; h.frames(20);
  assert.match(h.document.app.innerHTML, /还有 1 个词没练到/);
  h.document.click('practice-level');
  assert.ok(!answered.has(h.api.state().question!.word.id));
});

test('a conflicting save keeps the reload action even across later pauses and orientation changes', async () => {
  for (const page of ['practice', 'battle', 'home']) {
    const h = createHarness(undefined, seen(5));
    if (page === 'practice') h.document.click('practice');
    if (page === 'battle') await h.startBattle();
    const writes = h.storageWrites();
    h.dispatch('storage', { storageArea: h.localStorage, key: STORAGE_KEY, oldValue: 'a', newValue: 'b' });
    h.document.visibility(true); h.document.visibility(false);
    h.window.innerWidth = 600; h.window.innerHeight = 1024; h.dispatch('resize');
    h.window.innerWidth = 1024; h.window.innerHeight = 600; h.dispatch('resize');
    await flush();
    assert.match(h.document.ids.get('overlay-root')!.innerHTML, /data-action="reload"/);
    assert.equal(h.raf.size, 0); assert.equal(h.storageWrites(), writes);
  }
});

test('no data is described as no sample and never a zero over zero score', () => {
  const h = createHarness();
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /还没有作答/);
  assert.doesNotMatch(h.document.app.innerHTML, /0 \/ 0 题|NaN/);
});

test('the last wrong answer in a short review finishes after feedback without offering a new attempt', async () => {
  const h = createHarness(undefined, seen(3));
  h.document.click('practice');
  for (let i = 0; i < 3; i++) {
    h.api.audio.finish(); await flush();
    const q = h.api.state().question!;
    h.document.click('answer', q.options.find(option => option.id !== q.word.id)!.id);
    if (i === 2) {
      h.document.visibility(true); h.document.visibility(false);
      h.document.click('resume'); await flush();
    }
    h.api.audio.finish(); await flush(); h.frames(30);
    h.document.click('mistake-continue');
  }
  const summary = studySummary(h.api.state().progress);
  assert.equal(summary.todayAttempts, 3);
  assert.equal(summary.todayCorrect, 0);
  assert.equal(h.api.state().view, 'result');
  assert.equal(h.raf.size, 0);
});
