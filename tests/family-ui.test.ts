import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { beginChoice, freshProgress, loadProgress, recordFirstChoice, recordLessonWord, STORAGE_KEY } from '../src/progress.ts';
import { exportBackup, previewBackup, profileStorage } from '../src/family.ts';
import { WORDS } from '../src/content.ts';

type Harness = ReturnType<typeof createHarness>;
function experienced() {
  const p = freshProgress();
  p.completed = [1, 2, 3, 4];
  p.seen = WORDS.slice(0, 20).map(w => w.id);
  p.tutorialDone = true;
  p.sfx = false;
  return p;
}
function switchTo(h: Harness, slot: 1 | 2) {
  h.document.click('family');
  h.document.click('switch', String(slot));
}
function network(h: Harness, online: boolean) {
  h.navigator.onLine = online;
  h.dispatch(online ? 'online' : 'offline');
}

test('switching profiles resets the collection filter and restores each child’s progress and preferences', async () => {
  const h = createHarness(undefined, experienced());
  const first = h.saved.get(STORAGE_KEY);
  h.document.click('collection');
  h.document.click('filter', 'fruit');
  h.document.click('home');
  switchTo(h, 2);
  assert.equal(h.sessionStorage.getItem('word-garden:slot'), '2');
  assert.equal(h.api.audio.sfx, true);
  assert.deepEqual(h.api.state().progress, freshProgress());
  assert.match(h.document.app.innerHTML, /档案 2 · 换人/);
  h.document.click('collection');
  assert.equal(h.document.querySelectorAll('.dictionary-card').length, WORDS.length);
  h.document.click('home');
  await h.api.openLevel(1);
  h.api.audio.finish(); await flush();
  h.document.click('home');
  assert.equal(h.saved.get(STORAGE_KEY), first);
  switchTo(h, 1);
  assert.equal(h.api.audio.sfx, false);
  assert.deepEqual(h.api.state().progress, experienced());
  switchTo(h, 2);
  assert.deepEqual(h.api.state().progress.seen, ['cat']);
  assert.equal(h.api.state().progress.tutorialDone, false);
});

test('profile two ignores a write to profile one, but a competing write to its own record stops play', async () => {
  const h = createHarness();
  const second = profileStorage(h.localStorage, 2).key;
  h.saved.set(second, JSON.stringify(experienced()));
  switchTo(h, 2);
  await h.startBattle();
  function externalChange(key: string) {
    const oldValue = h.saved.get(key)!;
    const newValue = JSON.stringify({ ...JSON.parse(oldValue), seconds: 5000 });
    h.saved.set(key, newValue);
    h.dispatch('storage', { storageArea: h.localStorage, key, oldValue, newValue });
  }
  externalChange(STORAGE_KEY);
  assert.equal(h.api.state().battle!.state.phase, 'playing');
  assert.equal(h.api.state().progress.sfx, false);
  externalChange(second);
  assert.equal(h.api.state().battle!.state.phase, 'paused');
  assert.ok(h.document.actions.has('reload'));
  const writes = h.storageWrites();
  network(h, false); network(h, true);
  await h.api.resume(); h.dispatch('pagehide');
  assert.equal(h.storageWrites(), writes);
  assert.equal(JSON.parse(h.saved.get(second)!).seconds, 5000);
  assert.equal(h.raf.size, 0);
});

test('corrupted second profile stays untouched, and denied session storage does not move the active profile', () => {
  const h = createHarness(undefined, experienced());
  const second = profileStorage(h.localStorage, 2).key;
  h.saved.set(second, '{broken');
  switchTo(h, 2);
  assert.match(h.document.app.innerHTML, /原存档无法读取/);
  h.document.click('sound');
  switchTo(h, 1);
  assert.equal(h.saved.get(second), '{broken');
  assert.deepEqual(h.api.state().progress, experienced());
  h.sessionStorage.setItem = () => { throw Error('denied'); };
  switchTo(h, 2);
  assert.equal(h.api.state().view, 'family');
  assert.match(h.document.querySelector('.toast')!.textContent, /无法切换/);
  assert.deepEqual(h.api.state().progress, experienced());
});

test('a failed write prevents a silent switch away from unsaved progress', () => {
  const h = createHarness();
  const before = h.saved.get(STORAGE_KEY);
  h.localStorage.setItem = () => { throw Error('quota'); };
  h.document.click('sound');
  switchTo(h, 2);
  assert.equal(h.api.state().view, 'family');
  assert.match(h.document.querySelector('.toast')!.textContent, /无法保存/);
  assert.equal(h.api.state().progress.sfx, false);
  assert.equal(h.saved.get(STORAGE_KEY), before);
});

test('a damaged selection or cancelled preview leaves the file intact, confirmation reloads the chosen profile', async () => {
  const h = createHarness();
  const before = h.saved.get(STORAGE_KEY);
  const valid = exportBackup(experienced(), 2);
  async function choose(text: string) {
    const input = Object.assign(h.document.ids.get('backup')!, {
      click() {}, files: [{ size: text.length, text: async () => text }], onchange: async () => {},
    });
    const box = Object.assign(h.document.ids.get('preview')!, { isConnected: true });
    h.document.click('import');
    await input.onchange();
    return box;
  }
  h.document.click('family');
  assert.match((await choose(valid.slice(0, -1))).textContent, /损坏/);
  assert.equal(h.document.actions.has('restore'), false);
  assert.match((await choose(valid)).innerHTML, /备份来自档案 2/);
  h.document.click('cancel');
  assert.equal(h.saved.get(STORAGE_KEY), before);
  assert.equal(h.document.actions.has('restore'), false);
  await choose(valid);
  assert.equal(h.saved.get(STORAGE_KEY), before);
  h.document.click('restore');
  assert.equal(h.api.state().view, 'home');
  assert.deepEqual(h.api.state().progress, experienced());
  assert.equal(h.api.audio.sfx, false);
  assert.equal(h.saved.size, 1);
  h.document.click('sound');
  assert.equal(JSON.parse(h.saved.get(STORAGE_KEY)!).sfx, true);
});

test('offline menus and battle decks stay inside the first 15 words, reconnect keeps both offline answers and online progress', async () => {
  const h = createHarness(undefined, experienced());
  network(h, false);
  assert.equal(h.document.querySelectorAll('.chapter').length, 2);
  await h.api.openLevel(3);
  assert.equal(h.api.state().view, 'home');
  h.document.click('collection');
  const packed = WORDS.slice(0, 15).map(w => w.id);
  assert.deepEqual(h.document.querySelectorAll('.dictionary-card').map(c => c.dataset.id), packed);
  h.document.click('parent');
  assert.equal(h.document.actions.has('phrase'), false);
  assert.deepEqual(h.document.querySelectorAll('.table-word').map(c => c.dataset.id), packed);
  assert.deepEqual(h.document.querySelectorAll('.focus-word').map(c => c.dataset.id), packed);
  h.document.click('home');
  await h.startBattle(2);
  const targets = h.api.state().deck!.targetWords;
  assert.equal(targets.filter(w => w.theme === 'animals').length, 5);
  assert.equal(targets.filter(w => w.theme === 'fruit').length, 5);
  assert.ok(h.api.audio.prepared.flat().every(id => packed.includes(id)));
  const word = h.api.state().question!.word.id;
  const pending = h.api.answer(word);
  h.api.audio.finish(); await pending;
  h.api.home();
  const offline = h.saved.get(STORAGE_KEY)!;
  assert.equal(JSON.parse(offline).stats[word].firstCorrect, 1);
  network(h, true);
  assert.equal(h.saved.get(STORAGE_KEY), offline);
  assert.equal(h.document.querySelectorAll('.chapter').length, 12);
  assert.deepEqual(h.api.state().progress.completed, [1, 2, 3, 4]);
  h.document.click('collection');
  assert.equal(h.document.querySelectorAll('.dictionary-card').length, WORDS.length);
});

test('losing connection during a fruit battle module load or before makeup never mixes two theme pools', async () => {
  const h = createHarness(undefined, experienced());
  let release!: () => void;
  h.defenseLoader.gate = new Promise(resolve => { release = resolve; });
  await h.prepareBattle(3);
  network(h, false);
  release(); await flush();
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.api.state().battle, null);
  network(h, true);
  await h.prepareBattle(3);
  h.api.begin();
  h.api.state().battle!.state.phase = 'lost'; h.frames(1);
  assert.equal(h.api.state().view, 'result');
  network(h, false);
  h.document.click('practice-level');
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.api.state().deck, null);
});

test('trend bars need evidence per mode, a slow-speed suggestion stays optional and can be switched off', async () => {
  const p = experienced();
  const today = new Date();
  for (const age of [21, 20, 19, 18, 5, 4, 3]) {
    const time = new Date(today.getFullYear(), today.getMonth(), today.getDate() - age, 12).getTime();
    for (const id of ['cat', 'dog']) {
      recordFirstChoice(p, id, age > 14 || id === 'cat', time, undefined, beginChoice(p, id, 'listen', time));
    }
  }
  const h = createHarness(undefined, p);
  h.document.click('parent');
  assert.equal(h.document.querySelectorAll('.bar').length, 2);
  assert.match(h.document.app.innerHTML, /样本不足/);
  assert.equal(h.document.actions.get('suggest')!.getAttribute('aria-pressed'), 'false');
  h.document.click('suggest');
  assert.equal(JSON.parse(h.saved.get(STORAGE_KEY)!).suggestions, true);
  await h.prepareBattle();
  assert.match(h.document.app.innerHTML, /试试「慢一点」/);
  assert.equal(h.api.state().battle!.state.slow, false);
  h.document.click('speed', '1');
  assert.equal(h.api.state().battle!.state.slow, true);
  h.document.click('speed', '0');
  assert.equal(h.api.state().battle!.state.slow, false);
  h.api.home();
  h.document.click('parent');
  h.document.click('suggest');
  assert.equal(JSON.parse(h.saved.get(STORAGE_KEY)!).suggestions, false);
  await h.prepareBattle();
  assert.doesNotMatch(h.document.app.innerHTML, /试试「慢一点」/);
  assert.equal(h.api.state().battle!.state.slow, false);
});

function focusProfile(errors: string[]) {
  const p = freshProgress();
  p.completed = Array.from({ length: 23 }, (_, i) => i + 1);
  for (const word of WORDS) recordFirstChoice(p, word.id, true);
  const targets = (offset: number) => WORDS.filter((_, i) => i % 10 === offset).slice(0, 10).map(w => w.id);
  const first = targets(9);
  for (const id of first) {
    recordFirstChoice(p, id, true);
    recordLessonWord(p, 24, id, first);
  }
  // Both cat and red are still outstanding in the saved replay.
  recordFirstChoice(p, 'apple', true);
  recordLessonWord(p, 24, 'apple', targets(0));
  recordFirstChoice(p, 'dog', false); // A single miss does not qualify for repeated-error practice.
  for (const id of errors) {
    recordFirstChoice(p, id, false);
    recordFirstChoice(p, id, false);
  }
  if (errors.includes('red')) {
    // Two later successes clear the current review flag, but both misses still count.
    for (const id of ['green', 'blue', 'red', 'green', 'blue', 'red', 'cat']) recordFirstChoice(p, id, true);
    assert.equal(p.stats.red.needsReview, false);
  }
  return p;
}

function checkFocusSave(h: Harness, initial: ReturnType<typeof focusProfile>, answered: Set<string>) {
  assert.equal(h.api.state().view, 'parent');
  const covered = new Set([...initial.finale!.words, ...initial.pendingLesson!.words]);
  const extra = new Set([...answered].filter(id => !covered.has(id)));
  assert.ok(h.document.app.innerHTML.includes(`已练 ${covered.size + extra.size}/120 词`));
  assert.match(h.document.app.innerHTML, /已完成 1\/15 场/);
  const { progress, status } = loadProgress(h.localStorage, new Set(WORDS.map(w => w.id)));
  assert.equal(status, 'ok');
  assert.deepEqual(progress.completed, initial.completed);
  assert.deepEqual(progress.pendingLesson, initial.pendingLesson);
  assert.deepEqual(progress.lastFinale, initial.lastFinale);
  assert.equal(progress.finale?.rounds, 1);
  assert.deepEqual(new Set(progress.focusWords), extra);
  return progress;
}

for (const group of ['cat', 'missing']) test(`unreviewed practice for ${group} preserves the unfinished finale`, async () => {
  const initial = focusProfile(['cat', 'red']);
  assert.equal(initial.finale?.rounds, 1);
  assert.deepEqual(initial.pendingLesson?.words, ['apple']);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  h.document.click('focus', group);
  const count = group === 'missing' ? 5 : 1;
  const answered = new Set<string>();
  for (let i = 0; i < count; i++) {
    assert.equal(h.api.state().view, 'practice');
    assert.equal(h.api.state().battle, null);
    assert.ok(h.document.querySelector('.target-picture'));
    h.api.audio.finish(); await flush();
    const q = h.api.state().question!;
    assert.equal(q.options.length, 3);
    answered.add(q.word.id);
    h.document.click('answer', q.word.id);
    h.api.audio.finish(); await flush();
    h.document.click('practice-next');
  }
  assert.equal(h.api.state().view, 'result');
  assert.equal(answered.size, count);
  if (group === 'missing') {
    const covered = new Set([...initial.finale!.words, ...initial.pendingLesson!.words]);
    for (const id of answered) assert.ok(!covered.has(id));
  } else assert.deepEqual(answered, new Set([group]));
  h.document.click('parent');
  const saved = checkFocusSave(h, initial, answered);
  for (const { id } of WORDS) {
    assert.equal(saved.stats[id].attempts, initial.stats[id].attempts + Number(answered.has(id)), id);
    assert.equal(saved.stats[id].firstCorrect, initial.stats[id].firstCorrect + Number(answered.has(id)), id);
  }
});

async function answerFocus(h: Harness, correct = true) {
  h.api.audio.finish(); await flush();
  const { word, options } = h.api.state().question!;
  assert.equal(new Set(options.map(w => w.id)).size, 3);
  assert.ok(!h.api.state().progress.recentAnswered.includes(word.id));
  h.document.click('answer', correct ? word.id : options.find(w => w.id !== word.id)!.id);
  h.api.audio.finish(); await flush();
  if (correct) h.document.click('practice-next');
  else { h.frames(31); h.document.click('mistake-continue'); }
  return word.id;
}

test('the last error gets two spaced chances in one group without replacing the pending lesson', async () => {
  const initial = focusProfile(['cat']);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  const asked: string[] = [];
  for (let i = 1; i <= 6; i++) {
    assert.equal(h.document.querySelector('#practice-count')!.textContent, `第 ${i} / 6 题`);
    asked.push(await answerFocus(h));
    assert.equal(h.api.state().progress.stats.cat.reviewStreak, Math.floor(i / 3));
  }
  assert.equal(h.api.state().view, 'result');
  assert.equal(asked[2], 'cat');
  assert.equal(asked[5], 'cat');
  assert.equal(new Set(asked).size, 3);
  assert.match(h.document.app.innerHTML, /6 \/ 6/);
  assert.match(h.document.app.innerHTML, /本组错词已全部移出/);
  assert.doesNotMatch(h.document.app.innerHTML, /repeat-focus/);
  assert.equal(h.document.querySelectorAll('.word-chip').length, 3);
  h.document.click('parent');
  const saved = checkFocusSave(h, initial, new Set(asked));
  for (const id of new Set(asked)) {
    assert.equal(saved.stats[id].attempts, initial.stats[id].attempts + 2);
    assert.equal(saved.stats[id].firstCorrect, initial.stats[id].firstCorrect + 2);
  }
  assert.equal(saved.stats.cat.needsReview, false);
  assert.match(h.document.app.innerHTML, /反复答错 · 0 词/);
  assert.match(h.document.app.innerHTML, /class="history-word" data-id="cat".*错 2 次/);
});

test('two recent errors can both clear in a single offline group of six', async () => {
  const p = freshProgress();
  for (const id of ['fish', 'cat', 'cat', 'dog', 'dog']) recordFirstChoice(p, id, id === 'fish');
  const h = createHarness(undefined, p);
  network(h, false);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  const asked = [];
  for (let i = 1; i <= 6; i++) {
    assert.equal(h.document.querySelector('#practice-count')!.textContent, `第 ${i} / 6 题`);
    asked.push(await answerFocus(h));
  }
  assert.deepEqual(asked, ['fish', 'cat', 'dog', 'fish', 'cat', 'dog']);
  assert.equal(h.api.state().view, 'result');
  assert.doesNotMatch(h.document.app.innerHTML, /repeat-focus/);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /反复答错 · 0 词/);
  assert.match(h.document.app.innerHTML, /历史错题 · 2 词/);
  assert.equal(h.document.querySelectorAll('.history-word').length, 2);
});

test('a mixed group retries only outstanding targets and preserves the unfinished finale', async () => {
  const initial = focusProfile(['cat', 'red', 'fish']);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  const asked = [];
  // cat has one success, fish still needs two. Miss the last fish.
  while (h.api.state().view === 'practice') {
    assert.ok(asked.length < 6);
    const id = h.api.state().question!.word.id;
    asked.push(await answerFocus(h, id !== 'fish' || !asked.includes('fish')));
  }
  assert.equal(asked.filter(id => id === 'cat').length, 1);
  assert.equal(asked.filter(id => id === 'fish').length, 2);
  assert.match(h.document.app.innerHTML, /本组还需练习 1 个词/);
  assert.equal(h.api.state().progress.stats.cat.needsReview, false);
  h.document.click('repeat-focus');
  assert.equal(h.document.querySelector('#practice-count')!.textContent, '第 1 / 6 题');
  for (let i = 0; i < 6; i++) asked.push(await answerFocus(h));
  assert.doesNotMatch(h.document.app.innerHTML, /repeat-focus/);
  h.document.click('parent');
  const saved = checkFocusSave(h, initial, new Set(asked));
  assert.equal(saved.stats.fish.needsReview, false);
  assert.equal(saved.stats.fish.attempts - saved.stats.fish.firstCorrect, 3);
  assert.equal(saved.stats.cat.attempts, initial.stats.cat.attempts + 1);
});

test('five targets finish even on all misses and never pull a sixth target into replay', async () => {
  const p = freshProgress();
  for (const w of WORDS.slice(0, 6)) {
    recordFirstChoice(p, w.id, false, 1);
    recordFirstChoice(p, w.id, false, 2);
  }
  const h = createHarness(undefined, p);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  for (const correct of [false, true]) {
    const asked = [];
    for (let i = 1; i <= 10; i++) {
      assert.equal(h.document.querySelector('#practice-count')!.textContent, `第 ${i} / 10 题`);
      asked.push(await answerFocus(h, correct));
    }
    assert.deepEqual(new Set(asked), new Set(WORDS.slice(0, 5).map(w => w.id)));
    assert.equal(h.api.state().view, 'result');
    if (!correct) h.document.click('repeat-focus');
  }
  assert.doesNotMatch(h.document.app.innerHTML, /repeat-focus/);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /反复答错 · 1 词/);
  assert.match(h.document.app.innerHTML, /历史错题 · 6 词/);
});

test('selecting one error in a longer list credits the one intervening word already answered', async () => {
  const p = freshProgress();
  for (const id of ['fish', 'fish', 'cat', 'cat', 'dog']) recordFirstChoice(p, id, id === 'dog');
  p.focusWords = ['cat'];
  const h = createHarness(undefined, p);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /反复答错 · 2 词/);
  h.document.click('focus', 'cat');
  assert.equal(h.document.querySelector('#practice-count')!.textContent, '第 1 / 5 题');
  const asked = [];
  for (let i = 0; i < 5; i++) asked.push(await answerFocus(h));
  assert.deepEqual(asked, ['fish', 'cat', 'dog', 'fish', 'cat']);
  assert.equal(h.api.state().view, 'result');
  assert.equal(h.api.state().progress.stats.cat.needsReview, false);
  assert.equal(h.api.state().progress.stats.fish.needsReview, false);
});

test('a missed target ends the finite group and replay recalculates spacing from actual answers', async () => {
  const p = freshProgress();
  for (const id of ['cat', 'cat', 'dog', 'fish']) recordFirstChoice(p, id, id !== 'cat');
  const h = createHarness(undefined, p);
  network(h, false);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  assert.equal(h.document.querySelector('#practice-count')!.textContent, '第 1 / 4 题');
  assert.equal(await answerFocus(h, false), 'cat');
  assert.deepEqual(new Set([await answerFocus(h), await answerFocus(h)]), new Set(['dog', 'fish']));
  assert.equal(await answerFocus(h), 'cat');
  assert.equal(h.api.state().view, 'result');
  assert.equal(h.api.state().progress.stats.cat.reviewStreak, 1);
  h.document.click('repeat-focus');
  assert.equal(h.document.querySelector('#practice-count')!.textContent, '第 1 / 3 题');
  await answerFocus(h);
  h.document.click('parent');
  const saved = loadProgress(h.localStorage, new Set(WORDS.map(w => w.id))).progress;
  assert.equal(saved.stats.cat.attempts, 4);
  const next = createHarness(undefined, saved);
  next.document.click('parent');
  next.document.click('focus', 'errors');
  assert.equal(next.document.querySelector('#practice-count')!.textContent, '第 1 / 2 题');
  await answerFocus(next);
  assert.equal(await answerFocus(next), 'cat');
  assert.equal(next.api.state().view, 'result');
  assert.equal(next.api.state().progress.stats.cat.needsReview, false);
  assert.deepEqual(new Set(next.api.state().progress.focusWords), new Set(['cat', 'dog', 'fish']));
});

test('disconnect during an error group keeps submitted answers and discards unavailable prompts', async () => {
  const p = freshProgress();
  for (const id of ['cat', 'cat', 'dog', 'fish', 'red', 'blue', 'green']) recordFirstChoice(p, id, id !== 'cat');
  recordFirstChoice(p, 'red', false);
  recordFirstChoice(p, 'dog', true);
  const h = createHarness(undefined, p);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  assert.equal(await answerFocus(h), 'cat');
  assert.equal(h.api.state().question!.word.id, 'red');
  network(h, false);
  assert.equal(h.api.state().view, 'parent');
  assert.equal(h.api.state().progress.stats.cat.reviewStreak, 1);
  assert.equal(h.api.state().progress.stats.red.attempts, p.stats.red.attempts);
  h.document.click('focus', 'errors');
  for (let i = 0; i < 3; i++) assert.ok(['cat', 'dog', 'fish'].includes(await answerFocus(h)));
  assert.equal(h.api.state().progress.stats.cat.needsReview, false);
});

test('replaying after disconnect returns to the parent list when the other known words are unavailable', async () => {
  const p = freshProgress();
  for (const id of ['apple', 'apple', 'mango', 'lemon']) recordFirstChoice(p, id, id !== 'apple');
  const h = createHarness(undefined, p);
  h.document.click('parent');
  h.document.click('focus', 'errors');
  for (let i = 0; i < 4; i++) await answerFocus(h, i !== 3);
  assert.equal(h.api.state().view, 'result');
  network(h, false);
  h.document.click('repeat-focus');
  assert.equal(h.api.state().view, 'parent');
  assert.match(h.document.app.innerHTML, /反复答错 · 0 词/);
  assert.match(h.document.app.innerHTML, /class="history-word" data-id="apple".*错 3 次/);
  network(h, true);
  assert.match(h.document.app.innerHTML, /反复答错 · 1 词/);
});

test('offline focus practice and history both stay inside the pack without losing other mistakes', () => {
  const h = createHarness(undefined, focusProfile(['cat', 'red', 'mango']));
  const history = () => h.document.querySelectorAll('.history-word').map(row => row.dataset.id).sort();
  network(h, false);
  h.document.click('parent');
  assert.deepEqual(history(), ['cat', 'dog']);
  assert.match(h.document.app.innerHTML, /反复答错 · 1 词/);
  network(h, true);
  h.document.click('parent');
  assert.deepEqual(history(), ['cat', 'dog', 'mango', 'red']);
  assert.match(h.document.app.innerHTML, /反复答错 · 2 词/);
});

test('clearing the last repeated error keeps its history, backup and unfinished lesson intact', async () => {
  const initial = focusProfile(['cat']);
  for (const id of ['dog', 'fish', 'cat', 'dog', 'fish']) recordFirstChoice(initial, id, true);
  assert.equal(initial.stats.cat.reviewStreak, 1);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  assert.match(h.document.app.innerHTML, /连对 1\/2/);
  h.document.click('focus', 'errors');
  h.api.audio.finish(); await flush();
  h.document.click('answer', 'cat');
  h.api.audio.finish(); await flush();
  h.document.click('practice-next');
  h.document.click('parent');
  const saved = checkFocusSave(h, initial, new Set(['cat']));
  assert.equal(saved.stats.cat.needsReview, false);

  const target = profileStorage(h.localStorage, 2);
  const ids = new Set(WORDS.map(w => w.id));
  loadProgress(target, ids);
  assert.ok(previewBackup(exportBackup(saved, 1), ids, target)?.commit());
  const restored = loadProgress(target, ids).progress;
  assert.deepEqual(restored, saved);
  const next = createHarness(undefined, restored);
  next.document.click('parent');
  assert.doesNotMatch(next.document.app.innerHTML, /data-action="focus" data-id="(errors|cat)"/);
  assert.match(next.document.app.innerHTML, /反复答错 · 0 词/);
  assert.match(next.document.app.innerHTML, /历史错题 · 2 词/);
  assert.match(next.document.app.innerHTML, /class="history-word" data-id="cat".*错 2 次/);
  assert.match(next.document.app.innerHTML, /class="history-word" data-id="dog".*错 1 次/);
});

test('leaving parent practice counts a wrong answer but not the next prompt or the selected distractor', async () => {
  const initial = focusProfile(['cat']);
  const h = createHarness(undefined, initial);
  h.document.click('parent');
  h.document.click('focus', 'missing');
  h.api.audio.finish(); await flush();
  h.document.click('parent');
  checkFocusSave(h, initial, new Set());

  h.document.click('focus', 'missing');
  h.api.audio.finish(); await flush();
  const { word, options } = h.api.state().question!;
  h.document.click('answer', options.find(w => w.id !== word.id)!.id);
  h.api.audio.finish(); await flush();
  h.frames(31);
  h.document.click('mistake-continue');
  h.api.audio.finish(); await flush();
  assert.notEqual(h.api.state().question!.word.id, word.id);
  h.document.click('parent');
  const saved = checkFocusSave(h, initial, new Set([word.id]));
  assert.equal(saved.stats[word.id].attempts, initial.stats[word.id].attempts + 1);
  assert.equal(saved.stats[word.id].firstCorrect, initial.stats[word.id].firstCorrect);
  const reloaded = createHarness(undefined, saved);
  reloaded.document.click('parent');
  checkFocusSave(reloaded, initial, new Set([word.id]));
});
