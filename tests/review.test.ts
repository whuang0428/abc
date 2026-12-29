import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS } from '../src/content.ts';
import {
  beginChoice, firstChoiceSummary, freshProgress, LEGACY_STORAGE_KEY, loadProgress, localDay,
  markExposure, markSeen, recordFirstChoice, saveProgress, STORAGE_KEY, studySummary, validProgress,
} from '../src/progress.ts';
import type { Progress } from '../src/progress.ts';
import { QuestionDeck, selectDailyWords, selectErrorWords, selectReviewWords } from '../src/questions.ts';

const ids = new Set(WORDS.map(w => w.id));
const day = (offset: number, hour = 12) => new Date(2026, 0, 1 + offset, hour).getTime();
const empty = { attempts: 0, correct: 0 };
const hit = { attempts: 1, correct: 1 };
const miss = { attempts: 1, correct: 0 };
const blank = { listen: empty, read: empty, helped: empty };

function initial(...known: string[]) {
  const p = freshProgress();
  for (const id of known) recordFirstChoice(p, id, true, day(0));
  return p;
}

function answer(p: Progress, id: string, mode: 'listen' | 'read', correct = true, now = day(1)) {
  const attempt = beginChoice(p, id, mode, now);
  recordFirstChoice(p, id, correct, now, undefined, attempt);
}

function memory() {
  const rows = new Map<string, string>();
  return {
    getItem: (k: string) => rows.get(k) ?? null,
    setItem: (k: string, v: string) => { rows.set(k, v); },
  };
}

test('only the first submission per local day contributes to one independent mode', () => {
  const p = initial('cat', 'run', 'dog');
  answer(p, 'cat', 'listen');
  answer(p, 'cat', 'read', false);
  answer(p, 'run', 'read', false);
  answer(p, 'run', 'read');
  recordFirstChoice(p, 'dog', true, day(1));
  answer(p, 'dog', 'read');
  answer(p, 'duck', 'listen'); // First-ever answer.
  assert.deepEqual(firstChoiceSummary(p, day(1)), { listen: hit, read: miss, helped: empty });
  assert.equal(studySummary(p, day(1)).delayedAttempts, 3);
  assert.equal(studySummary(p, day(1)).todayAttempts, 7);
  assert.deepEqual(firstChoiceSummary(p, day(2)), blank);
  assert.ok(validProgress(p, ids));
});

test('visible pairs, wrong-answer feedback and manual help count separately from independent recall', () => {
  const p = initial('cat', 'dog', 'run', 'walk');
  assert.ok(markExposure(p, ['cat', 'dog'], day(1)));
  assert.equal(markExposure(p, ['cat', 'dog'], day(1)), false);
  assert.equal(markExposure(p, ['duck'], day(1)), false); // Never answered.
  answer(p, 'cat', 'listen');
  answer(p, 'cat', 'read');
  answer(p, 'dog', 'read', false);
  const attempt = beginChoice(p, 'run', 'read', day(1));
  attempt.helped = true;
  recordFirstChoice(p, 'run', true, day(1), 'run', attempt);
  answer(p, 'walk', 'listen');
  assert.deepEqual(firstChoiceSummary(p, day(1)), { listen: hit, read: empty, helped: { attempts: 3, correct: 2 } });
  assert.equal(p.stats.run.assisted, 0);
  assert.equal(studySummary(p, day(1)).delayedCorrect, 3);
  answer(p, 'cat', 'read', true, day(2));
  assert.deepEqual(firstChoiceSummary(p, day(2)), { ...blank, read: hit });
});

test('opening a prompt does not score it, but abandoning it and reloading counts as help', () => {
  const p = initial('cat', 'dog');
  const storage = memory();
  beginChoice(p, 'cat', 'listen', day(1));
  assert.deepEqual(firstChoiceSummary(p, day(1)), blank);
  assert.ok(saveProgress(storage, p));
  const resumed = loadProgress(storage, ids).progress;
  answer(resumed, 'cat', 'listen');
  answer(resumed, 'dog', 'read');
  assert.ok(saveProgress(storage, resumed));
  const again = loadProgress(storage, ids).progress;
  assert.deepEqual(firstChoiceSummary(again, day(1)), { listen: empty, read: hit, helped: hit });
  assert.equal(again.stats.cat.attempts, 2);
  assert.equal(saveProgress(storage, p), false, 'A stale tab may not override newer evidence');
  assert.equal(saveProgress({ ...storage, setItem: () => { throw Error('full'); } }, initial('run')), false);
});

test('an intervening midnight, rollback or future exposure never generates an independent score', () => {
  const p = initial('cat', 'dog');
  const attempt = beginChoice(p, 'cat', 'read', day(1, 23));
  recordFirstChoice(p, 'cat', true, day(2, 0), 'cat', attempt);
  answer(p, 'cat', 'listen', true, day(2));
  answer(p, 'cat', 'listen', true, day(1)); // Clock rolled back.
  markExposure(p, ['dog'], day(3));
  answer(p, 'dog', 'read', true, day(2));
  assert.deepEqual(firstChoiceSummary(p, day(1)), blank);
  assert.deepEqual(firstChoiceSummary(p, day(2)), blank);
  assert.equal(p.stats.cat.daily?.day, localDay(day(2)));
  assert.ok(validProgress(p, ids));
});

test('v1 and v2 without prompt evidence retain old achievements, never gaining unobserved scores', () => {
  for (const version of [1, 2]) {
    const storage = memory();
    const p = initial('cat');
    delete p.stats.cat.daily;
    const raw = JSON.stringify({ ...p, completed: [1], version });
    storage.setItem(version === 1 ? LEGACY_STORAGE_KEY : STORAGE_KEY, raw);
    const { status, progress } = loadProgress(storage, ids);
    assert.equal(status, 'ok');
    assert.deepEqual(progress.completed, [1]);
    answer(progress, 'cat', 'listen');
    assert.deepEqual(firstChoiceSummary(progress, day(1)), blank);
    assert.equal(studySummary(progress, day(1)).delayedCorrect, 1);
    answer(progress, 'cat', 'read', true, day(2));
    assert.deepEqual(firstChoiceSummary(progress, day(2)).read, hit);
    assert.ok(saveProgress(storage, progress));
    if (version === 1) assert.equal(storage.getItem(LEGACY_STORAGE_KEY), raw);
  }
});

test('a previous-version write on a later day clears only the unconfirmed new evidence', () => {
  const storage = memory();
  const p = initial('cat', 'fish', 'dog');
  answer(p, 'cat', 'read');
  assert.ok(p.stats.cat.starEarned);
  assert.ok(saveProgress(storage, p));
  // Older recordDay rebuilds daily and knows nothing about daily.sample.
  const old = JSON.parse(storage.getItem(STORAGE_KEY)!) as Progress;
  recordFirstChoice(old, 'cat', true, day(2));
  delete old.stats.cat.daily!.sample;
  storage.setItem(STORAGE_KEY, JSON.stringify(old));
  const { progress, status } = loadProgress(storage, ids);
  assert.equal(status, 'ok');
  answer(progress, 'cat', 'listen', true, day(2));
  assert.deepEqual(firstChoiceSummary(progress, day(2)), blank);
  assert.equal(progress.stats.cat.attempts, 4);
  assert.ok(progress.stats.cat.starEarned);
  assert.ok(saveProgress(storage, progress));
});

test('a writer that advances lastPracticed but keeps yesterday’s snapshot cannot create a new first answer', () => {
  const p = initial('cat');
  p.stats.cat.attempts++;
  p.stats.cat.firstCorrect++;
  p.stats.cat.lastPracticed = day(1, 9);
  assert.ok(validProgress(p, ids));
  answer(p, 'cat', 'read');
  assert.deepEqual(firstChoiceSummary(p, day(1)), blank);
  answer(p, 'cat', 'listen', true, day(2));
  assert.deepEqual(firstChoiceSummary(p, day(2)).listen, hit);
});

test('invalid sample metadata cannot be trusted or overwrite the saved bytes', () => {
  const p = initial('cat');
  answer(p, 'cat', 'listen');
  const storage = memory();
  const stat = p.stats.cat, sample = stat.daily!.sample!;
  for (const changed of [null, { ...sample, days: 1 }, { ...sample, days: 3 }, { ...sample, mode: 'other' },
    { ...sample, days: 1.5 }, { ...sample, helped: 0 }, { ...sample, mode: 'mixed' }]) {
    const raw = JSON.stringify({ ...p, stats: { cat: { ...stat, daily: { ...stat.daily, sample: changed } } } });
    storage.setItem(STORAGE_KEY, raw);
    assert.equal(loadProgress(storage, ids).status, 'corrupt');
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
  for (const exposedDay of [-2, 0.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validProgress({ ...p, stats: { cat: { ...stat, exposedDay } } }, ids), false);
  }
});

test('daily practice reserves error places and rotates one-day words before repeatedly studied ones', () => {
  const p = initial('cat', 'dog', 'rabbit', 'fish', 'duck');
  for (const id of p.seen) recordFirstChoice(p, id, true, day(1));
  for (const [i, id] of ['cow', 'sheep', 'pig', 'panda', 'horse'].entries()) {
    recordFirstChoice(p, id, true, day(2) + i);
  }
  assert.deepEqual(selectReviewWords(WORDS, p, 5, day(5)).map(w => w.id), p.seen.slice(0, 5));
  assert.deepEqual(selectDailyWords(WORDS, p, day(5)).map(w => w.id), ['cat', 'cow', 'sheep', 'pig', 'panda']);
  for (const [i, id] of ['cat', 'dog', 'rabbit', 'fish', 'duck'].entries()) {
    recordFirstChoice(p, id, false, day(3) + i);
  }
  assert.deepEqual(selectDailyWords(WORDS, p, day(5)).map(w => w.id), ['cat', 'dog', 'rabbit', 'fish', 'cow']);
  assert.deepEqual(selectErrorWords(WORDS, p).map(w => w.id), ['cat', 'dog', 'rabbit']);
  assert.equal(p.stats.duck.needsReview, true);
});

test('partial themes, skipped practice, a two-day break and two sessions on the same day preserve spacing', () => {
  const p = initial('cat', 'dog', 'apple', 'pear');
  assert.deepEqual(selectDailyWords(WORDS, p, day(1)), []);
  markSeen(p, 'fish');
  assert.equal(selectDailyWords(WORDS, p, day(1)).length, 3);
  markSeen(p, 'cow');
  for (const offset of [3, 3, 4, 7]) {
    const now = day(offset);
    const batch = selectDailyWords(WORDS, p, now);
    assert.equal(batch.length, 4);
    const deck = new QuestionDeck(batch, WORDS, p, () => 0.25, now);
    const seen = new Set<string>();
    for (let i = 0; i < batch.length; i++) {
      const q = deck.next();
      assert.ok(!p.recentAnswered.includes(q.word.id));
      seen.add(q.word.id);
      answer(p, q.word.id, 'listen', true, now);
    }
    assert.equal(seen.size, batch.length);
    assert.equal(p.stats.cat.daily?.sample?.days, offset === 3 ? 2 : 3);
    assert.ok(validProgress(p, ids));
  }
});
