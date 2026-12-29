import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { Battle } from '../src/battle.ts';
import type { BattleOptions } from '../src/battle.ts';
import { LESSON_SIZE, PRESSURE_LEVELS } from '../src/content.ts';

export { PRESSURE_LEVELS };

type Formation = 'auto' | 'flag';

export interface PlayOptions extends BattleOptions {
  accuracy: number;
  /** From question appearance, including listening. Infinity models no submissions. */
  responseSeconds: number;
  promptSeconds?: number;
  wallUnlocked: boolean;
  formation?: Formation;
  step?: number;
  horizonSeconds?: number;
  answer?: (questionNumber: number) => boolean;
  onAnswer?: (correct: boolean, id: string, battle: Battle) => void;
  onStep?: (battle: Battle, elapsed: number) => void;
}
export interface PlayResult {
  outcome: string;
  activeSeconds: number;
  modeledWallSeconds: number;
  failureRow: number | null;
  answers: number;
  correct: number;
  ammoSpent: number;
  rescuesUsed: number;
  frames: number;
}

export function simulatePlay(options: PlayOptions): PlayResult {
  const battle = new Battle({ ...options, auto: true });
  let rng = (options.seed ?? 1) ^ 0xA5A5A5A5;
  const random = () => ((rng = Math.imul(rng, 1664525) + 1013904223 >>> 0) / 4294967296);
  let pending: { id: string; heardAt: number; answerAt: number } | null = null;
  let answers = 0;
  let correctAnswers = 0;
  let explanationSeconds = 0;
  let waiting = false;
  let frames = 0;
  const step = options.step ?? 0.1;
  const prompt = options.promptSeconds ?? 1;
  const horizon = options.horizonSeconds ?? 700;
  if (!Number.isFinite(horizon) || horizon <= 0 || !Number.isFinite(step) || step <= 1e-7 || !Number.isFinite(prompt) || prompt < 0 || !(options.responseSeconds >= 0)) {
    throw new RangeError('Invalid simulation timing');
  }
  battle.start();
  while (battle.state.phase === 'playing' && battle.state.elapsed < horizon) {
    const now = frames * step;
    if (!pending && options.formation === 'flag' && battle.state.nextWarning) {
      battle.selectRow(battle.state.nextWarning.row);
    }
    if (!pending && battle.questionDue) {
      battle.beginQuestion();
      pending = { id: `question-${answers + 1}`,
        heardAt: now + prompt, answerAt: now + Math.max(prompt, options.responseSeconds) };
    }
    if (pending && battle.focus === 'listening' && now + 1e-8 >= pending.heardAt) {
      battle.finishPrompt();
      if (pending.answerAt === Infinity) {
        // A child who has not answered can wait indefinitely. Verify the world
        // stays frozen instead of spinning until an unreachable active-time cutoff.
        const frozen = battle.state.elapsed;
        battle.update(horizon);
        assert.equal(battle.state.elapsed, frozen);
        waiting = true;
        break;
      }
    }
    if (pending && now + 1e-8 >= pending.answerAt) {
      battle.endQuestion();
      const correct = options.answer?.(answers + 1) ?? random() < options.accuracy;
      answers++;
      if (correct) {
        if (!battle.grantAmmo(pending.id)) throw new Error('A presented question must fit its full reward.');
        correctAnswers++;
      } else {
        battle.setPaused(true);
        battle.update(Math.max(3, prompt));
        explanationSeconds += Math.max(3, prompt);
        battle.setPaused(false);
      }
      options.onAnswer?.(correct, pending.id, battle);
      if (options.lesson && answers === LESSON_SIZE) battle.finishLesson();
      pending = null;
    }
    const before = battle.state.elapsed;
    battle.update(step);
    options.onStep?.(battle, battle.state.elapsed - before);
    frames++;
  }
  return {
    outcome: waiting ? 'waiting' : battle.state.phase,
    activeSeconds: battle.state.elapsed,
    modeledWallSeconds: frames * step + explanationSeconds,
    failureRow: battle.state.phase === 'lost' ? battle.state.zombies.find(enemy => enemy.x <= -0.5 + 1e-8)?.row ?? null : null,
    answers, correct: correctAnswers, ammoSpent: battle.state.ammoSpent,
    rescuesUsed: battle.state.rescues.filter(available => !available).length,
    frames,
  };
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

// The same seeds and answer sequences should give identical combat outcomes
// for different thinking times. All-wrong and silent are distinct cases.
export const battlePolicies = [
  { name: 'attentive', accuracy: .85, responseSeconds: 6 },
  { name: 'deliberate', accuracy: .85, responseSeconds: 15 },
  { name: 'guess', accuracy: 1 / 3, responseSeconds: 1 },
  { name: 'all-wrong', accuracy: 0, responseSeconds: 6 },
  { name: 'silent', accuracy: 0, responseSeconds: Infinity },
] as const;

export function checkBattleSeries(config: BattleOptions, policy: typeof battlePolicies[number],
  formation: Formation, wallUnlocked: boolean, detailed: boolean) {
  const rescues: number[][] = [];
  const silent = policy.name === 'silent';
  let openedOnTarget = 0;
  const games = Array.from({ length: 100 }, (_, seed) => {
    let opening = config.firstRow !== undefined;
    const onStep = ({ state }: Battle) => {
      if (opening) {
        const shooter = state.plants.find(p => p.kind === 'shooter');
        if (shooter) {
          opening = false;
          if (shooter.row === config.firstRow && !state.spawned) openedOnTarget++;
        }
      }
      if (detailed) rescues[seed] = state.rescueActivations;
    };
    const game = simulatePlay({ ...config, ...policy, formation, seed, step: .1, promptSeconds: 1,
      wallUnlocked, onStep: detailed || opening ? onStep : undefined });
    if (silent) {
      assert.equal(game.outcome, 'waiting');
      assert.equal(game.answers, 0);
      assert.equal(game.ammoSpent, 0);
      assert.equal(game.rescuesUsed, 0);
    } else {
      assert.ok(game.outcome === 'won' || game.outcome === 'lost', 'Simulation did not finish');
      assert.ok(game.ammoSpent <= game.correct);
      if (config.lesson) {
        assert.equal(game.answers, LESSON_SIZE, 'All lesson questions must be reachable');
        assert.equal(game.outcome, 'won', 'Lesson completes regardless of accuracy');
        const lastQuestion = 9 + (LESSON_SIZE - 1) * 16;
        assert.ok(game.activeSeconds >= lastQuestion && game.activeSeconds < lastQuestion + 5,
          'Only an in-flight burst or an active rescue may delay the final question and closing');
      }
    }
    return game;
  });
  const times = games.map(g => g.modeledWallSeconds).sort((a, b) => a - b);
  const wins = games.filter(g => g.outcome === 'won').length;
  const waiting = games.filter(g => g.outcome === 'waiting').length;
  const lossesByRoad = Array.from({ length: config.rows }, (_, row) => games.filter(g => g.failureRow === row).length);
  assert.equal(wins + waiting + lossesByRoad.reduce((sum, value) => sum + value, 0), games.length);
  return { games, summary: {
    wins, waiting, rescues: games.reduce((sum, g) => sum + g.rescuesUsed, 0),
    medianSeconds: Math.round((times[49] + times[50]) * 5) / 10, p90Seconds: Math.round(times[89] * 10) / 10,
    lossesByRoad, cartsBySeedAndRoad: detailed ? rescues : undefined,
    openedOnTarget: config.firstRow !== undefined ? openedOnTarget : undefined,
  } };
}

export function comparePolicies(seedCount = 100, formation: Formation = 'auto'): object[] {
  return PRESSURE_LEVELS.flatMap((config, index) => [
    { name: 'attentive-85-percent', accuracy: 0.85, responseSeconds: 6 },
    { name: 'deliberate-85-percent', accuracy: 0.85, responseSeconds: 10 },
    { name: 'uniform-fast-guess', accuracy: 1 / 3, responseSeconds: 1 },
    { name: 'no-submissions', accuracy: 0, responseSeconds: Infinity },
  ].map(policy => {
    const games = Array.from({ length: seedCount }, (_, seed) => simulatePlay({ ...config, ...policy, seed, formation, lesson: true, wallUnlocked: index >= 2 }));
    return {
      pressureLevel: index + 1, policy: policy.name, games: seedCount,
      wins: games.filter(game => game.outcome === 'won').length,
      losses: games.filter(game => game.outcome === 'lost').length,
      waiting: games.filter(game => game.outcome === 'waiting').length,
      medianActiveSeconds: Math.round(median(games.map(game => game.activeSeconds)) * 10) / 10,
      medianModeledWallSeconds: Math.round(median(games.map(game => game.modeledWallSeconds)) * 10) / 10,
      medianAnswers: median(games.map(game => game.answers)),
      medianAmmoSpent: median(games.map(game => game.ammoSpent)),
      medianRescuesUsed: median(games.map(game => game.rescuesUsed)),
      failureRows: Array.from({ length: config.rows }, (_, row) => games.filter(game => game.failureRow === row).length),
    };
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify({
    caveat: 'Seeds 0–99. Lessons use the same automatic gardening as the game. The optional comparison moves the flag to each visible warning. Responses take 6, 10 or 1 seconds including an assumed 1-second prompt, or no submission. Explanations add 3 wall seconds. Actual audio, manual replay, resource loading and human gardening delays are unmeasured. Waiting times stop at the unanswered prompt. Failure rows are zero-based.',
    policies: comparePolicies(),
    flagPolicies: process.argv.includes('--compare') ? comparePolicies(100, 'flag') : undefined,
  }, null, 2));
}
