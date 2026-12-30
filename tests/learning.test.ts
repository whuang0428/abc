import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshProgress, markSeen, recordFirstChoice, recordLessonWord, recordAssistedCompletion, completeLevel,
  loadProgress, saveProgress, validProgress, STORAGE_KEY, LEGACY_STORAGE_KEY,
  growthStage, studySummary, localDay, levelsFor, currentCycle,
} from '../src/progress.ts';
import { QuestionDeck, focusLists, mistakes, eligibleReviewWords, selectLessonWords, selectReviewWords } from '../src/questions.ts';
import { WORDS, LEVELS, LEGACY_LEVELS, LESSON_SIZE, THEMES } from '../src/content.ts';
import { existsSync, readFileSync } from 'node:fs';

const ids = new Set(WORDS.map(w => w.id));
function memoryStorage(entries: [string, string][] = []) {
  const data = new Map(entries);
  let writes = 0;
  return {
    data,
    writes: () => writes,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); writes++; },
  };
}

function legacyProgress() {
  return {
    version: 1, completed: [1, 2], seen: ['cat', 'dog'], seconds: 345.5, tutorialDone: true, sfx: false,
    stats: {
      cat: { attempts: 8, firstCorrect: 5, assisted: 2, lastPracticed: 100, needsReview: true },
      dog: { attempts: 4, firstCorrect: 4, assisted: 0, lastPracticed: 200, needsReview: false },
    },
  };
}

test('120 unique words form the opening ten, 22 five-word units and a review finale', () => {
  assert.equal(WORDS.length, 120);
  assert.equal(ids.size, 120);
  assert.equal(Object.keys(THEMES).length, 12);
  assert.equal(LEVELS.length, 24);
  assert.deepEqual(WORDS.slice(0, 30).map(w => w.id), [
    'cat', 'dog', 'rabbit', 'fish', 'duck', 'cow', 'pig', 'sheep', 'horse', 'panda',
    'apple', 'banana', 'pear', 'grape', 'peach', 'mango', 'lemon', 'strawberry', 'watermelon', 'pineapple',
    'red', 'blue', 'yellow', 'green', 'pink', 'orange', 'purple', 'brown', 'black', 'white',
  ]);
  assert.deepEqual(LEVELS.flatMap(l => l.wordIds), WORDS.map(w => w.id));
  assert.deepEqual(LEGACY_LEVELS.flatMap(l => l.wordIds), WORDS.map(w => w.id));
  assert.ok(LEGACY_LEVELS.every(l => l.wordIds.length === 5));
  assert.equal(LEVELS[23].title, '综合复习');
  for (const [index, level] of LEVELS.entries()) {
    assert.equal(level.id, index + 1);
    assert.equal(level.theme, Object.keys(THEMES)[Math.min(11, Math.floor((index + 1) / 2))]);
    assert.equal(level.wordIds.length, index === 0 ? 10 : index === 23 ? 0 : 5);
    assert.ok(level.wordIds.every(id => WORDS.find(w => w.id === id)?.theme === level.theme));
    assert.equal(level.rows, index === 0 ? 3 : 5);
    assert.equal(level.totalZombies, [8, 10, 11, 12, 13, 14][Math.min(index, 5)]);
    assert.equal(level.spawnInterval, [20, 19, 18, 17, 16, 15][Math.min(index, 5)]);
  }
  for (const word of WORDS) {
    assert.ok(word.ipa.startsWith('/') && word.ipa.endsWith('/'), word.id);
    assert.equal(word.accent, 'en-US');
    assert.ok(word.ipaSource?.includes(`/${word.id}#Pronunciation`));
    assert.ok(word.chinese && THEMES[word.theme]);
  }
  assert.equal(WORDS.find(w => w.id === 'read')?.ipa, '/ɹid/');
});

test('all curriculum words have actual image and audio assets (not a pronunciation quality assertion)', () => {
  for (const w of WORDS) {
    assert.ok(existsSync(new URL(`../public/${w.image}`, import.meta.url)), w.image);
    const audio = readFileSync(new URL(`../public/${w.audio}`, import.meta.url));
    assert.ok(audio.length > 1000, w.audio);
    assert.ok(['OggS', 'RIFF'].includes(audio.subarray(0, 4).toString()) || w.audio.endsWith('.mp3'), w.audio);
  }
});

test('first coverage teaches all current words; any four later questions contain at most one old word', () => {
  const p = freshProgress(); p.seen = WORDS.slice(0, 10).map(w => w.id);
  recordFirstChoice(p, 'cat', false, 1);
  const current = WORDS.slice(5, 10), currentIds = new Set(current.map(w => w.id));
  const deck = new QuestionDeck(current, WORDS, p, () => 0.25);
  const questions = Array.from({ length: 49 }, (_, index) => {
    const q = deck.next();
    assert.ok(!p.recentAnswered.includes(q.word.id), `${index}: ${q.word.id}`);
    assert.equal(q.answered, false);
    assert.equal(q.correct, null);
    assert.equal(q.selectedId, null);
    recordFirstChoice(p, q.word.id, q.word.id !== 'cat', index + 2);
    return q;
  });
  assert.equal(new Set(questions.slice(0, 5).map(q => q.word.id)).size, 5);
  assert.ok(questions.slice(0, 5).every(q => currentIds.has(q.word.id)));
  for (let i = 5; i <= questions.length - 4; i++) {
    assert.ok(questions.slice(i, i + 4).filter(q => !currentIds.has(q.word.id)).length <= 1);
  }
  assert.equal(questions.filter(q => !currentIds.has(q.word.id)).length, 11);
  for (const q of questions) {
    assert.equal(q.options.length, 3);
    assert.equal(new Set(q.options.map(w => w.id)).size, 3);
    assert.equal(q.options.filter(w => w.id === q.word.id).length, 1);
    assert.ok(q.options.every(w => w.theme === q.word.theme && p.seen.includes(w.id)));
  }
});

test('fixed old-word pool prioritizes due words then the least recent and never expands preload beyond eight', () => {
  const p = freshProgress(); p.seen = WORDS.map(w => w.id);
  recordFirstChoice(p, 'cat', true, 300);
  recordFirstChoice(p, 'dog', false, 200);
  recordFirstChoice(p, 'rabbit', false, 100);
  const current = WORDS.slice(115, 120);
  const deck = new QuestionDeck(current, WORDS, p, () => 0.5);
  assert.equal(deck.targetWords.length, 8);
  assert.deepEqual(deck.targetWords.slice(5).map(w => w.id), ['rabbit', 'dog', 'fish']);
  const targets = new Set(deck.targetWords.map(w => w.id));
  p.seen.push('not-in-curriculum');
  recordFirstChoice(p, 'duck', false, 400);
  for (let i = 0; i < 100; i++) {
    const q = deck.next();
    assert.ok(targets.has(q.word.id));
    assert.ok(!p.recentAnswered.includes(q.word.id));
    recordFirstChoice(p, q.word.id, i % 3 !== 0, i + 500);
  }
  assert.deepEqual(new Set(deck.targetWords.map(w => w.id)), targets);
});

test('one weak word review uses learned fillers so every repeat follows two different answers', () => {
  const p = freshProgress(); p.seen = WORDS.slice(0, 5).map(w => w.id);
  const deck = new QuestionDeck([WORDS[0]], WORDS, p, () => 0.25);
  assert.equal(deck.next().word.id, WORDS[0].id);
  recordFirstChoice(p, 'cat', false, 1);
  for (let i = 0; i < 30; i++) {
    const q = deck.next();
    assert.ok(!p.recentAnswered.includes(q.word.id));
    assert.ok(q.options.every(w => p.seen.includes(w.id)));
    recordFirstChoice(p, q.word.id, q.word.id !== 'cat', i + 2);
  }
  assert.ok(p.stats.cat.attempts > 3);
  assert.ok(p.stats.cat.needsReview);
});

test('campaign makeup asks only the missing targets, with three choices even for one recent word', () => {
  const p = freshProgress();
  p.seen = WORDS.slice(0, 5).map(w => w.id);
  recordFirstChoice(p, 'cat', true);
  const deck = new QuestionDeck([WORDS[0]], WORDS, p);
  const q = deck.nextMissing();
  assert.equal(q.word.id, 'cat');
  assert.equal(new Set(q.options.map(w => w.id)).size, 3);
  assert.ok(q.options.includes(q.word));
  assert.ok(q.options.every(w => w.theme === q.word.theme && p.seen.includes(w.id)));
  recordFirstChoice(p, q.word.id, true);
  assert.equal(p.stats.cat.starEarned, false);
  assert.throws(() => deck.nextMissing());

  const pair = new QuestionDeck([WORDS[0], WORDS[1], WORDS[0]], WORDS, p);
  assert.deepEqual([pair.nextMissing().word.id, pair.nextMissing().word.id].sort(), ['cat', 'dog']);
  assert.throws(() => pair.nextMissing());
});

test('partial teaching excludes unanswerable old themes and invalid decks fail before play', () => {
  const p = freshProgress(); p.seen = ['cat', 'dog'];
  assert.equal(eligibleReviewWords(WORDS, p).length, 0);
  assert.throws(() => new QuestionDeck([WORDS[0]], WORDS, p));
  assert.throws(() => new QuestionDeck([], WORDS, p));
  p.seen = WORDS.slice(0, 15).map(w => w.id);
  assert.equal(new QuestionDeck(WORDS.slice(0, LESSON_SIZE), WORDS, p).targetWords.length, LESSON_SIZE);
  assert.throws(() => new QuestionDeck(WORDS.slice(0, LESSON_SIZE + 1), WORDS, p));
  p.seen = ['cat', 'dog', 'rabbit', 'fish', 'duck', 'apple'];
  assert.deepEqual(eligibleReviewWords(WORDS, p).map(w => w.id), p.seen.slice(0, 5));
  const deck = new QuestionDeck(WORDS.slice(0, 5), WORDS, p);
  for (let i = 0; i < 40; i++) {
    const q = deck.next();
    assert.equal(q.word.theme, 'animals');
    recordFirstChoice(p, q.word.id, true);
  }
});

test('all 24 original five-word decks preserve two-word spacing across lesson boundaries and shuffled repeats', () => {
  const p = freshProgress();
  let state = 123;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 2 ** 32; };
  for (const level of LEGACY_LEVELS) {
    const current = WORDS.filter(w => level.wordIds.includes(w.id));
    p.seen.push(...current.map(w => w.id));
    const deck = new QuestionDeck(current, WORDS, p, random);
    const optionOrders = new Map<string, Set<string>>();
    for (let i = 0; i < 100; i++) {
      const q = deck.next();
      assert.ok(!p.recentAnswered.includes(q.word.id));
      assert.ok(deck.targetWords.some(w => w.id === q.word.id));
      const orders = optionOrders.get(q.word.id) ?? new Set<string>();
      orders.add(q.options.map(w => w.id).join(',')); optionOrders.set(q.word.id, orders);
      recordFirstChoice(p, q.word.id, i % 4 !== 0, level.id * 100 + i);
    }
    for (const word of current) assert.ok(optionOrders.get(word.id)!.size > 1, word.id);
    assert.ok(deck.targetWords.length <= 8);
  }
  assert.ok(validProgress(p, ids));
});

test('practice stars require two spaced successes and survive errors while review resets', () => {
  const p = freshProgress();
  const answer = (id: string, correct = true) => recordFirstChoice(p, id, correct, 100);
  answer('cat');
  assert.equal(p.stats.cat.reviewStreak, 1);
  answer('cat'); answer('dog'); answer('cat');
  assert.equal(p.stats.cat.reviewStreak, 1, 'Repeated clicks or only one different word cannot earn a star');
  answer('dog'); answer('dog');
  assert.deepEqual(p.recentAnswered, ['cat', 'dog']);
  answer('fish'); answer('cat');
  assert.equal(p.stats.cat.reviewStreak, 2);
  assert.equal(p.stats.cat.starEarned, true);
  answer('cat', false);
  assert.equal(p.stats.cat.starEarned, true);
  assert.equal(p.stats.cat.reviewStreak, 0);
  assert.equal(p.stats.cat.needsReview, true);
  answer('dog'); answer('fish'); answer('cat');
  assert.equal(p.stats.cat.needsReview, true, 'One recovery answer is not enough');
  answer('dog'); answer('fish'); answer('cat');
  assert.equal(p.stats.cat.needsReview, false);
  assert.ok(validProgress(p, ids));
});

test('V2 does not increase assisted statistics and level rewards are sequential and bounded', () => {
  const p = freshProgress();
  recordFirstChoice(p, 'cat', false, 100);
  recordAssistedCompletion(p, 'cat'); recordAssistedCompletion(p, 'cat');
  assert.equal(p.stats.cat.assisted, 0);
  assert.equal(p.stats.cat.attempts, 1);
  completeLevel(p, 2); completeLevel(p, 0); completeLevel(p, 1.5);
  assert.deepEqual(p.completed, []);
  for (let id = 1; id <= 25; id++) { completeLevel(p, id); completeLevel(p, id); }
  assert.deepEqual(p.completed, LEVELS.map(l => l.id));
  assert.ok(validProgress(p, ids));
});

test('ten distinct submissions clear each lesson across reloads, even with every answer wrong', () => {
  const storage = memoryStorage();
  let p = freshProgress();
  recordLessonWord(p, 1, 'cat');
  recordFirstChoice(p, 'cow', true);
  recordLessonWord(p, 1, 'cow');
  recordLessonWord(p, 2, 'cow');
  assert.equal(p.pendingLesson, undefined);
  for (const lesson of LEVELS) {
    const targets = selectLessonWords(lesson, WORDS, p).map(w => w.id);
    for (const id of targets) markSeen(p, id);
    assert.equal(targets.length, LESSON_SIZE);
    for (const [index, id] of targets.entries()) {
      recordFirstChoice(p, id, false);
      recordLessonWord(p, lesson.id, id, index === 0 ? targets : undefined);
      recordLessonWord(p, lesson.id, id);
      assert.ok(saveProgress(storage, p));
      const loaded = loadProgress(storage, ids);
      assert.equal(loaded.status, 'ok');
      p = loaded.progress;
      const done = index === targets.length - 1;
      assert.equal(p.completed.length, done ? lesson.id : lesson.id - 1);
      assert.deepEqual(p.pendingLesson, done ? undefined : {
        level: lesson.id, targets, words: targets.slice(0, index + 1),
      });
      assert.equal(p.stats[id].needsReview, true);
      assert.equal(p.stats[id].starEarned, false);
    }
  }
  assert.deepEqual(p.completed, LEVELS.map(l => l.id));
});

test('a saved target list survives caller changes, old level replays and a different review selection', () => {
  const p = freshProgress();
  p.completed = [1, 2];
  p.seen = WORDS.slice(0, 20).map(w => w.id);
  const targets = [...LEVELS[2].wordIds, ...LEVELS[0].wordIds.slice(0, 5)];
  const original = [...targets];
  recordFirstChoice(p, 'cat', false);
  recordLessonWord(p, 3, 'cat', targets);
  targets.splice(5, 5, ...LEVELS[1].wordIds);
  recordFirstChoice(p, 'cow', true);
  recordLessonWord(p, 2, 'cow', p.seen.slice(0, 10));
  recordLessonWord(p, 3, 'cow', targets);
  recordFirstChoice(p, 'dog', true);
  recordLessonWord(p, 3, 'dog', targets);
  assert.deepEqual(p.pendingLesson, { level: 3, targets: original, words: ['cat', 'dog'] });
  assert.ok(validProgress(p, ids));
});

test('invalid campaign snapshots cannot start a lesson or pass storage validation', () => {
  const p = freshProgress();
  p.seen = WORDS.slice(0, 20).map(w => w.id);
  recordFirstChoice(p, 'cat', true);
  function reject(level: number, targets: string[]) {
    recordLessonWord(p, level, 'cat', targets);
    assert.equal(p.pendingLesson, undefined);
    assert.equal(validProgress({ ...p, pendingLesson: { level, words: ['cat'], targets } }, ids), false);
  }
  reject(1, [...p.seen.slice(0, 5), ...LEVELS[2].wordIds]);
  p.completed = [1];
  reject(2, ['cat', ...p.seen.slice(5, 14)]);
  p.completed = [1, 2];
  const valid = [...LEVELS[2].wordIds, ...p.seen.slice(0, 5)];
  reject(3, valid.slice(0, 9));
  reject(3, [...valid, 'cow']);
  reject(3, [...valid.slice(0, 9), 'cat']);
  reject(3, LEVELS[0].wordIds);
  reject(3, [...valid.slice(0, 9), 'mystery']);
  reject(3, [...valid.slice(0, 9), 'pink']);
  markSeen(p, 'red');
  reject(3, [...valid.slice(0, 9), 'red']);
  markSeen(p, 'green'); markSeen(p, 'blue');
  recordLessonWord(p, 3, 'cat', [...valid.slice(0, 9), 'red']);
  assert.ok(p.pendingLesson);
  assert.ok(validProgress(p, ids));
});

test('invalid pending lessons cannot fabricate progress or overwrite the saved record', () => {
  const p = freshProgress();
  for (const id of [...LEGACY_LEVELS[0].wordIds, 'cow']) recordFirstChoice(p, id, true);
  assert.ok(validProgress(p, ids));
  for (const pendingLesson of [null, {}, { level: 2, words: ['cow'] },
    ...[[], 'cat', ['cat', 'cat'], ['cow'], ['unknown'], LEGACY_LEVELS[0].wordIds].map(words => ({ level: 1, words }))]) {
    const raw = JSON.stringify({ ...p, pendingLesson });
    const storage = memoryStorage([[STORAGE_KEY, raw]]);
    assert.equal(loadProgress(storage, ids).status, 'corrupt');
    assert.equal(storage.writes(), 0);
  }
  assert.equal(validProgress({ ...freshProgress(), seen: ['cat'], pendingLesson: { level: 1, words: ['cat'] } }, ids), false);
});

test('only completed old second lessons keep the old fruit sequence', () => {
  const p = freshProgress();
  delete p.mixedLessons;
  p.completed = [1];
  LEGACY_LEVELS[0].wordIds.forEach(id => recordFirstChoice(p, id, true));
  const targets = selectLessonWords(levelsFor(p)[1], WORDS, p);
  assert.deepEqual(targets.slice(0, 5).map(w => w.id), LEVELS[1].wordIds);
  assert.deepEqual(targets.slice(5).map(w => w.id), LEGACY_LEVELS[1].wordIds);
  assert.deepEqual(new Set([...p.seen, ...targets.map(w => w.id)]), new Set(WORDS.slice(0, 15).map(w => w.id)));
  p.completed.push(2);
  assert.deepEqual(levelsFor(p).slice(0, 24), LEGACY_LEVELS);
  assert.deepEqual(levelsFor(p)[24], { ...LEVELS[23], id: 25 });
  assert.deepEqual(levelsFor(p)[2].wordIds, LEVELS[1].wordIds);
});

test('invalid animal snapshots cannot acquire credit or replace an old second lesson', () => {
  const p = freshProgress();
  delete p.mixedLessons;
  p.completed = [1];
  p.seen = WORDS.slice(0, 15).map(w => w.id);
  recordFirstChoice(p, 'panda', false);
  p.pendingLesson = { level: 2, words: ['panda'], targets: LEVELS[0].wordIds };
  assert.ok(validProgress(p, ids));
  for (const words of [['panda', 'panda'], ['apple'], ['dog']]) {
    assert.equal(validProgress({ ...p, pendingLesson: { ...p.pendingLesson, words } }, ids), false);
  }
  const original = structuredClone(p.pendingLesson);
  recordFirstChoice(p, 'apple', true);
  recordLessonWord(p, 2, 'apple', [...LEVELS[1].wordIds, ...LEGACY_LEVELS[0].wordIds]);
  assert.deepEqual(p.pendingLesson, original);
  assert.equal(p.mixedLessons, undefined);
  assert.equal(validProgress({ ...p, pendingLesson: { ...original, targets: [...LEVELS[1].wordIds, ...LEGACY_LEVELS[1].wordIds] } }, ids), false);
});

test('focus practice requires playable words while history counts all first-choice errors across days', () => {
  const p = freshProgress();
  const today = Date.now();
  const yesterday = today - 86_400_000;
  for (const id of ['dog', 'cat', 'apple', 'fish']) recordFirstChoice(p, id, false, yesterday);
  for (const id of ['cat', 'apple', 'dog', 'dog']) recordFirstChoice(p, id, false, today);
  p.focusWords = ['dog'];
  const { missing, errors, mistakeHistory } = focusLists(WORDS, p);
  assert.deepEqual(missing.map(w => w.id), ['fish', 'cat']);
  assert.deepEqual(errors.map(w => w.id), ['dog', 'cat']);
  // Apple lacks distractors, fish has only one miss. Both still have a history.
  assert.deepEqual(mistakeHistory.map(w => [w.id, mistakes(p, w)]), [['dog', 3], ['cat', 2], ['apple', 2], ['fish', 1]]);
  assert.deepEqual(currentCycle(p, true).covered, new Set(['dog']));
  assert.ok(validProgress(p, ids));
  for (const focusWords of ['cat', null, ['egg'], ['cat', 'cat'], ['unknown']]) {
    assert.equal(validProgress({ ...p, focusWords }, ids), false);
  }
});

test('every error group is bounded and can clear regardless of recent order and partial streaks', () => {
  for (let size = 1; size <= 5; size++) {
    const targets = WORDS.slice(0, size);
    for (const pool of [WORDS.slice(0, Math.max(3, size)), WORDS.slice(0, size + 2)]) {
      const recent = [[], ...pool.flatMap(a => [[a.id], ...pool.filter(b => b !== a).map(b => [a.id, b.id])])];
      for (let mask = 0; mask < 2 ** size; mask++) {
        const base = freshProgress();
        for (const w of pool) recordFirstChoice(base, w.id, true);
        targets.forEach((w, i) => {
          recordFirstChoice(base, w.id, false);
          recordFirstChoice(base, w.id, false);
          base.stats[w.id].reviewStreak = (mask >> i) & 1;
        });
        for (const order of recent) {
          const p = structuredClone(base);
          p.recentAnswered = [...order];
          const deck = new QuestionDeck(targets, pool, p, () => 0.5);
          const total = deck.planErrors();
          assert.deepEqual(p.stats, base.stats);
          assert.deepEqual(p.recentAnswered, order);
          assert.ok(total >= size && total <= 2 * Math.max(3, size));
          for (let i = 0; i < total; i++) {
            const { word } = deck.nextMissing();
            assert.ok(!p.recentAnswered.includes(word.id));
            recordFirstChoice(p, word.id, true);
          }
          for (const word of targets) {
            assert.equal(p.stats[word.id].needsReview, false);
            assert.equal(mistakes(p, word), 2);
          }
        }
      }
    }
  }
});

test('only two spaced successes clear repeated errors, and a new miss immediately puts the word back', () => {
  const p = freshProgress();
  const answer = (id: string, correct = true) => recordFirstChoice(p, id, correct);
  const active = () => focusLists(WORDS, p).errors.map(w => w.id);
  answer('cat', false); answer('cat', false);
  answer('cat'); answer('dog'); answer('dog'); answer('cat');
  assert.equal(p.stats.cat.reviewStreak, 0);
  answer('dog'); answer('fish'); answer('cat');
  answer('cat');
  assert.equal(p.stats.cat.reviewStreak, 1);
  assert.deepEqual(active(), ['cat']);
  answer('dog'); answer('fish'); answer('cat');
  assert.deepEqual(active(), []);
  assert.deepEqual(focusLists(WORDS, p).mistakeHistory.map(w => [w.id, mistakes(p, w)]), [['cat', 2]]);
  assert.equal(p.stats.cat.firstCorrect, 5);
  answer('cat', false);
  assert.equal(p.stats.cat.reviewStreak, 0);
  assert.equal(p.stats.cat.starEarned, true);
  assert.deepEqual(active(), ['cat']);
  assert.equal(mistakes(p, WORDS[0]), 3);
});

test('a migrated review flag decides which historical mistakes still need practice', () => {
  const legacy = legacyProgress();
  legacy.seen.push('fish');
  legacy.stats.dog.firstCorrect = 2;
  const { progress, status } = loadProgress(memoryStorage([[LEGACY_STORAGE_KEY, JSON.stringify(legacy)]]), ids);
  assert.equal(status, 'ok');
  const { errors, mistakeHistory } = focusLists(WORDS, progress);
  assert.deepEqual(errors.map(w => w.id), ['cat']);
  assert.deepEqual(mistakeHistory.map(w => [w.id, mistakes(progress, w)]), [['cat', 3], ['dog', 2]]);
});

test('focused words count once without replacing any of the 120 scheduled reviews or leaking into a new cycle', () => {
  const p = freshProgress();
  p.completed = LEVELS.slice(0, -1).map(l => l.id);
  for (const id of ids) recordFirstChoice(p, id, true);
  p.focusWords = [...ids].slice(0, 45);
  const answered = new Set<string>();
  for (let round = 1; round <= 15; round++) {
    const targets = selectLessonWords(LEVELS[23], WORDS, p).map(w => w.id);
    for (const id of targets) {
      recordFirstChoice(p, id, true);
      recordLessonWord(p, 24, id, targets);
      answered.add(id);
    }
    assert.deepEqual(currentCycle(p).covered, new Set([...answered, ...p.focusWords]));
    assert.equal(currentCycle(p).rounds, round);
    assert.ok(validProgress(p, ids));
  }
  assert.deepEqual(answered, ids);
  assert.equal(currentCycle(p, true).covered.size, 0);
  assert.equal(focusLists(WORDS, p).missing.length, 0);
  const next = selectLessonWords(LEVELS[23], WORDS, p).map(w => w.id);
  recordFirstChoice(p, next[0], false);
  recordLessonWord(p, 24, next[0], next);
  assert.equal(p.focusWords, undefined);
  p.focusWords = [next[1]];
  assert.deepEqual(currentCycle(p, true), { number: 2, rounds: 0, covered: new Set(next.slice(0, 2)) });
  assert.equal(focusLists(WORDS, p).missing.length, 118);
  assert.ok(validProgress(p, ids));
});

test('the finale selects one word per theme, keeps mistakes and rejects a single-theme snapshot', () => {
  const p = freshProgress();
  p.completed = LEVELS.slice(0, 23).map(l => l.id);
  p.seen = [...ids];
  recordFirstChoice(p, 'swim', false);
  const targets = selectLessonWords(LEVELS[23], WORDS, p);
  assert.equal(targets.length, 10);
  assert.equal(new Set(targets.map(w => w.theme)).size, 10);
  assert.equal(targets[0].id, 'swim');
  recordFirstChoice(p, 'cat', true);
  recordLessonWord(p, 24, 'cat', LEVELS[0].wordIds);
  assert.equal(p.pendingLesson, undefined);
  assert.equal(validProgress({ ...p, mixedLessons: 'no' }, ids), false);
});

test('the finale reserves two places for mistakes and eight for neglected words from other themes', () => {
  const p = freshProgress();
  const now = new Date(2026, 4, 15, 12).getTime();
  const firstPerTheme = WORDS.filter((_, i) => i % 10 === 0);
  for (const w of WORDS) recordFirstChoice(p, w.id, true, now - 100);
  const neglected = WORDS.filter((_, i) => i >= 80 && i % 10 === 1);
  for (const w of neglected) p.stats[w.id].lastPracticed = now - 500;
  for (const [i, w] of firstPerTheme.entries()) recordFirstChoice(p, w.id, false, now + i);
  const targets = selectLessonWords(LEVELS[23], WORDS, p, now + 20);
  assert.deepEqual(targets.slice(0, 2), firstPerTheme.slice(0, 2));
  assert.equal(targets.slice(2).length, 8);
  assert.ok(targets.slice(2).every(w => !p.stats[w.id].needsReview));
  assert.deepEqual(targets.slice(2, 6), neglected);
});

test('when a corrected mistake is due, it outranks a due word with no mistakes', () => {
  const p = freshProgress();
  const day = 86_400_000;
  const now = new Date(2026, 4, 15, 12).getTime();
  for (const w of WORDS) recordFirstChoice(p, w.id, true, now - 10 * day);
  recordFirstChoice(p, 'dog', false, now - 6 * day);
  for (const id of ['cat', 'duck', 'dog', 'fish', 'cow', 'dog']) recordFirstChoice(p, id, true, now - 5 * day);
  assert.equal(p.stats.dog.needsReview, false);
  assert.equal(selectLessonWords(LEVELS[23], WORDS, p, now)[0].id, 'dog');
});

test('valid legacy saves migrate once while retaining v1 bytes and all historical counters', () => {
  const legacy = legacyProgress(), raw = JSON.stringify(legacy, null, 2);
  const storage = memoryStorage([[LEGACY_STORAGE_KEY, raw]]);
  const { progress, status } = loadProgress(storage, ids);
  assert.equal(status, 'ok');
  assert.equal(progress.version, 2);
  assert.equal(progress.tutorialDone, false);
  assert.equal(progress.sfx, legacy.sfx);
  assert.equal(progress.seconds, legacy.seconds);
  assert.deepEqual(progress.completed, legacy.completed);
  assert.deepEqual(progress.seen, legacy.seen);
  assert.deepEqual(progress.recentAnswered, []);
  for (const id of ['cat', 'dog'] as const) {
    assert.deepEqual(progress.stats[id], { ...legacy.stats[id], reviewStreak: 0, starEarned: false });
  }
  assert.equal(storage.getItem(LEGACY_STORAGE_KEY), raw);
  assert.equal(storage.writes(), 1);
  assert.deepEqual(loadProgress(storage, ids).progress, progress);
  assert.ok(saveProgress(storage, progress));
  assert.equal(storage.writes(), 1, 'Migration snapshot must match the saved v2 bytes');
  assert.ok(validProgress(progress, ids));
});

test('migration failure and corrupt legacy data preserve originals without silently creating a new save', () => {
  const raw = JSON.stringify(legacyProgress());
  const storage = memoryStorage([[LEGACY_STORAGE_KEY, raw]]);
  const failed = loadProgress({ getItem: storage.getItem, setItem: () => { throw new Error('Quota'); } }, ids);
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.progress.stats.cat.attempts, 8);
  assert.equal(storage.getItem(LEGACY_STORAGE_KEY), raw);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  const corrupt = memoryStorage([[LEGACY_STORAGE_KEY, '{broken']]);
  assert.equal(loadProgress(corrupt, ids).status, 'corrupt');
  assert.equal(corrupt.writes(), 0);
  assert.equal(corrupt.getItem(LEGACY_STORAGE_KEY), '{broken');
  assert.equal(loadProgress({ getItem: () => { throw new Error('Denied'); }, setItem: () => {} }, ids).status, 'unavailable');
});

test('a corrupt v2 save takes precedence over valid v1 and is not overwritten during load', () => {
  const storage = memoryStorage([[STORAGE_KEY, '{broken'], [LEGACY_STORAGE_KEY, JSON.stringify(legacyProgress())]]);
  assert.equal(loadProgress(storage, ids).status, 'corrupt');
  assert.equal(storage.writes(), 0);
  assert.equal(storage.getItem(STORAGE_KEY), '{broken');
});

test('duplicate, inconsistent and unsafe saves are rejected without overwriting the original', () => {
  const p = freshProgress(); recordFirstChoice(p, 'cat', true, 100);
  const malformed = [
    '',
    JSON.stringify({ ...p, version: 1 }),
    JSON.stringify({ ...p, seen: ['cat', 'cat'] }),
    JSON.stringify({ ...p, completed: [1, 1] }),
    JSON.stringify({ ...p, completed: [2] }),
    JSON.stringify({ ...p, completed: [...LEVELS.map(l => l.id), 25] }),
    JSON.stringify({ ...p, seen: [] }),
    JSON.stringify({ ...p, seconds: -1 }),
    JSON.stringify({ ...p, seconds: Number.MAX_SAFE_INTEGER + 1 }),
    JSON.stringify({ ...p, recentAnswered: ['cat', 'cat'] }),
    JSON.stringify({ ...p, recentAnswered: ['dog'] }),
    JSON.stringify({ ...p, stats: { cat: { ...p.stats.cat, attempts: Number.MAX_SAFE_INTEGER + 1 } } }),
    JSON.stringify({ ...p, stats: { cat: { ...p.stats.cat, reviewStreak: 2 } } }),
    JSON.stringify({ ...p, stats: { cat: { ...p.stats.cat, starEarned: true } } }),
  ];
  for (const raw of malformed) {
    const storage = memoryStorage([[STORAGE_KEY, raw]]);
    assert.equal(loadProgress(storage, ids).status, 'corrupt', raw);
    assert.equal(storage.writes(), 0);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
  assert.equal(saveProgress({ getItem: () => null, setItem: () => { throw new Error('Quota'); } }, p), false);
});

test('stale sessions cannot overwrite newer progress or resurrect externally deleted saves', () => {
  const storage = memoryStorage();
  const first = loadProgress(storage, ids).progress;
  const stale = loadProgress(storage, ids).progress;
  first.seen.push('cat');
  assert.equal(saveProgress(storage, first), true);
  const updated = storage.getItem(STORAGE_KEY);
  stale.seen.push('dog');
  assert.equal(saveProgress(storage, stale), false);
  assert.equal(storage.getItem(STORAGE_KEY), updated);
  const fresh = loadProgress(storage, ids).progress;
  fresh.seen.push('dog');
  assert.equal(saveProgress(storage, fresh), true);
  first.seen.push('rabbit');
  assert.equal(saveProgress(storage, first), false, 'Loading another object must not refresh an older snapshot');
  assert.equal(saveProgress(storage, fresh), true);
  assert.equal(storage.writes(), 2, 'An unchanged snapshot need not be rewritten');
  storage.data.delete(STORAGE_KEY);
  assert.equal(saveProgress(storage, fresh), false);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  const destination = memoryStorage();
  assert.equal(saveProgress(destination, fresh), true, 'Saving to another storage preserves the existing API');
  assert.equal(loadProgress(destination, ids).status, 'ok');
});

test('statistics stop at the safe integer limit rather than writing unrepresentable counts', () => {
  const p = freshProgress(); p.seen = ['cat'];
  p.stats.cat = {
    attempts: Number.MAX_SAFE_INTEGER, firstCorrect: 0, assisted: 0, lastPracticed: 100,
    needsReview: true, reviewStreak: 0, starEarned: false,
  };
  recordFirstChoice(p, 'cat', true, 200);
  assert.equal(p.stats.cat.attempts, Number.MAX_SAFE_INTEGER);
  assert.equal(p.stats.cat.firstCorrect, 0);
  assert.equal(p.stats.cat.lastPracticed, 100);
  assert.ok(validProgress(p, ids));
});

const dayAt = (offset: number, hour = 12) => new Date(2026, 2, 7 + offset, hour).getTime();

test('short practice rotates across all 120 words and covers each chosen set with two intervening answers', () => {
  const p = freshProgress();
  p.seen = [...ids];
  const practiced = new Set<string>();
  let time = dayAt(0);
  for (let round = 0; round < 24; round++) {
    const selected = selectReviewWords(WORDS, p, 5, time);
    assert.equal(selected.length, 5);
    const deck = new QuestionDeck(selected, WORDS, p, () => .9);
    for (let index = 0; index < 5; index++) {
      const q = deck.next();
      assert.ok(selected.includes(q.word));
      assert.ok(!p.recentAnswered.includes(q.word.id));
      assert.ok(!practiced.has(q.word.id));
      practiced.add(q.word.id);
      recordFirstChoice(p, q.word.id, true, time++);
    }
  }
  assert.equal(practiced.size, 120);
  for (let size = 3; size <= 5; size++) {
    const current = WORDS.filter(word => p.recentAnswered.includes(word.id)).concat(WORDS.filter(word =>
      !p.recentAnswered.includes(word.id)).slice(0, size - 2));
    const deck = new QuestionDeck(current, WORDS, p, () => 0.99);
    const answers = new Set<string>();
    for (let index = 0; index < size; index++) {
      const q = deck.next();
      assert.ok(!p.recentAnswered.includes(q.word.id));
      answers.add(q.word.id);
      recordFirstChoice(p, q.word.id, true, time++);
    }
    assert.deepEqual(answers, new Set(current.map(w => w.id)));
  }
});

test('review priorities reserve a place for neglected words, and partial themes are omitted', () => {
  const p = freshProgress();
  p.seen = ['cat', 'dog', 'apple'];
  assert.deepEqual(selectReviewWords(WORDS, p), []);
  p.seen = [...WORDS.slice(0, 10).map(w => w.id), 'apple'];
  recordFirstChoice(p, 'cat', true, dayAt(0));
  recordFirstChoice(p, 'dog', false, dayAt(1));
  recordFirstChoice(p, 'rabbit', true, dayAt(1));
  assert.deepEqual(selectReviewWords(WORDS, p, 3, dayAt(1)).map(w => w.id), ['dog', 'cat', 'fish']);
  for (const word of WORDS.slice(3, 8)) recordFirstChoice(p, word.id, false, dayAt(1));
  const chosen = selectReviewWords(WORDS, p, 5, dayAt(1));
  assert.equal(chosen.filter(w => p.stats[w.id]?.needsReview).length, 4);
  assert.equal(chosen[4].id, 'horse');
  assert.equal(selectReviewWords(WORDS, p, 0).length, 0);
  assert.equal(selectReviewWords(WORDS, p, 50).length, 5);
});

test('a persistently missed old word cannot take every old slot or starve easier current words', () => {
  const p = freshProgress();
  p.seen = WORDS.slice(0, 10).map(w => w.id);
  recordFirstChoice(p, 'cat', false, dayAt(0));
  const deck = new QuestionDeck(WORDS.slice(5, 10), WORDS, p, () => .7);
  const old = [];
  for (let i = 0; i < 29; i++) {
    const q = deck.next();
    if (deck.targetWords.slice(5).includes(q.word)) old.push(q.word.id);
    recordFirstChoice(p, q.word.id, !['cat', 'cow', 'pig', 'sheep'].includes(q.word.id), dayAt(1) + i);
  }
  assert.deepEqual(old, ['cat', 'dog', 'rabbit', 'cat', 'dog', 'rabbit']);
  assert.ok(p.stats.horse.attempts > 1 && p.stats.panda.attempts > 1);
});

test('daily summary distinguishes first delayed recall from same-day retries and preserves growth after errors', () => {
  const p = freshProgress();
  p.seen = ['cat', 'dog', 'fish'];
  const answer = (day: number, correct = true) => recordFirstChoice(p, 'cat', correct, dayAt(day), 'dog');
  assert.equal(growthStage(p.stats.cat), 0);
  answer(0);
  assert.equal(growthStage(p.stats.cat), 1);
  for (const id of ['dog', 'fish', 'cat']) recordFirstChoice(p, id, true, dayAt(0, 23));
  assert.equal(growthStage(p.stats.cat), 2);
  assert.deepEqual(studySummary(p, dayAt(0, 23)), {
    todayAttempts: 4, todayCorrect: 4, todayWords: 3, delayedAttempts: 0, delayedCorrect: 0,
    confusions: [], due: 0,
  });
  assert.equal(studySummary(p, dayAt(1, 0)).due, 3);
  assert.equal(studySummary(p, dayAt(1, 0)).todayWords, 0);
  answer(1, false); answer(1);
  assert.equal(studySummary(p, dayAt(1)).confusions.length, 0);
  answer(1, false);
  recordFirstChoice(p, 'dog', true, dayAt(1), 'dog');
  recordFirstChoice(p, 'dog', false, dayAt(1), 'cat');
  assert.deepEqual(studySummary(p, dayAt(1)), {
    todayAttempts: 5, todayCorrect: 2, todayWords: 2, delayedAttempts: 2, delayedCorrect: 1,
    confusions: [{ target: 'cat', selected: 'dog', count: 2 }], due: 3,
  });
  assert.equal(growthStage(p.stats.cat), 2);
  answer(2); answer(2);
  assert.equal(growthStage(p.stats.cat), 3);
  answer(3);
  assert.equal(growthStage(p.stats.cat), 4);
  answer(3, false);
  assert.equal(growthStage(p.stats.cat), 4);
  assert.equal(p.stats.cat.needsReview, true);
  assert.equal(studySummary(p, dayAt(3)).delayedCorrect, 1);
  assert.ok(validProgress(p, ids));
  const storage = memoryStorage();
  assert.ok(saveProgress(storage, p));
  assert.deepEqual(loadProgress(storage, ids).progress, p);
});

test('scheduled intervals advance on due days, early answers keep the deadline and any miss resets it', () => {
  const p = freshProgress();
  const answer = (day: number, correct = true) => recordFirstChoice(p, 'cat', correct, dayAt(day), 'dog');
  assert.equal(localDay(dayAt(2, 0)) - localDay(dayAt(0, 23)), 2);
  for (const [day, gap] of [[0, 1], [1, 3], [4, 7], [11, 14], [25, 30], [55, 30]]) {
    answer(day);
    const dueDay = localDay(dayAt(day + gap));
    assert.equal(p.stats.cat.daily?.dueDay, dueDay);
    answer(day);
    if (gap > 1) answer(day + 1);
    assert.equal(p.stats.cat.daily?.dueDay, dueDay);
    assert.equal(studySummary(p, dayAt(day + gap - 1, 23)).due, 0);
    assert.equal(studySummary(p, dayAt(day + gap, 0)).due, 1);
    assert.ok(validProgress(p, ids));
  }
  answer(57, false);
  assert.equal(p.stats.cat.daily?.dueDay, localDay(dayAt(58)));
  assert.equal(p.stats.cat.daily?.step, 0);
  assert.ok(validProgress(p, ids));
});

test('old saves do not invent past delayed successes and invalid daily records cannot overwrite storage', () => {
  const p = freshProgress();
  p.seen = ['cat', 'dog'];
  p.stats.cat = {
    attempts: 2, firstCorrect: 2, assisted: 0, lastPracticed: dayAt(0), needsReview: false,
    reviewStreak: 2, starEarned: true,
  };
  assert.ok(validProgress(p, ids));
  assert.equal(studySummary(p, dayAt(0)).todayAttempts, 0);
  assert.equal(studySummary(p, dayAt(1)).delayedAttempts, 0);
  recordFirstChoice(p, 'cat', false, dayAt(1), 'dog');
  assert.equal(studySummary(p, dayAt(1)).delayedAttempts, 1);
  const d = p.stats.cat.daily!;
  const invalid = [
    { daily: null }, { daily: { ...d, attempts: 4 } }, { daily: { ...d, correct: -1 } },
    { daily: { ...d, delayed: true } }, { daily: { ...d, recalls: 3 } }, { daily: { ...d, step: -1 } },
    { daily: { ...d, day: .2 } }, { daily: { ...d, dueDay: d.day } }, { daily: { ...d, dueDay: d.day + 40 } },
    { confusions: null }, { confusions: { dog: 0 } }, { confusions: { dog: 1.5 } }, { confusions: { cat: 1 } },
    { confusions: { unknown: 1 } }, { confusions: { dog: 1, fish: 1 } },
  ];
  for (const fields of invalid) {
    const raw = JSON.stringify({ ...p, stats: { cat: { ...p.stats.cat, ...fields } } });
    const storage = memoryStorage([[STORAGE_KEY, raw]]);
    assert.equal(loadProgress(storage, ids).status, 'corrupt', raw);
    assert.equal(storage.writes(), 0);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
});
