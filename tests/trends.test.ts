import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS } from '../src/content.ts';
import {
  beginChoice, firstChoiceSummary, freshProgress, loadProgress, localDay, markExposure,
  recordFirstChoice, saveProgress, trendSummary, validProgress,
} from '../src/progress.ts';
import type { PracticeMode, Progress } from '../src/progress.ts';

const ids = new Set(WORDS.map(w => w.id));
const day = (offset: number) => new Date(2026, 2, 1 + offset, 12).getTime();
const previous = [1, 7, 14], recent = [15, 21, 28];
const insufficient = { listen: undefined, read: undefined, slow: false };

function initial() {
  const p = freshProgress();
  for (const id of ['cat', 'dog', 'fish', 'rabbit', 'duck', 'cow']) recordFirstChoice(p, id, true, day(0));
  return p;
}

function answer(p: Progress, offset: number, id: string, mode: PracticeMode, correct = true) {
  const now = day(offset);
  recordFirstChoice(p, id, correct, now, undefined, beginChoice(p, id, mode, now));
}

function samples(p: Progress, dates: number[], mode: PracticeMode = 'listen', count = 2, hits = count) {
  for (const offset of dates) {
    p.seen.slice(0, count).forEach((id, i) => answer(p, offset, id, mode, i < hits));
  }
}

test('history counts each confirmed independent first answer once, in its original mode', () => {
  const p = initial();
  answer(p, 1, 'cat', 'listen');
  answer(p, 1, 'cat', 'read', false);
  answer(p, 1, 'dog', 'read', false);
  answer(p, 1, 'dog', 'read');
  answer(p, 1, 'fish', 'mixed');
  answer(p, 1, 'fish', 'listen');
  markExposure(p, ['duck'], day(1));
  answer(p, 1, 'duck', 'listen');
  const help = beginChoice(p, 'cow', 'read', day(1));
  help.helped = true;
  recordFirstChoice(p, 'cow', true, day(1), undefined, help);
  answer(p, 1, 'horse', 'read'); // No previous study.
  const interrupted = beginChoice(p, 'rabbit', 'read', day(1));
  recordFirstChoice(p, 'rabbit', true, day(2), undefined, interrupted);
  answer(p, 2, 'cat', 'read');
  assert.deepEqual(p.history, [[localDay(day(1)), 1, 1, 1, 0], [localDay(day(2)), 0, 0, 1, 1]]);
  assert.deepEqual(firstChoiceSummary(p, day(1)).helped, { attempts: 2, correct: 2 });
  assert.ok(validProgress(p, ids));
});

test('older saves without history do not gain inferred observations from daily or lifetime scores', () => {
  const p = initial();
  samples(p, [...previous, ...recent]);
  delete p.history;
  assert.ok(validProgress(p, ids));
  assert.deepEqual(trendSummary(p, day(28)), insufficient);
  answer(p, 28, 'cat', 'listen');
  assert.equal(p.history, undefined);
  answer(p, 29, 'dog', 'read', false);
  assert.deepEqual(p.history, [[localDay(day(29)), 0, 0, 1, 0]]);
});

test('each pair needs three active days and six answers in both periods of the same mode', () => {
  for (const mode of ['listen', 'read'] as const) {
    for (const sparse of [previous, recent]) {
      const p = initial(), q = initial();
      p.suggestions = q.suggestions = true;
      for (const dates of [previous, recent]) {
        if (dates === sparse) {
          samples(p, dates.slice(0, 2), mode, 3, 0); // Six submissions, only two dates.
          answer(p, dates[2], 'cow', mode === 'listen' ? 'read' : 'listen');
          samples(q, dates.slice(0, 2), mode, 2, 0);
          answer(q, dates[2], 'cat', mode, false);
        } else {
          samples(p, dates, mode, 2, 0);
          samples(q, dates, mode);
        }
      }
      assert.deepEqual(trendSummary(p, day(28)), insufficient);
      assert.deepEqual(trendSummary(q, day(28)), insufficient); // Three dates, only five submissions.
    }
  }
});

test('local calendar boundaries and denominators are explicit, with opt-in, reversible advice only', () => {
  const p = initial();
  for (const d of [...previous, ...recent]) {
    samples(p, [d], 'listen', 2, d <= 14 ? 2 : 1);
    for (const id of ['fish', 'rabbit']) answer(p, d, id, 'read');
  }
  const full = { days: 3, attempts: 6, correct: 6 };
  const expected = { listen: [full, { ...full, correct: 3 }], read: [full, full], slow: false };
  assert.deepEqual(trendSummary(p, day(28)), expected);
  p.suggestions = true;
  const before = JSON.stringify(p);
  assert.deepEqual(trendSummary(p, day(28)), { ...expected, slow: true });
  assert.equal(JSON.stringify(p), before);
  assert.deepEqual(trendSummary(p, day(27)), insufficient, 'future entries cannot be used');
  assert.deepEqual(trendSummary(p, day(29)), insufficient, 'the oldest active date expired');
  let raw = '';
  const storage = { getItem: () => raw || null, setItem: (_: string, value: string) => { raw = value; } };
  assert.ok(saveProgress(storage, p));
  const restored = loadProgress(storage, ids).progress;
  assert.deepEqual(restored, p);
  restored.suggestions = false;
  assert.ok(saveProgress(storage, restored));
  assert.deepEqual(trendSummary(loadProgress(storage, ids).progress, day(28)), expected);
});

test('at 60 percent, a decline alone never recommends slowing down', () => {
  const p = initial();
  p.suggestions = true;
  samples(p, previous, 'read');
  samples(p, recent, 'read', 5, 3);
  assert.equal(trendSummary(p, day(28)).slow, false);
  answer(p, 28, 'cow', 'read', false);
  assert.equal(trendSummary(p, day(28)).slow, true);
});

test('history rolls at 28 calendar days, ignores clock rollback and expires after a break', () => {
  const p = initial();
  samples(p, Array.from({ length: 90 }, (_, i) => i + 1));
  assert.equal(p.history!.length, 28);
  assert.equal(p.history![0][0], localDay(day(63)));
  const stored = JSON.stringify(p.history);
  answer(p, 89, 'cat', 'read');
  answer(p, 89, 'cow', 'read'); // A word with no later answer of its own.
  assert.equal(JSON.stringify(p.history), stored);
  assert.ok(validProgress(p, ids));
  assert.deepEqual(trendSummary(p, day(118)), insufficient);
  answer(p, 118, 'cat', 'mixed');
  assert.deepEqual(p.history, []);
  answer(p, 119, 'cow', 'read');
  assert.deepEqual(p.history, [[localDay(day(119)), 0, 0, 1, 1]]);
  assert.ok(validProgress(p, ids));
});

test('malformed history or preferences cannot replace a stored progress record', () => {
  const p = initial();
  samples(p, previous, 'listen', 6, 3);
  assert.ok(validProgress(p, ids));
  const row = [1, 1, 0, 1, 1];
  for (const history of [null, false, {}, [null], [[1]], [[...row, 0]], [[-2, 1, 0, 0, 0]],
    [[100_000_001, 1, 0, 0, 0]], [[1, 1.5, 1, 0, 0]], [[1, 1, -1, 0, 0]], [[1, 1, 2, 0, 0]],
    [[1, 1, 0, 0, 1]], [[1, 1, 0, 1, -1]], [[1, 0, 0, 0, 0]], [[1, 6, 6, 1, 1]],
    [row, row], [row, [0, 1, 1, 0, 0]], [row, [29, 1, 1, 0, 0]], Array(29).fill(row)]) {
    const raw = JSON.stringify({ ...p, history });
    const storage = { getItem: () => raw, setItem: () => assert.fail('corrupt data must never be rewritten') };
    assert.equal(loadProgress(storage, ids).status, 'corrupt', JSON.stringify(history));
  }
  for (const suggestions of [null, 1, 'true', {}, []]) assert.equal(validProgress({ ...p, suggestions }, ids), false);
});

test('daily rows and cumulative scores must be possible for the words in this profile', () => {
  const p = initial();
  assert.equal(validProgress({ ...p, history: [[1, 1, 1, 0, 0]] }, ids), false, 'no repeat answers');
  samples(p, previous, 'listen', 6, 3); // 18 repeat answers, 15 lifetime hits and 9 misses.
  assert.ok(validProgress(p, ids));
  assert.equal(validProgress({ ...p, history: previous.map(d => [d, 6, 6, 0, 0]) }, ids), false);
  assert.equal(validProgress({ ...p, history: previous.map(d => [d, 6, 0, 0, 0]) }, ids), false);
  assert.equal(validProgress({ ...p, history: [...p.history!, [15, 0, 0, 1, 1]] }, ids), false);
});

test('a simulated year across all 120 words matches daily counters after every cold start', () => {
  let raw = '';
  const storage = { getItem: () => raw || null, setItem: (_: string, value: string) => { raw = value; } };
  const modes = ['listen', 'read', 'mixed'] as const;
  let p = loadProgress(storage, ids).progress;
  for (let d = 0; d < 365; d++) {
    const now = day(d);
    for (const [i, { id }] of WORDS.entries()) {
      const choice = beginChoice(p, id, modes[(i + d) % 3], now);
      if ((d * 5 + i) % 11 === 0) choice.helped = true;
      recordFirstChoice(p, id, (d * 7 + i) % 5 !== 0, now, undefined, choice);
      if (i % 4 === 0) answer(p, d, id, 'read');
    }
    if (d && d % 20 === 0) answer(p, d - 2, 'cat', 'listen');
    assert.ok(saveProgress(storage, p));
    const restored = loadProgress(storage, ids);
    assert.equal(restored.status, 'ok');
    assert.deepEqual(restored.progress, p);
    p = restored.progress;
    if (d) {
      const { listen, read } = firstChoiceSummary(p, now);
      assert.deepEqual(p.history!.at(-1), [localDay(now), listen.attempts, listen.correct, read.attempts, read.correct]);
      assert.equal(p.history!.length, Math.min(28, d));
    }
  }
});
