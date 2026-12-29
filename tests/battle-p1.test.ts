import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/battle.ts';
import { LEVELS, WORDS, adventure } from '../src/content.ts';
import { freshProgress, markSeen, recordFirstChoice } from '../src/progress.ts';
import { QuestionDeck, selectLessonWords } from '../src/questions.ts';
import { simulatePlay } from '../scripts/simulate.ts';

test('optional runs preserve the campaign and limit changes to eligible lessons', () => {
  const campaign = structuredClone(LEVELS);
  for (const level of LEVELS) {
    assert.deepEqual(adventure(level, 'full'), level);
    assert.deepEqual(adventure(level, 'short'), level.id < 6 ? level : { ...level, totalZombies: 8 });
    assert.deepEqual(adventure(level, 'special'), level.id === 6 ? { ...level, firstRow: 2 } : level);
  }
  assert.deepEqual(LEVELS, campaign);
});

test('all 19 short runs keep the ten lesson targets and initial arrival sequence', () => {
  const progress = freshProgress();
  for (const level of LEVELS) {
    const words = selectLessonWords(level, WORDS, progress);
    words.forEach(word => markSeen(progress, word.id));
    if (level.id < 6) continue;
    const config = adventure(level, 'short');
    const deck = new QuestionDeck(words, WORDS, progress, () => .35);
    const full = new Battle({ ...level, seed: level.id });
    const short = new Battle({ ...config, seed: level.id });
    assert.deepEqual(short.state.spawnSchedule, full.state.spawnSchedule.slice(0, 8));
    const opening: string[] = [];
    const game = simulatePlay({
      ...config, seed: level.id, formation: 'flag', wallUnlocked: true, accuracy: .85, responseSeconds: 6,
      onAnswer(correct, id) {
        const question = deck.next();
        assert.equal(question.id, id);
        if (opening.length < 10) opening.push(question.word.id);
        recordFirstChoice(progress, question.word.id, correct);
      },
    });
    assert.equal(game.outcome, 'won');
    assert.equal(new Set(opening).size, 10);
    assert.deepEqual(new Set(opening), new Set(words.map(word => word.id)));
  }
});

test('the special challenge warns on road three and keeps the original bag and timing rules', () => {
  const config = adventure(LEVELS[5], 'special');
  for (let seed = 0; seed < 100; seed++) {
    const schedule = new Battle({ ...config, seed }).state.spawnSchedule;
    assert.equal(schedule[0].row, 2);
    for (const [i, arrival] of schedule.entries()) {
      assert.equal(arrival.at, 30 + config.spawnInterval * i);
      if (i) assert.notEqual(arrival.row, schedule[i - 1].row);
    }
    for (let i = 0; i < schedule.length; i += config.rows) {
      const bag = schedule.slice(i, i + config.rows);
      assert.equal(new Set(bag.map(a => a.row)).size, bag.length);
    }
  }
  const battle = new Battle({ ...config, seed: 20 });
  battle.start();
  battle.update(24);
  assert.equal(battle.state.nextWarning?.row, 2);
  battle.setPaused(true);
  battle.update(10);
  assert.equal(battle.state.spawned, 0);
  battle.setPaused(false);
  battle.update(6);
  assert.equal(battle.state.zombies[0].row, 2);
  for (const firstRow of [-1, NaN, 2.5, config.rows]) {
    assert.throws(() => new Battle({ ...config, firstRow }), RangeError);
  }
});

test('the challenge only restricts the first shooter and never charges for a rejected road', () => {
  const battle = new Battle({ ...adventure(LEVELS[5], 'special'), seed: 8 });
  const state = battle.state;
  battle.start();
  state.sun = 250;
  assert.ok(battle.plant('sunflower', 4, 0));
  assert.equal(state.openingRow, 2);
  const before = structuredClone(state);
  assert.equal(battle.plant('shooter', 1, 1), false);
  assert.deepEqual(state, before);
  assert.ok(battle.plant('shooter', 2, 1));
  assert.equal(state.openingRow, undefined);
  assert.ok(battle.removePlant(2, 1));
  battle.update(7.5);
  assert.ok(battle.plant('shooter', 1, 1));
  assert.equal(state.sun, 0);
});

test('both flag strategies respect the opening challenge lane before any warning', () => {
  for (const formation of ['auto', 'flag'] as const) {
    const first: number[] = [];
    const flags = new Set<number | null>();
    const game = simulatePlay({
      ...adventure(LEVELS[5], 'special'), formation, wallUnlocked: true, seed: 8, accuracy: .85, responseSeconds: 6,
      onStep({ state }) {
        flags.add(state.flagRow);
        const shooter = state.plants.find(p => p.kind === 'shooter');
        if (!first.length && shooter) first.push(shooter.row, state.nextWarning?.row ?? -1, state.spawned);
      },
    });
    assert.deepEqual(first, [2, -1, 0]);
    assert.equal(flags.size, formation === 'auto' ? 1 : 5);
    assert.equal(game.outcome, 'won');
  }
});
