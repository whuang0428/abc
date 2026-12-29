import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_LIMIT, exportBackup, previewBackup, profileStorage } from '../src/family.ts';
import {
  beginChoice, completeLevel, freshProgress, LEGACY_STORAGE_KEY, levelsFor, loadProgress, markSeen,
  recordFirstChoice, recordLessonWord, saveProgress, STORAGE_KEY,
} from '../src/progress.ts';
import { LEGACY_LEVELS, LEVELS, LESSON_SIZE, WORDS } from '../src/content.ts';
import { selectLessonWords } from '../src/questions.ts';

const ids = new Set(WORDS.map(w => w.id));
function device() {
  const rows = new Map<string, string>();
  return {
    rows,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value); },
  };
}

function sample() {
  const p = freshProgress();
  const today = new Date(2026, 5, 5, 12).getTime();
  recordFirstChoice(p, 'dog', true, today);
  recordFirstChoice(p, 'cat', false, today, 'dog');
  const tomorrow = today + 86_400_000;
  const choice = beginChoice(p, 'cat', 'listen', tomorrow);
  recordFirstChoice(p, 'cat', true, tomorrow, undefined, choice);
  completeLevel(p, 1);
  p.leaves = [1];
  p.phrases = { attempts: 4, correct: 3 };
  p.suggestions = true;
  p.sfx = false;
  return p;
}

test('a second child never adopts the first child’s v1 or v2 records, or writes to their keys', () => {
  const base = device();
  const legacy = JSON.stringify({ ...freshProgress(), version: 1, completed: [1], seconds: 51 });
  base.setItem(LEGACY_STORAGE_KEY, legacy);
  const first = profileStorage(base, 1), second = profileStorage(base, 2);
  assert.equal(first.key, STORAGE_KEY);
  assert.notEqual(first.key, second.key);
  assert.deepEqual(loadProgress(second, ids).progress, freshProgress());
  assert.equal(base.rows.size, 1);
  const a = loadProgress(first, ids).progress;
  assert.equal(a.seconds, 51);
  const original = base.getItem(first.key);
  const b = loadProgress(second, ids).progress;
  assert.deepEqual(b, freshProgress());
  recordFirstChoice(b, 'dog', true);
  assert.ok(saveProgress(second, b));
  assert.equal(base.getItem(first.key), original);
  completeLevel(a, 2);
  assert.ok(saveProgress(first, a));
  assert.equal(base.getItem(LEGACY_STORAGE_KEY), legacy);
  assert.deepEqual(loadProgress(profileStorage(base, 1), ids).progress, a);
  assert.deepEqual(loadProgress(profileStorage(base, 2), ids).progress, b);
});

test('a preview never writes and confirmation restores the validated bytes to the chosen profile only', () => {
  const base = device();
  const original = sample();
  assert.equal(original.history?.length, 1);
  const backup = exportBackup(original, 1);
  base.setItem(STORAGE_KEY, JSON.stringify(original));
  const second = profileStorage(base, 2);
  loadProgress(second, ids);
  const preview = previewBackup(backup, ids, second);
  assert.ok(preview);
  assert.equal(preview.slot, 1);
  assert.deepEqual(preview.progress, original);
  assert.equal(base.rows.size, 1);
  preview.progress.seen.push('invalid');
  assert.ok(preview.commit());
  const restored = loadProgress(second, ids).progress;
  assert.deepEqual(restored, original);
  recordFirstChoice(restored, 'rabbit', true);
  assert.ok(saveProgress(second, restored));
  assert.equal(base.getItem(STORAGE_KEY), JSON.stringify(original));
  assert.deepEqual(loadProgress(second, ids).progress, restored);
  assert.equal(preview.commit(), false);
});

test('pending campaign words survive a backup and remain isolated from other profiles and stale tabs', () => {
  const base = device(), first = profileStorage(base, 1), second = profileStorage(base, 2);
  const current = loadProgress(first, ids).progress;
  const staleTab = profileStorage(base, 1);
  const stale = loadProgress(staleTab, ids).progress;
  recordFirstChoice(current, 'cat', false);
  recordLessonWord(current, 1, 'cat');
  assert.ok(saveProgress(first, current));
  assert.equal(saveProgress(staleTab, stale), false);
  assert.deepEqual(loadProgress(second, ids).progress, freshProgress());
  const backup = exportBackup(current, 1);
  const preview = previewBackup(backup, ids, second);
  assert.ok(preview?.commit());
  const restored = loadProgress(second, ids).progress;
  assert.deepEqual(restored.pendingLesson, { level: 1, words: ['cat'] });
  recordFirstChoice(restored, 'dog', true);
  recordLessonWord(restored, 1, 'dog');
  assert.ok(saveProgress(second, restored));
  assert.deepEqual(loadProgress(first, ids).progress.pendingLesson?.words, ['cat']);
  assert.deepEqual(loadProgress(second, ids).progress.pendingLesson?.words, ['cat', 'dog']);
});

test('restored five-word and ten-word v2 sessions both finish on their original final word', () => {
  const targets = WORDS.slice(0, LESSON_SIZE).map(w => w.id);
  for (const size of [5, LESSON_SIZE]) {
    const p = freshProgress();
    p.seen = [...targets];
    const words = targets.slice(0, size - 1);
    for (const id of words) recordFirstChoice(p, id, true);
    p.pendingLesson = size === 5 ? { level: 1, words } : { level: 1, words, targets };
    const target = profileStorage(device(), 2);
    loadProgress(target, ids);
    const backup = exportBackup(p, 1);
    const preview = previewBackup(backup, ids, target);
    assert.ok(preview?.commit());
    const restored = loadProgress(target, ids).progress;
    assert.deepEqual(restored.pendingLesson, p.pendingLesson);
    assert.equal(exportBackup(restored, 1), backup);
    const last = targets[size - 1];
    recordFirstChoice(restored, last, false);
    recordLessonWord(restored, 1, last, targets);
    assert.ok(saveProgress(target, restored));
    const reloaded = loadProgress(target, ids).progress;
    assert.deepEqual(reloaded.completed, [1]);
    assert.equal(reloaded.pendingLesson, undefined);
    assert.ok(reloaded.stats[last].needsReview);
  }
});

test('only the original course accepts a pending or completed lesson 25 in a backup', () => {
  const p = freshProgress();
  delete p.mixedLessons;
  p.completed = LEGACY_LEVELS.map(l => l.id);
  p.seen = [...ids];
  const target = profileStorage(device(), 1);
  loadProgress(target, ids);
  const restore = () => {
    const text = exportBackup(p, 2);
    assert.ok(previewBackup(text, ids, target)?.commit());
    const restored = loadProgress(target, ids);
    assert.equal(restored.status, 'ok');
    assert.deepEqual(restored.progress, p);
    assert.equal(previewBackup(exportBackup({ ...p, mixedLessons: true }, 2), ids, target), null);
  };
  const targets = selectLessonWords(levelsFor(p)[24], WORDS, p).map(w => w.id);
  for (const [index, id] of targets.entries()) {
    recordFirstChoice(p, id, false);
    recordLessonWord(p, 25, id, targets);
    if (index === 0) {
      assert.equal(p.pendingLesson?.level, 25);
      restore();
      const missing = { level: 25, words: [id] };
      assert.equal(previewBackup(exportBackup({ ...p, pendingLesson: missing }, 1), ids, target), null);
    }
  }
  assert.equal(p.completed.length, 25);
  assert.equal(p.pendingLesson, undefined);
  restore();
  assert.deepEqual(p.lastFinale, targets);
  assert.deepEqual(p.finale, { rounds: 1, words: targets });
  for (const finale of [
    { rounds: 1, words: [...targets, targets[0]] }, { rounds: 1, words: targets.slice(1) },
    { rounds: 1, words: [...targets.slice(1), 'bogus'] }, { rounds: 1.5, words: targets },
    { rounds: 0, words: targets }, { rounds: 15, words: targets },
  ]) assert.equal(previewBackup(exportBackup({ ...p, finale }, 1), ids, target), null);
  for (const lastFinale of [targets.slice(1), [...targets.slice(1), targets[1]], LEVELS[0].wordIds]) {
    assert.equal(previewBackup(exportBackup({ ...p, lastFinale }, 1), ids, target), null);
  }
  const repeated = { level: 25, words: [targets[0]], targets };
  assert.equal(previewBackup(exportBackup({ ...p, pendingLesson: repeated }, 1), ids, target), null);
  const replay = selectLessonWords(levelsFor(p)[24], WORDS, p).map(w => w.id);
  assert.ok(replay.every(id => !targets.includes(id)));
  recordFirstChoice(p, replay[0], true);
  recordLessonWord(p, 25, replay[0], replay);
  restore();
  completeLevel(p, 26);
  assert.equal(p.completed.length, 25);
  assert.equal(previewBackup(exportBackup({ ...p, completed: [...p.completed, 26] }, 1), ids, target), null);
});

test('invalid, oversized, edited, wrong-version and incompatible backups cannot replace existing progress', () => {
  const base = device();
  const target = profileStorage(base, 1);
  const raw = JSON.stringify(sample());
  base.setItem(STORAGE_KEY, raw);
  loadProgress(target, ids);
  const backup = exportBackup(freshProgress(), 2);
  for (const input of [
    'null', '{}', raw, backup.slice(0, -1), ' '.repeat(BACKUP_LIMIT) + backup,
    backup.replace('"slot":2', '"slot":1'), backup.replace(':backup:1', ':backup:2'),
    backup.replace('"seconds":0', '"seconds":1'), backup.replace('"checksum":', '"unknown":'),
    exportBackup({ ...sample(), seen: ['bad-word'] }, 2), exportBackup({ ...sample(), completed: [3] }, 1),
    exportBackup({ ...sample(), pendingLesson: { level: 1, words: ['cat'] } }, 1),
    exportBackup({ ...sample(), pendingLesson: { level: 2, words: ['cat'], targets: Array(LESSON_SIZE).fill('cat') } }, 1),
    exportBackup({ ...sample(), phrases: { correct: 2, attempts: 1 } }, 1),
    exportBackup({ ...sample(), history: [[1, 0, 1, 0, 0]] }, 1),
  ]) {
    assert.equal(previewBackup(input, ids, target), null);
    assert.equal(base.getItem(STORAGE_KEY), raw);
  }
});

test('changes before or during preview, in this tab or elsewhere, block stale restores', () => {
  const backup = exportBackup(sample(), 1);
  for (const when of ['before', 'during', 'local']) {
    const base = device();
    const target = profileStorage(base, 2);
    const p = loadProgress(target, ids).progress;
    p.seconds++;
    const raw = JSON.stringify(p);
    if (when === 'before') base.setItem(target.key, raw);
    const preview = previewBackup(backup, ids, target);
    assert.ok(preview);
    if (when === 'during') base.setItem(target.key, raw);
    if (when === 'local') assert.ok(saveProgress(target, p));
    assert.equal(preview.commit(), false);
    assert.equal(base.getItem(target.key), raw);
  }
});

test('a denied read or failed write leaves active progress and the saved file unchanged', () => {
  for (const failing of ['getItem', 'setItem']) {
    const base = device();
    const original = freshProgress();
    const raw = JSON.stringify(original);
    base.setItem(STORAGE_KEY, raw);
    const target = profileStorage(base, 1);
    assert.equal(previewBackup(exportBackup(sample(), 2), ids, target), null);
    const loaded = loadProgress(target, ids).progress;
    const preview = previewBackup(exportBackup(sample(), 2), ids, target);
    assert.ok(preview);
    if (failing === 'getItem') base.getItem = () => { throw Error('denied'); };
    else base.setItem = () => { throw Error('quota'); };
    assert.equal(preview.commit(), false);
    assert.deepEqual(loaded, original);
    assert.equal(base.rows.get(STORAGE_KEY), raw);
    assert.equal(target.snapshot, raw);
  }
});


test('a ten-animal first lesson in an old backup goes straight to fruit and pins that order on reload', () => {
  const p = freshProgress();
  delete p.mixedLessons;
  for (const id of LEVELS[0].wordIds) recordFirstChoice(p, id, id !== 'panda');
  completeLevel(p, 1);
  const backup = exportBackup(p, 1);
  const port = profileStorage(device(), 2);
  loadProgress(port, ids);
  const preview = previewBackup(backup, ids, port)!;
  assert.equal(exportBackup(preview.progress, 1), backup);
  assert.ok(preview.commit());
  const restored = loadProgress(port, ids).progress;
  assert.equal(levelsFor(restored), LEVELS);
  const targets = selectLessonWords(levelsFor(restored)[1], WORDS, restored).map(w => w.id);
  assert.deepEqual(targets.slice(0, 5), ['apple', 'banana', 'pear', 'grape', 'peach']);
  assert.ok(targets.slice(5).includes('panda'));
  targets.forEach(id => markSeen(restored, id));
  for (const id of targets) {
    recordFirstChoice(restored, id, true);
    recordLessonWord(restored, 2, id, targets);
    assert.ok(saveProgress(port, restored));
    const loaded = loadProgress(port, ids);
    assert.equal(loaded.status, 'ok');
    assert.deepEqual(loaded.progress, restored);
    assert.equal(levelsFor(loaded.progress), LEVELS);
  }
  assert.deepEqual(restored.completed, [1, 2]);
  assert.equal(levelsFor(restored)[2].wordIds[0], 'mango');
});

test('an old second lesson backup credits its animal answers without changing the original or skipping fruit', () => {
  for (const size of [5, 10]) {
    const p = freshProgress();
    delete p.mixedLessons;
    for (const id of LEVELS[0].wordIds.slice(0, size)) recordFirstChoice(p, id, true);
    completeLevel(p, 1);
    const targets = LEGACY_LEVELS[1].wordIds.concat(size === 10 ? LEGACY_LEVELS[0].wordIds : []);
    targets.forEach(id => markSeen(p, id));
    recordFirstChoice(p, 'cow', false);
    p.pendingLesson = { level: 2, words: ['cow'], ...(size === 10 ? { targets } : {}) };
    const port = profileStorage(device(), 1);
    loadProgress(port, ids);
    assert.ok(previewBackup(exportBackup(p, 1), ids, port)!.commit());
    const restored = loadProgress(port, ids).progress;
    assert.deepEqual(restored, p);
    assert.equal(levelsFor(restored), LEVELS);
    const mixed = selectLessonWords(levelsFor(restored)[1], WORDS, restored).map(w => w.id);
    assert.deepEqual(mixed.slice(0, 5), LEVELS[1].wordIds);
    assert.ok(mixed.slice(5).includes('cow'));
    if (size === 5) assert.deepEqual(new Set(mixed.slice(5)), new Set(targets));
    assert.deepEqual(restored, p, 'Selecting fruit does not reveal it or mutate any history');
    mixed.forEach(id => markSeen(restored, id));
    for (const id of mixed.filter(id => id !== 'cow')) {
      recordFirstChoice(restored, id, true);
      recordLessonWord(restored, 2, id, mixed);
      assert.ok(saveProgress(port, restored));
      assert.deepEqual(loadProgress(port, ids).progress, restored);
    }
    assert.deepEqual(restored.completed, [1, 2]);
    assert.deepEqual(restored.stats.cow, p.stats.cow);
    assert.equal(levelsFor(restored)[2].wordIds[0], 'mango');
  }
});
