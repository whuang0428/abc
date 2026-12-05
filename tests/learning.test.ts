import test from 'node:test';
import assert from 'node:assert/strict';
import { freshProgress, recordFirstChoice, recordAssistedCompletion, completeLevel, loadProgress, saveProgress, STORAGE_KEY } from '../src/progress.ts';
import { QuestionDeck, eligibleReviewWords } from '../src/questions.ts';
import { WORDS, LEVELS } from '../src/content.ts';
import { existsSync, readFileSync } from 'node:fs';

test('all 30 words have distinct IDs, matching themes, IPA and actual image/audio assets', () => {
  assert.equal(WORDS.length, 30);
  assert.equal(new Set(WORDS.map(w => w.id)).size, 30);
  for (const w of WORDS) {
    assert.ok(w.ipa.startsWith('/') && w.ipa.endsWith('/'), w.id);
    assert.ok(existsSync(new URL(`../public/${w.image}`, import.meta.url)), w.image);
    const audio = readFileSync(new URL(`../public/${w.audio}`, import.meta.url));
    assert.ok(audio.length > 1000, w.audio);
    assert.ok(['OggS', 'RIFF'].includes(audio.subarray(0, 4).toString()) || w.audio.endsWith('.mp3'), w.audio);
  }
  assert.equal(LEVELS.flatMap(l => l.wordIds).length, 30);
  assert.equal(new Set(LEVELS.flatMap(l => l.wordIds)).size, 30);
});

test('first cycle covers new words; old words appear at most once each four following questions', () => {
  const p = freshProgress(); p.seen = WORDS.slice(0, 10).map(w => w.id);
  recordFirstChoice(p, 'cat', false);
  const deck = new QuestionDeck(WORDS.slice(5, 10), WORDS, p, () => 0.25);
  const first = Array.from({ length: 5 }, () => deck.next());
  assert.equal(new Set(first.map(q => q.word.id)).size, 5);
  assert.ok(first.every(q => WORDS.slice(5, 10).some(w => w.id === q.word.id)));
  for (let block = 0; block < 3; block++) {
    const questions = Array.from({ length: 4 }, () => deck.next());
    assert.equal(questions.filter(q => WORDS.slice(0, 5).some(w => w.id === q.word.id)).length, 1);
    for (const q of questions) {
      assert.equal(q.options.length, 3);
      assert.equal(new Set(q.options.map(w => w.id)).size, 3);
      assert.equal(q.options.filter(w => w.id === q.word.id).length, 1);
      assert.ok(q.options.every(w => w.theme === q.word.theme));
    }
  }
});

test('one weak word review still has three previously taught options', () => {
  const p = freshProgress(); p.seen = WORDS.slice(0, 5).map(w => w.id);
  const q = new QuestionDeck([WORDS[0]], WORDS, p).next();
  assert.equal(q.word.id, WORDS[0].id);
  assert.equal(q.options.length, 3);
});

test('partial teaching does not enable an impossible review or introduce unanswerable old words', () => {
  const p = freshProgress(); p.seen = ['cat', 'dog'];
  assert.equal(eligibleReviewWords(WORDS, p).length, 0);
  p.seen = ['cat', 'dog', 'rabbit', 'fish', 'duck', 'apple'];
  assert.deepEqual(eligibleReviewWords(WORDS, p).map(w => w.id), p.seen.slice(0, 5));
  const deck = new QuestionDeck(WORDS.slice(0, 5), WORDS, p);
  for (let i = 0; i < 40; i++) assert.equal(deck.next().word.theme, 'animals');
});

test('assisted answers are not independent successes and rewards are idempotent', () => {
  const p = freshProgress();
  recordFirstChoice(p, 'cat', false, 100);
  recordAssistedCompletion(p, 'cat');
  recordAssistedCompletion(p, 'cat');
  assert.deepEqual(p.stats.cat, { attempts: 1, firstCorrect: 0, assisted: 1, lastPracticed: 100, needsReview: true });
  recordFirstChoice(p, 'cat', true, 200);
  assert.equal(p.stats.cat.attempts, 2);
  assert.equal(p.stats.cat.firstCorrect, 1);
  completeLevel(p, 1); completeLevel(p, 1);
  assert.deepEqual(p.completed, [1]);
});

test('corrupt or incompatible saves are preserved; valid saves restore and write failures report false', () => {
  let raw = '{broken'; let writes = 0;
  const storage = { getItem: (_key: string) => raw, setItem: (_key: string, data: string) => { raw = data; writes++; } };
  const ids = new Set(WORDS.map(w => w.id));
  assert.equal(loadProgress(storage, ids).status, 'corrupt');
  assert.equal(writes, 0);
  const p = freshProgress(); p.seen = ['cat']; recordFirstChoice(p, 'cat', true);
  assert.ok(saveProgress(storage, p));
  assert.deepEqual(loadProgress(storage, ids).progress, p);
  raw = JSON.stringify({ ...p, seconds: -1 });
  assert.equal(loadProgress(storage, ids).status, 'corrupt');
  assert.equal(saveProgress({ getItem: () => null, setItem: () => { throw new Error('Quota'); } }, p), false);
  assert.ok(STORAGE_KEY.includes('word-garden'));
});

test('duplicate, inconsistent and unsafe save data is rejected without overwriting the original', () => {
  const p = freshProgress(); p.seen = ['cat']; recordFirstChoice(p, 'cat', true, 100);
  const malformed = [
    '',
    JSON.stringify({ ...p, seen: ['cat', 'cat'] }),
    JSON.stringify({ ...p, completed: [1, 1] }),
    JSON.stringify({ ...p, completed: [2] }),
    JSON.stringify({ ...p, seen: [] }),
    JSON.stringify({ ...p, seconds: Number.MAX_SAFE_INTEGER + 1 }),
    JSON.stringify({ ...p, stats: { cat: { ...p.stats.cat, attempts: Number.MAX_SAFE_INTEGER + 1 } } }),
  ];
  for (const raw of malformed) {
    let writes = 0;
    const storage = { getItem: () => raw, setItem: () => { writes++; } };
    assert.equal(loadProgress(storage, new Set(WORDS.map(w => w.id))).status, 'corrupt', raw);
    assert.equal(writes, 0);
    assert.equal(storage.getItem(), raw);
  }
});

test('stale sessions cannot overwrite newer progress or resurrect externally deleted saves', () => {
  let raw: string | null = null, writes = 0;
  const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; writes++; } };
  const ids = new Set(WORDS.map(w => w.id));
  const first = loadProgress(storage, ids).progress;
  const stale = loadProgress(storage, ids).progress;
  first.seen.push('cat');
  assert.equal(saveProgress(storage, first), true);
  const updated = raw;
  stale.seen.push('dog');
  assert.equal(saveProgress(storage, stale), false);
  assert.equal(raw, updated);
  const fresh = loadProgress(storage, ids).progress;
  fresh.seen.push('dog');
  assert.equal(saveProgress(storage, fresh), true);
  first.seen.push('rabbit');
  assert.equal(saveProgress(storage, first), false, 'Reloading another object must not refresh an old object\'s snapshot');
  assert.equal(saveProgress(storage, fresh), true);
  assert.equal(writes, 2, 'An unchanged snapshot need not be rewritten');
  raw = null;
  assert.equal(saveProgress(storage, fresh), false);
  assert.equal(raw, null);
  let copied: string | null = null;
  const destination = { getItem: () => copied, setItem: (_key: string, value: string) => { copied = value; } };
  assert.equal(saveProgress(destination, fresh), true, 'Saving to another storage preserves the existing API');
  assert.equal(loadProgress(destination, ids).status, 'ok');
});

test('statistics stop at the safe integer limit rather than writing unrepresentable counts', () => {
  const p = freshProgress(); p.seen = ['cat'];
  p.stats.cat = { attempts: Number.MAX_SAFE_INTEGER, firstCorrect: 0, assisted: 0, lastPracticed: 100, needsReview: true };
  recordFirstChoice(p, 'cat', true, 200);
  assert.equal(p.stats.cat.attempts, Number.MAX_SAFE_INTEGER);
  assert.equal(p.stats.cat.firstCorrect, 0);
  assert.equal(p.stats.cat.lastPracticed, 100);
});
