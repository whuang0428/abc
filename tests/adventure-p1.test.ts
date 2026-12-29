import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { LEVELS, WORDS, THEMES } from '../src/content.ts';
import { freshProgress, recordFirstChoice, recordLessonWord, loadProgress, LEGACY_STORAGE_KEY, STORAGE_KEY } from '../src/progress.ts';

type Harness = ReturnType<typeof createHarness>;
function profile(completed = 5) {
  const p = freshProgress();
  p.completed = LEVELS.slice(0, completed).map(l => l.id);
  p.seen = LEVELS.slice(0, completed).flatMap(l => l.wordIds);
  p.tutorialDone = true;
  return p;
}
const reload = (h: Harness) => loadProgress(h.localStorage, new Set(WORDS.map(w => w.id)));
async function lesson(h: Harness) {
  for (let i = 0; i < 5; i++) {
    h.api.audio.finish(); await flush();
    h.document.click('learn-next'); await flush();
  }
}

test('all new course positions map to twelve illustrated chapters and end at lesson 24', () => {
  for (let n = 0; n <= 24; n++) {
    const h = createHarness(undefined, profile(n));
    const html = h.document.app.innerHTML;
    for (const theme of Object.keys(THEMES)) assert.ok(html.includes('garden/' + theme + '.webp'));
    assert.equal(h.document.querySelectorAll('.chapter').length, 12);
    assert.equal(h.document.querySelectorAll('.current').length, Number(n < 24));
    const steps = h.document.elements.filter(el => el.getAttribute('aria-current') === 'step');
    assert.deepEqual(steps.map(e => e.dataset.id), n < 24 ? [String(n + 1)] : []);
    assert.equal((html.match(/✓ 已完成/g) ?? []).length, n);
    assert.equal(h.document.actions.has('recap'), n === 24);
    assert.match(html, /\/ 24 关/);
    assert.doesNotMatch(html, /data-id="25"/);
    if (n < 23) {
      h.document.click('level', String(n + 2));
      assert.equal(h.api.state().view, 'home');
    }
  }
});

test('extra practice freezes on an unanswered question and keeps the chosen speed on retry', async () => {
  const h = createHarness(undefined, profile(), 21);
  await h.prepareBattle(6);
  const state = () => h.api.state().battle!.state;
  assert.match(h.document.app.innerHTML, /额外练习/);
  const meter = () => h.document.ids.get('wave-label')!.textContent;
  assert.equal(h.document.ids.get('wave-fill')!.style.width, '0%');
  assert.equal(meter(), '已练 0/10');
  h.document.click('route', 'short');
  assert.equal(meter(), '准备防线');
  h.document.click('route', 'full');
  assert.equal(meter(), '已练 0/10');
  h.document.click('speed', '1'); h.document.click('route', 'short');
  assert.equal(state().totalZombies, 8);
  assert.equal(meter(), '准备防线');
  assert.equal(state().slow, true);
  assert.deepEqual(h.api.state().deck!.targetWords.slice(0, 5).map(w => w.id), LEVELS[5].wordIds);
  h.document.click('begin');
  assert.equal(h.document.querySelector('.routes'), null);
  h.frames(150); h.api.audio.finish(); await flush();
  const waiting = state().elapsed;
  h.frames(500);
  assert.equal(state().elapsed, waiting);
  assert.equal(h.api.state().view, 'battle');
  assert.ok(h.api.state().questionReady);
  assert.deepEqual(reload(h).progress.stats, {});
  await answerPractice(h);
  assert.ok(!h.document.app.innerHTML.includes('进入下一关'));
  assert.equal(reload(h).progress.completed.length, 5);
  assert.equal(reload(h).progress.leaves, undefined);
  assert.equal(reload(h).progress.pendingLesson, undefined);
  h.document.click('retry'); await lesson(h);
  assert.equal(state().totalZombies, 8);
  assert.equal(state().slow, true);
  h.document.click('route', 'full');
  assert.equal(state().totalZombies, 14);
});

async function answerPractice(h: Harness) {
  for (let i = 0; i < 5100 && h.api.state().view === 'battle'; i++) {
    if (h.api.state().audioPlaying) { h.api.audio.finish(); await flush(); }
    if (h.api.state().questionReady) h.document.click('answer', h.api.state().question!.word.id);
    h.frames(1);
  }
  assert.equal(h.api.state().view, 'result');
}

test('extra practice on an earlier lesson preserves the current campaign words', async () => {
  const p = profile(6);
  const id = LEVELS[6].wordIds[0];
  recordFirstChoice(p, id, false);
  const targets = [...LEVELS[6].wordIds, ...p.seen.slice(0, 5)];
  p.seen.push(...LEVELS[6].wordIds.slice(1));
  recordLessonWord(p, 7, id, targets);
  const h = createHarness(undefined, p, 25);
  await h.prepareBattle(6);
  h.document.click('route', 'short'); h.document.click('begin');
  const s = h.api.state().battle!.state;
  await answerPractice(h);
  assert.equal(s.phase, 'won');
  assert.equal(s.spawned, 8);
  assert.match(h.document.app.innerHTML, /本组练到 10 \/ 10/);
  assert.equal(h.document.actions.has('practice-level'), false);
  assert.deepEqual(reload(h).progress.completed, p.completed);
  assert.deepEqual(reload(h).progress.pendingLesson, { level: 7, words: [id], targets });
  h.document.click('level', '6'); await lesson(h);
  assert.equal(h.api.state().battle!.state.totalZombies, 14);
});

test('only lesson six presents the special route, warns before planting and releases the restriction', async () => {
  const h = createHarness(undefined, profile(23));
  for (const id of [5, 7, 24, 6]) {
    await h.prepareBattle(id);
    assert.equal(h.document.elements.some(b => b.dataset.id === 'special'), id === 6);
    assert.equal(h.document.elements.some(b => b.dataset.id === 'short'), id >= 6);
  }
  h.document.click('route', 'special');
  assert.match(h.document.ids.get('enemy-warning')!.textContent, /第 3 路/);
  h.api.pause(); await h.api.resume();
  h.document.click('route', 'short');
  assert.equal(h.document.ids.get('enemy-warning')!.textContent, '');
  assert.equal(h.document.querySelectorAll('.warned').length, 0);
  h.document.click('route', 'special');
  h.document.click('begin');
  const state = h.api.state().battle!.state;
  assert.equal(state.spawnSchedule[0].row, 2);
  assert.equal(state.flagRow, 2);
  assert.equal(h.document.querySelectorAll('.warned').length, 1);
  h.document.click('lane', '1');
  assert.equal(state.flagRow, 2);
  h.frames(71);
  assert.equal(state.plants.find(p => p.kind === 'shooter')?.row, 2);
  assert.equal(state.sun, 0);
  assert.equal(state.openingRow, undefined);
  assert.equal(h.document.querySelectorAll('.warned').length, 0);
  if (h.api.state().audioPlaying) {
    h.api.audio.finish(); await flush();
    h.document.click('answer', h.api.state().question!.word.id);
    h.api.audio.finish(); await flush();
    h.frames(20);
  }
  h.document.click('lane', '1');
  assert.equal(state.flagRow, 1);
  assert.equal(h.document.querySelectorAll('.lane-choice')[1].getAttribute('aria-pressed'), 'true');
  h.document.click('pause'); h.document.click('home');
  await h.prepareBattle(6);
  assert.equal(h.api.state().battle!.state.openingRow, undefined);
});

test('completed reviews light a chapter only once, partial and zero-answer runs earn nothing', async () => {
  const h = createHarness(undefined, profile(1));
  h.document.click('practice'); h.document.click('home');
  assert.equal(reload(h).progress.leaves, undefined);
  for (let i = 0; i < 2; i++) {
    h.document.click('read'); await flush();
    for (let k = 0; k < 5; k++) {
      h.document.click('answer', h.api.state().question!.word.id);
      h.api.audio.finish(); await flush();
      h.document.click('practice-next'); await flush();
    }
    assert.equal(h.api.state().view, 'result');
    assert.equal(h.document.app.innerHTML.includes('点亮了 1 片金叶'), i === 0);
    assert.deepEqual(reload(h).progress.leaves, [1]);
    h.document.click('home');
    assert.equal(h.document.querySelectorAll('.gold').length, 1);
  }
});

test('an old 24-level finish unlocks review without changing any saved records', async () => {
  const p = profile(24);
  delete p.mixedLessons;
  recordFirstChoice(p, 'swim', false);
  p.leaves = [3, 5];
  const h = createHarness(undefined, p);
  assert.match(h.document.app.innerHTML, /已完成 <b>24<\/b> \/ 25 关/);
  assert.match(h.document.app.innerHTML, /继续冒险 · 第 25 关/);
  assert.equal(h.document.actions.has('recap'), false);
  assert.deepEqual(reload(h).progress, p);
  h.document.click('level', '25'); await flush();
  assert.equal(h.api.state().view, 'battle');
  const words = h.api.state().deck!.targetWords;
  assert.equal(new Set(words.map(w => w.theme)).size, 10);
  assert.ok(words.some(w => w.id === 'swim'));
  assert.deepEqual(reload(h).progress, p);
});

for (const total of [24, 25]) test(`completed ${total}-level course can replay its own ending and hear mistakes without extra awards`, async () => {
  const initial = profile(24);
  if (total === 25) {
    delete initial.mixedLessons;
    initial.completed.push(25);
  }
  recordFirstChoice(initial, 'cat', false);
  const h = createHarness(undefined, initial);
  for (let n = 0; n < 2; n++) {
    h.document.click('recap');
    assert.match(h.document.app.innerHTML, /易错词/);
    assert.ok(h.document.app.innerHTML.includes(`完成 ${total} 关`));
    assert.ok(h.document.app.innerHTML.includes(`再玩第 ${total} 关`));
    assert.equal(h.document.querySelectorAll('.word-chip').length, 1);
    h.document.click('word-audio', 'cat');
    assert.equal(h.api.audio.spoken.at(-1), 'cat');
    h.document.click('home');
    assert.equal(reload(h).progress.completed.length, total);
    assert.equal(reload(h).progress.leaves, undefined);
    assert.equal(reload(h).progress.stats.cat.attempts, 1);
  }
  h.document.click('recap'); h.document.click('level', String(total)); await flush();
  assert.equal(h.api.state().view, 'battle');
  assert.match(h.document.app.innerHTML, /综合复习/);
  assert.ok(h.api.state().deck!.targetWords.some(w => w.id === 'cat'));
});

test('a replay keeps the recap and resumes the same remaining words before rotating on retry', async () => {
  const h = createHarness(undefined, profile(24));
  await h.startBattle(24);
  const first = h.api.state().question!.word.id;
  h.document.click('answer', first);
  const { progress, status } = reload(h);
  assert.equal(status, 'ok');
  const targets = progress.pendingLesson!.targets!;
  assert.equal(progress.lastFinale, undefined);
  // A new mistake outside the set must wait for the next round.
  const missed = WORDS.find(w => !targets.includes(w.id))!.id;
  recordFirstChoice(progress, missed, false);
  const resumed = createHarness(undefined, progress);
  assert.match(resumed.document.app.innerHTML, /已练 1\/10，继续练 9 个词/);
  resumed.document.click('recap');
  assert.match(resumed.document.app.innerHTML, /继续练第 24 关/);
  assert.match(resumed.document.app.innerHTML, /已练 1\/120 词/);
  resumed.document.click('level', '24'); await flush();
  const answered = new Set([first]);
  for (let i = 1; i < 10; i++) {
    const id = resumed.api.state().question!.word.id;
    answered.add(id);
    resumed.api.audio.finish(); await flush();
    resumed.document.click('answer', id);
    resumed.api.audio.finish(); await flush();
    if (i < 9) resumed.document.click('practice-next');
  }
  assert.deepEqual(answered, new Set(targets));
  assert.deepEqual(reload(resumed).progress.lastFinale, targets);
  assert.match(resumed.document.app.innerHTML, /已完成 1\/15 场/);
  assert.match(resumed.document.app.innerHTML, /已练 10\/120 词/);
  resumed.document.click('retry'); await flush();
  const next = resumed.api.state().deck!.targetWords;
  assert.ok(next.some(w => w.id === missed));
  assert.ok(next.every(w => !answered.has(w.id)));
});

test('finale fills gaps in old card history and never counts optional battles as full rounds', async () => {
  const p = profile(23);
  p.seen = p.seen.filter(id => id !== 'pear');
  const h = createHarness(undefined, p);
  await h.api.openLevel(24);
  assert.equal(h.api.state().view, 'learn');
  assert.equal(h.api.audio.spoken.at(-1), 'pear');
  assert.ok(!reload(h).progress.seen.includes('pear'));
  h.api.audio.finish(); await flush();
  h.document.click('learn-next'); await flush();
  assert.equal(reload(h).progress.seen.length, 120);
  assert.match(h.document.app.innerHTML, /已练 0\/120 词/);
  h.document.click('route', 'short'); h.document.click('begin');
  await answerPractice(h);
  assert.equal(reload(h).progress.finale, undefined);
});

test('last round resumes at 119 words, reaches 120 and starts a new cycle only on replay', async () => {
  const p = profile(24);
  for (const id of p.seen) recordFirstChoice(p, id, true);
  const last = WORDS.filter((_, i) => i % 10 === 0).slice(0, 10).map(w => w.id);
  const targets = WORDS.filter((_, i) => i % 10 === 1).slice(0, 10).map(w => w.id);
  p.lastFinale = last;
  p.finale = { rounds: 14, words: p.seen.filter(id => !targets.slice(2).includes(id)) };
  for (const id of targets.slice(0, 9)) recordLessonWord(p, 24, id, targets);
  const h = createHarness(undefined, p);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /已完成 14\/15 场/);
  assert.match(h.document.app.innerHTML, /已练 119\/120 词.*还剩 1 词/);
  h.document.click('home'); h.document.click('level', '24'); await flush();
  h.api.audio.finish(); await flush();
  h.document.click('answer', targets[9]);
  const saved = reload(h);
  assert.equal(saved.status, 'ok');
  assert.equal(saved.progress.finale?.words.length, 120);
  h.api.audio.finish(); await flush();
  assert.match(h.document.app.innerHTML, /已完成 15\/15 场/);
  assert.match(h.document.app.innerHTML, /已练 120\/120 词（100%）/);
  h.document.click('recap');
  assert.match(h.document.app.innerHTML, /第 1 期/);
  h.document.click('level', '24'); await flush();
  assert.match(h.document.app.innerHTML, /第 2 期.*已完成 0\/15 场/);
  assert.match(h.document.app.innerHTML, /已练 0\/120 词/);
  assert.deepEqual(reload(h).progress, saved.progress);
});

test('invalid P1 extensions remain intact instead of being overwritten', () => {
  const h = createHarness();
  for (const data of [{ leaves: [0] }, { leaves: [3,3] }, { leaves: [13] }, { phrases: { correct: 2, attempts: 1 } },
    { phrases: { correct: -1, attempts: 1 } }, { phrases: null }]) {
    const raw = JSON.stringify({ ...profile(), ...data });
    h.saved.set(STORAGE_KEY, raw);
    assert.equal(reload(h).status, 'corrupt');
    assert.equal(h.saved.get(STORAGE_KEY), raw);
  }
});

test('migration only trusts known v1 fields and never imports inferred leaves, scores or pending lessons', () => {
  const raw = JSON.stringify({ ...profile(3), version: 1, leaves: [2], phrases: 'legacy', pendingLesson: { level: 4, words: ['mango'] } });
  const storage = new Map([[LEGACY_STORAGE_KEY, raw]]);
  const read = () => loadProgress({ getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v) }, new Set(WORDS.map(w => w.id)));
  const { progress } = read();
  assert.equal(progress.leaves, undefined);
  assert.equal(progress.phrases, undefined);
  assert.equal(progress.pendingLesson, undefined);
  assert.deepEqual(progress.completed, [1, 2, 3]);
  assert.equal(storage.get(LEGACY_STORAGE_KEY), raw);
  assert.equal(read().status, 'ok');
});
