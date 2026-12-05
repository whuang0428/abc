import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshProgress, recordFirstChoice, recordAssistedCompletion, completeLevel,
  loadProgress, saveProgress, validProgress, STORAGE_KEY, LEGACY_STORAGE_KEY,
} from '../src/progress.ts';
import { QuestionDeck, eligibleReviewWords } from '../src/questions.ts';
import { WORDS, LEVELS, THEMES } from '../src/content.ts';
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

test('120 unique words form 24 five-word lessons; the original six lessons remain in order', () => {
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
  for (const [index, level] of LEVELS.entries()) {
    assert.equal(level.id, index + 1);
    assert.equal(level.wordIds.length, 5);
    assert.ok(level.wordIds.every(id => WORDS.find(w => w.id === id)?.theme === level.theme));
    assert.equal(level.rows, index === 0 ? 3 : 5);
    assert.equal(level.totalZombies, [8, 10, 12, 14, 16, 18][Math.min(index, 5)]);
    assert.equal(level.spawnInterval, [20, 19, 17, 15, 13, 11.5][Math.min(index, 5)]);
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

test('partial teaching excludes unanswerable old themes and invalid decks fail before play', () => {
  const p = freshProgress(); p.seen = ['cat', 'dog'];
  assert.equal(eligibleReviewWords(WORDS, p).length, 0);
  assert.throws(() => new QuestionDeck([WORDS[0]], WORDS, p));
  assert.throws(() => new QuestionDeck([], WORDS, p));
  assert.throws(() => new QuestionDeck(WORDS.slice(0, 6), WORDS, p));
  p.seen = ['cat', 'dog', 'rabbit', 'fish', 'duck', 'apple'];
  assert.deepEqual(eligibleReviewWords(WORDS, p).map(w => w.id), p.seen.slice(0, 5));
  const deck = new QuestionDeck(WORDS.slice(0, 5), WORDS, p);
  for (let i = 0; i < 40; i++) {
    const q = deck.next();
    assert.equal(q.word.theme, 'animals');
    recordFirstChoice(p, q.word.id, true);
  }
});

test('all 24 decks preserve two-word spacing across lesson boundaries and shuffled repeats', () => {
  const p = freshProgress();
  let state = 123;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 2 ** 32; };
  for (const level of LEVELS) {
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
