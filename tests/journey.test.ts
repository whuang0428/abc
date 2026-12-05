import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/battle.ts';
import { WORDS, LEVELS } from '../src/content.ts';
import { QuestionDeck } from '../src/questions.ts';
import {
  freshProgress, markSeen, recordFirstChoice, recordAssistedCompletion,
  completeLevel, saveProgress, loadProgress, STORAGE_KEY,
} from '../src/progress.ts';

// This is a domain integration journey, not a substitute for browser/audio tests.
test('six gardens preserve all learning, assisted answers and settings across reloads', () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  };
  const ids = new Set(WORDS.map(word => word.id));
  const byId = new Map(WORDS.map(word => [word.id, word]));
  let progress = freshProgress();
  const encountered = new Set<string>();
  const firstCorrectByWord = new Map<string, number>();
  const assistedByWord = new Map<string, number>();
  let totalAnswers = 0;
  let totalAssisted = 0;
  let totalActiveSeconds = 0;

  for (const level of LEVELS) {
    assert.deepEqual(progress.completed, LEVELS.filter(item => item.id < level.id).map(item => item.id));
    const taught = level.wordIds.map(id => byId.get(id)!);
    taught.forEach(word => markSeen(progress, word.id));
    progress.tutorialDone = true;
    progress.sfx = level.id % 2 === 0;
    const deck = new QuestionDeck(taught, WORDS, progress, () => 0.37);
    const battle = new Battle({ waves: level.waves });
    const accepted = new Set<string>();
    const levelWords = new Set<string>();
    let lastAccepted = '';

    const advance = (seconds: number) => {
      const before = battle.state.elapsed;
      battle.update(seconds);
      progress.seconds += battle.state.elapsed - before;
    };
    battle.start();

    while (battle.state.phase === 'playing' && battle.state.elapsed < 300) {
      if (!battle.canAsk) { advance(0.05); continue; }
      if (lastAccepted) {
        const beforeDuplicate = structuredClone(battle.state);
        assert.equal(battle.shoot(lastAccepted), false, 'A previous answer cannot fire again after its peas disappear');
        assert.deepEqual(battle.state, beforeDuplicate);
      }

      const question = deck.next();
      assert.equal(question.options.length, 3);
      assert.equal(new Set(question.options.map(word => word.id)).size, 3);
      assert.equal(question.options.filter(word => word.id === question.word.id).length, 1);
      assert.ok(question.options.every(word => progress.seen.includes(word.id) && word.theme === question.word.theme));
      encountered.add(question.word.id);
      levelWords.add(question.word.id);

      totalAnswers++;
      const needsHelp = totalAnswers % 4 === 0;
      recordFirstChoice(progress, question.word.id, !needsHelp, totalAnswers * 1000);
      if (needsHelp) {
        const stat = progress.stats[question.word.id];
        assert.equal(stat.needsReview, true);
        assert.equal(stat.firstCorrect, firstCorrectByWord.get(question.word.id) ?? 0);
        recordAssistedCompletion(progress, question.word.id);
        assistedByWord.set(question.word.id, (assistedByWord.get(question.word.id) ?? 0) + 1);
        totalAssisted++;
      } else {
        firstCorrectByWord.set(question.word.id, (firstCorrectByWord.get(question.word.id) ?? 0) + 1);
      }

      const targets = structuredClone(battle.state.zombies);
      assert.equal(battle.shoot(question.id), true);
      assert.equal(accepted.has(question.id), false);
      accepted.add(question.id);
      lastAccepted = question.id;
      assert.equal(battle.state.shots, accepted.size);
      assert.deepEqual(battle.state.projectiles.map(pea => pea.row).sort(), [0, 1, 2], 'Each of the three starting shooters fires once');
      assert.equal(battle.shoot(question.id), false, 'Double taps cannot create a second volley');

      if (accepted.size === 1) {
        advance(0.1);
        assert.equal(battle.state.projectiles.length, 3);
        battle.setPaused(true);
        const paused = structuredClone(battle.state);
        const savedTime = progress.seconds;
        advance(600);
        assert.deepEqual(battle.state, paused, 'A long pause freezes bullets, enemies, sun and all battle clocks');
        assert.equal(progress.seconds, savedTime);
        assert.equal(battle.shoot('while-paused'), false);
        battle.setPaused(false);
      }

      advance(2);
      for (const target of targets) {
        const remaining = battle.state.zombies.find(zombie => zombie.id === target.id);
        if (target.hp > 1) assert.equal(remaining?.hp, target.hp - 1, 'A volley does exactly one damage per lane');
        else assert.equal(remaining, undefined);
      }
      assert.equal(battle.state.projectiles.length, 0);
      assert.equal(saveProgress(storage, progress), true);
    }

    assert.equal(battle.state.phase, 'won', `Garden ${level.id} must be completable with the initial defense`);
    assert.equal(battle.state.wave, level.waves);
    assert.equal(battle.state.shots, level.waves * 3);
    assert.ok(level.wordIds.every(id => levelWords.has(id)), `Garden ${level.id} must exercise every newly taught word`);
    assert.equal(battle.shoot('after-victory'), false);
    completeLevel(progress, level.id);
    totalActiveSeconds += battle.state.elapsed;
    assert.ok(Math.abs(progress.seconds - totalActiveSeconds) < 1e-7);

    assert.equal(saveProgress(storage, progress), true);
    assert.ok(saved.has(STORAGE_KEY));
    const expected = structuredClone(progress);
    const restored = loadProgress(storage, ids);
    assert.equal(restored.status, 'ok');
    assert.deepEqual(restored.progress, expected, 'Reload must retain unlocks, vocabulary, answer history, time, tutorial and sound preference');
    assert.notEqual(restored.progress, progress);
    progress = restored.progress;
    assert.equal(progress.sfx, level.id % 2 === 0);
    assert.equal(progress.tutorialDone, true);
  }

  assert.deepEqual(progress.completed, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(new Set(progress.seen), ids);
  assert.deepEqual(encountered, ids, 'All 30 words must occur as questions during the complete journey');
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.attempts, 0), totalAnswers);
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.firstCorrect, 0), totalAnswers - totalAssisted);
  assert.equal(Object.values(progress.stats).reduce((sum, stat) => sum + stat.assisted, 0), totalAssisted);
  for (const id of ids) {
    assert.equal(progress.stats[id].firstCorrect, firstCorrectByWord.get(id) ?? 0);
    assert.equal(progress.stats[id].assisted, assistedByWord.get(id) ?? 0);
    assert.equal(progress.stats[id].attempts, (firstCorrectByWord.get(id) ?? 0) + (assistedByWord.get(id) ?? 0));
  }
});
