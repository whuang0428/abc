/** Fixed-question coverage, not a prediction of how much a child will learn. */
import assert from 'node:assert/strict';
import { LEGACY_LEVELS, LEVELS, WORDS } from '../src/content.ts';
import type { Word } from '../src/content.ts';
import { beginChoice, freshProgress, localDay, markSeen, recordFirstChoice, recordLessonWord } from '../src/progress.ts';
import { QuestionDeck, selectDailyWords, selectLessonWords, selectReviewWords } from '../src/questions.ts';

function stream(state: number) {
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const byId = new Map(WORDS.map(w => [w.id, w]));

function simulate(seed: number, accuracy: number, daily: boolean, campaign: boolean) {
  const progress = freshProgress();
  const draw = stream(seed + 101), result = stream(seed + 451);
  // Independent oracle: never rely on the saved counter to compute coverage.
  const dates = new Map(WORDS.map(w => [w.id, new Set<number>()]));
  let now = 0, outstanding = 0, revisited = 0;
  function submit(words: Word[], count: number, short = false, level?: number) {
    const deck = new QuestionDeck(words, WORDS, progress, draw, now);
    for (let i = 0; i < count; i++) {
      const q = level ? deck.nextMissing() : deck.next(), id = q.word.id;
      assert.ok(!progress.recentAnswered.includes(id));
      const attempt = short ? beginChoice(progress, id, 'listen', now) : undefined;
      const correct = result() < accuracy;
      const selected = correct ? id : q.options.find(w => w.id !== id)!.id;
      recordFirstChoice(progress, id, correct, now, selected, attempt);
      if (level) recordLessonWord(progress, level, id, words.map(w => w.id));
      const days = dates.get(id)!.add(localDay(now));
      assert.equal(progress.stats[id].daily?.sample?.days, Math.min(3, days.size));
      now += 10_000;
    }
  }
  const levels = campaign ? LEVELS : LEGACY_LEVELS;
  for (const [i, level] of levels.entries()) {
    now = new Date(2026, 0, i + 1, 12).getTime();
    const errors = WORDS.filter(w => progress.stats[w.id]?.needsReview);
    outstanding += errors.length;
    if (i > 0) {
      const batch = daily ? selectDailyWords(WORDS, progress, now) : selectReviewWords(WORDS, progress, 5, now);
      assert.equal(new Set(batch).size, 5);
      if (campaign) {
        const mistakes = batch.filter(w => progress.stats[w.id]?.needsReview);
        assert.ok(mistakes.length >= Math.min(errors.length, 4), 'Prioritize mistakes in the next practice');
      }
      submit(batch, 5, true);
    }
    const targets = campaign ? selectLessonWords(level, WORDS, progress, now) : level.wordIds.map(id => byId.get(id)!);
    for (const word of targets) markSeen(progress, word.id);
    if (campaign) {
      assert.equal(targets.length, 10);
      assert.equal(new Set(targets.map(w => w.id)).size, 10);
      submit(targets, targets.length, false, level.id);
      assert.equal(progress.completed.length, i + 1);
      assert.equal(progress.pendingLesson, undefined);
    } else {
      // Keep the earlier 24-question workload for the original review comparisons.
      submit(targets, 24);
    }
    revisited += errors.filter(w => dates.get(w.id)!.has(localDay(now))).length;
  }
  const coverage = (days: number) => [...dates.values()].filter(d => d.size >= days).length;
  return { two: coverage(2), three: coverage(3), outstanding, revisited };
}

function compare(accuracy: number, daily: boolean, campaign = false) {
  const rows = Array.from({ length: 100 }, (_, seed) => simulate(seed, accuracy, daily, campaign));
  const total = (key: keyof typeof rows[number]) => rows.reduce((sum, row) => sum + row[key], 0);
  const stats = (key: 'two' | 'three') => {
    const values = rows.map(r => r[key]);
    return { min: Math.min(...values), max: Math.max(...values), mean: total(key) / values.length };
  };
  const outstanding = total('outstanding'), revisited = total('revisited');
  const revisitRate = outstanding ? revisited / outstanding : null;
  return { two: stats('two'), three: stats('three'), outstanding, revisited, revisitRate };
}

for (const accuracy of [1, 0.85, 0.55]) {
  const original = compare(accuracy, false), daily = compare(accuracy, true);
  const tenWords = compare(accuracy, true, true);
  console.log(JSON.stringify({ accuracy, original, daily, tenWords }));
  if (accuracy === 1) {
    assert.ok(daily.two.min >= 90 && daily.three.min >= 45, 'All-correct coverage');
  } else if (accuracy === 0.85) {
    assert.ok(daily.two.mean >= 85 && daily.three.mean >= original.three.mean - 2, 'Typical coverage');
    assert.ok(daily.revisitRate! >= 0.95, 'Typical error revisit rate');
  } else {
    assert.ok(daily.revisitRate! >= original.revisitRate!, 'High-error revisit rate');
  }
}
