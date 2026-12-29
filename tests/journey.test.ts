import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, LEVELS } from '../src/content.ts';
import { QuestionDeck, selectLessonWords } from '../src/questions.ts';
import { freshProgress, levelsFor, lessonTargets, markSeen, recordFirstChoice, recordLessonWord, saveProgress, loadProgress, STORAGE_KEY } from '../src/progress.ts';
import { simulatePlay, PRESSURE_LEVELS } from '../scripts/simulate.ts';

// Domain integration only. Audio playback and tablet layout require UI checks.
test('24 gardens in slow mode teach all 120 words and preserve learning, stars, settings and unlocks on reload', () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  };
  const ids = new Set(WORDS.map(word => word.id));
  let progress = freshProgress();
  const encountered = new Set<string>();
  let totalAnswers = 0;
  let totalCorrect = 0;
  let totalActiveSeconds = 0;

  assert.equal(LEVELS.length, 24);
  assert.equal(ids.size, 120);
  for (const level of LEVELS) {
    assert.deepEqual(progress.completed, LEVELS.filter(item => item.id < level.id).map(item => item.id));
    const taught = selectLessonWords(level, WORDS, progress);
    const targets = taught.map(word => word.id);
    const newWords = targets.filter(id => !encountered.has(id));
    assert.equal(targets.length, 10);
    assert.equal(new Set(targets).size, 10);
    assert.equal(newWords.length, level.id === 1 ? 10 : level.id === 24 ? 0 : 5, `New words in garden ${level.id}`);
    assert.deepEqual(new Set(newWords), new Set(level.wordIds));
    if (level.id === 1) assert.ok(taught.every(w => w.theme === 'animals'));
    if (level.id === 2) {
      assert.deepEqual(targets.slice(0, 5), ['apple', 'banana', 'pear', 'grape', 'peach']);
      assert.ok(taught.slice(5).every(w => w.theme === 'animals' && encountered.has(w.id)));
    }
    if (level.id === 24) assert.equal(new Set(taught.map(w => w.theme)).size, 10, 'Final review spans ten themes');
    taught.forEach(word => markSeen(progress, word.id));
    progress.tutorialDone = true;
    progress.sfx = level.id % 2 === 0;
    const deck = new QuestionDeck(taught, WORDS, progress, () => 0.37);
    assert.equal(deck.targetWords.length, 10);
    const levelWords = new Set<string>();
    let levelCorrect = 0;
    let previousAmmoSpent = 0;
    let previousAppearedAt = -Infinity;
    const result = simulatePlay({
      lesson: true, rows: level.rows as 3 | 5, totalZombies: level.totalZombies, spawnInterval: level.spawnInterval,
      seed: level.id, accuracy: 1, responseSeconds: 6, wallUnlocked: level.id >= 3, slow: true,
      answer: number => number !== 10,
      onAnswer: (correct, id, battle) => {
        const question = deck.nextMissing();
        assert.equal(question.id, id);
        assert.equal(question.answered, false);
        assert.equal(question.options.length, 3);
        assert.equal(new Set(question.options.map(word => word.id)).size, 3);
        assert.equal(question.options.filter(word => word.id === question.word.id).length, 1);
        assert.ok(question.options.every(word => progress.seen.includes(word.id) && word.theme === question.word.theme));
        assert.equal(progress.recentAnswered.includes(question.word.id), false, 'A repeated word has two different answered words between appearances');
        assert.ok(battle.state.elapsed - previousAppearedAt >= 8 - 1e-7);
        previousAppearedAt = battle.state.elapsed;
        encountered.add(question.word.id);
        levelWords.add(question.word.id);
        totalAnswers++;
        recordFirstChoice(progress, question.word.id, correct, totalAnswers * 1000);
        recordLessonWord(progress, level.id, question.word.id, targets);
        if (correct) {
          levelCorrect++;
          totalCorrect++;
          const beforeDuplicate = structuredClone(battle.state);
          assert.equal(battle.grantAmmo(id), false, 'Double tapping a correct answer cannot grant a second reward');
          assert.deepEqual(battle.state, beforeDuplicate);
        } else {
          assert.equal(progress.stats[question.word.id].needsReview, true);
        }
        assert.equal(battle.state.shots, levelCorrect, 'Incorrect answers grant no ammo');
        assert.equal(battle.state.ammo + battle.state.ammoSpent, levelCorrect);
        assert.ok(battle.state.ammoSpent >= previousAmmoSpent);
        previousAmmoSpent = battle.state.ammoSpent;
        assert.equal(saveProgress(storage, progress), true);
      },
      onStep: (_battle, seconds) => { progress.seconds += seconds; },
    });
    assert.equal(result.outcome, 'won', `Garden ${level.id} is completable with active gardening and spaced answers`);
    assert.deepEqual(levelWords, new Set(targets), `Garden ${level.id} covers each selected word`);
    if (level.id === 23) assert.deepEqual(encountered, ids, 'All 120 words have been answered before the final review');
    assert.equal(result.answers, 10);
    assert.equal(result.correct, 9, 'A wrong answer on the last word still completes the lesson');
    assert.equal(progress.pendingLesson, undefined);
    assert.ok(progress.completed.includes(level.id));
    totalActiveSeconds += result.activeSeconds;
    assert.ok(Math.abs(progress.seconds - totalActiveSeconds) < 1e-7);
    assert.equal(saveProgress(storage, progress), true);
    assert.ok(saved.has(STORAGE_KEY));
    const expected = structuredClone(progress);
    const restored = loadProgress(storage, ids);
    assert.equal(restored.status, 'ok');
    assert.deepEqual(restored.progress, expected, 'Reload preserves unlocks, answer history, stars, time, tutorial and sound');
    assert.notEqual(restored.progress, progress);
    progress = restored.progress;
  }
  assert.deepEqual(progress.completed, Array.from({ length: 24 }, (_, index) => index + 1));
  assert.deepEqual(new Set(progress.seen), ids);
  assert.deepEqual(encountered, ids);
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.attempts, 0), totalAnswers);
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.firstCorrect, 0), totalCorrect);
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.assisted, 0), 0);
  assert.equal(totalAnswers, 240);
  assert.ok(Object.values(progress.stats).some(stat => stat.needsReview));
  assert.ok(Object.values(progress.stats).some(stat => stat.starEarned));
});

test('players who finished both original animal lessons cover 120 words by garden 24 and resume review in garden 25', () => {
  const ids = new Set(WORDS.map(w => w.id));
  let progress = freshProgress();
  delete progress.mixedLessons;
  progress.completed = [1, 2];
  for (const word of WORDS.filter(w => w.theme === 'animals')) recordFirstChoice(progress, word.id, true);
  let raw: string | null = null;
  const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
  function reload() {
    assert.ok(saveProgress(storage, progress));
    const loaded = loadProgress(storage, ids);
    assert.equal(loaded.status, 'ok');
    progress = loaded.progress;
    assert.equal(levelsFor(progress).length, 25);
  }

  reload();
  for (let n = 3; n <= 25; n++) {
    const level = levelsFor(progress)[n - 1];
    assert.equal(level.id, n);
    const words = selectLessonWords(level, WORDS, progress);
    const targets = words.map(w => w.id);
    assert.equal(new Set(targets).size, 10);
    assert.equal(targets.filter(id => !progress.seen.includes(id)).length, n === 25 ? 0 : 5);
    if (n === 25) assert.equal(new Set(words.map(w => w.theme)).size, 10);
    targets.forEach(id => markSeen(progress, id));
    let deck = new QuestionDeck(words, WORDS, progress, () => .37);
    for (let i = 0; i < 10; i++) {
      const { id } = deck.nextMissing().word;
      recordFirstChoice(progress, id, true);
      recordLessonWord(progress, n, id, targets);
      if (n === 25 && i === 3) {
        reload();
        const pending = progress.pendingLesson;
        assert.ok(pending);
        assert.equal(pending.level, 25);
        assert.equal(pending.words.length, 4);
        assert.deepEqual(lessonTargets(pending), targets);
        const remaining = WORDS.filter(w => lessonTargets(pending).includes(w.id) && !pending.words.includes(w.id));
        assert.equal(remaining.length, 6);
        deck = new QuestionDeck(remaining, WORDS, progress, () => .37);
      }
    }
    if (n === 24) assert.deepEqual(new Set(Object.keys(progress.stats)), ids);
    reload();
    assert.equal(progress.completed.at(-1), n);
    assert.equal(progress.pendingLesson, undefined);
  }
});

for (const finale of [24, 25]) for (const policy of ['persistent mistakes', 'all wrong', 'all correct']) {
  test(`garden ${finale} covers 120 words in each of three 15-round cycles after reloads (${policy})`, () => {
    const ids = new Set(WORDS.map(w => w.id));
    assert.equal(ids.size, 120);
    const themes = [...new Set(WORDS.map(w => w.theme))].slice(0, 6);
    const mistakes = new Set(themes.flatMap(theme => WORDS.filter(w => w.theme === theme).slice(0, 2).map(w => w.id)));
    assert.equal(mistakes.size, 12);
    const correct = (id: string) => policy === 'all correct' || (policy === 'persistent mistakes' && !mistakes.has(id));
    let progress = freshProgress();
    if (finale === 25) delete progress.mixedLessons;
    const course = Array.from({ length: finale }, (_, i) => i + 1);
    progress.completed = course.slice(0, -1);
    let now = Date.UTC(2026, 0, 1, 12);
    for (const id of ids) recordFirstChoice(progress, id, correct(id), now++);
    let raw: string | null = null;
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    let previous = new Set<string>();

    for (let cycle = 1; cycle <= 3; cycle++) {
      // Count actual answers independently of the schedule and saved progress.
      const answered = new Set<string>();
      let repeatedMistakes = 0;
      for (let round = 1; round <= 15; round++) {
        const level = levelsFor(progress).at(-1)!;
        assert.equal(level.id, finale);
        const words = selectLessonWords(level, WORDS, progress, now);
        const targets = words.map(w => w.id);
        assert.equal(targets.length, 10);
        const deck = new QuestionDeck(words, WORDS, progress, () => .37, now);
        const current = new Set<string>();
        const topics = new Set<string>();
        for (let i = 0; i < 10; i++) {
          const { id, theme } = deck.nextMissing().word;
          assert.ok(!previous.has(id), `Repeated ${id} in cycle ${cycle}, round ${round}`);
          recordFirstChoice(progress, id, correct(id), now++);
          recordLessonWord(progress, finale, id, targets);
          if (answered.has(id) && !correct(id)) repeatedMistakes++;
          answered.add(id);
          current.add(id);
          topics.add(theme);
        }
        assert.equal(topics.size, 10);
        assert.deepEqual(current, new Set(targets));
        previous = current;
        assert.ok(saveProgress(storage, progress));
        const loaded = loadProgress(storage, ids);
        assert.equal(loaded.status, 'ok');
        progress = loaded.progress;
        assert.deepEqual(progress.completed, course);
        assert.equal(progress.pendingLesson, undefined);
        assert.equal(progress.finale?.rounds, (cycle - 1) * 15 + round);
        assert.deepEqual(new Set(progress.finale?.words), answered);
        now += 86_400_000;
      }
      assert.deepEqual(answered, ids, `Cycle ${cycle} should cover the full vocabulary`);
      if (policy === 'persistent mistakes') assert.ok(repeatedMistakes > 0, 'Errors receive extra review');
    }
  });
}

test('seeded lessons end after ten submissions and never advance while waiting for an answer', () => {
  for (const [index, configuration] of PRESSURE_LEVELS.entries()) {
    const { rows, totalZombies, spawnInterval } = LEVELS[index];
    assert.deepEqual(configuration, { rows, totalZombies, spawnInterval });
    const options = { ...configuration, lesson: true, seed: 123, accuracy: 0.85, responseSeconds: 6, wallUnlocked: index >= 2 };
    const first = simulatePlay(options);
    assert.deepEqual(simulatePlay(options), first);
    assert.equal(first.outcome, 'won');
    assert.equal(first.answers, 10);
    assert.ok(first.activeSeconds >= 153 && first.activeSeconds < 16 + (configuration.totalZombies - 1) * configuration.spawnInterval);
    const wrong = simulatePlay({ ...options, accuracy: 0 });
    assert.equal(wrong.answers, 10);
    assert.equal(wrong.correct, 0);
    assert.equal(wrong.outcome, 'won');
    assert.ok(first.ammoSpent <= first.correct);
    assert.ok(first.modeledWallSeconds >= first.activeSeconds + first.answers * options.responseSeconds - 1e-7);
    const passive = simulatePlay({ ...options, responseSeconds: Infinity });
    assert.deepEqual(simulatePlay({ ...options, responseSeconds: Infinity }), passive);
    assert.equal(passive.outcome, 'waiting');
    assert.equal(passive.answers, 0);
    assert.equal(passive.ammoSpent, 0);
    assert.equal(passive.failureRow, null);
    assert.ok(Math.abs(passive.activeSeconds - 9) < 1e-6);
  }
});

test('automatic placement runs with or without a child following the lane warnings', () => {
  const options = { ...PRESSURE_LEVELS[5], lesson: true, seed: 1, accuracy: 1, responseSeconds: 6, wallUnlocked: true };
  function observe(formation: 'auto' | 'flag') {
    const flags = new Set<number | null>();
    const planted = new Set<number>();
    const result = simulatePlay({
      ...options, formation,
      onStep: ({ state, focus }) => {
        flags.add(state.flagRow);
        for (const plant of state.plants) if (plant.kind === 'shooter') planted.add(plant.row);
        if (formation === 'flag' && !focus && state.nextWarning && state.nextWarning.secondsUntil < 5.9) {
          assert.equal(state.flagRow, state.nextWarning.row);
        }
      },
    });
    assert.equal(result.outcome, 'won');
    assert.equal(planted.size, 5);
    return flags;
  }
  assert.deepEqual(observe('auto'), new Set([null]));
  assert.deepEqual(observe('flag'), new Set([null, 0, 1, 2, 3, 4]));
});

test('simulation cannot answer before playback or use listening and explanations to skip the eight-second gap', () => {
  const submissions: number[] = [];
  const result = simulatePlay({
    ...PRESSURE_LEVELS[0], seed: 1, accuracy: 0, responseSeconds: 0, promptSeconds: 2.5, wallUnlocked: false,
    onAnswer: (_correct, _id, battle) => { submissions.push(battle.state.elapsed); },
  });
  assert.ok(submissions.length >= 5);
  for (let i = 1; i < submissions.length; i++) assert.ok(submissions[i] - submissions[i - 1] >= 8 - 1e-7);
  assert.ok(result.modeledWallSeconds >= result.activeSeconds + result.answers * 5.5 - 1e-7);
});
