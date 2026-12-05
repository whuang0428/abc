import { pathToFileURL } from 'node:url';
import { Battle } from '../src/battle.ts';
import type { BattleOptions } from '../src/battle.ts';

export const PRESSURE_LEVELS: BattleOptions[] = [
  { rows: 3, totalZombies: 8, spawnInterval: 20 },
  { rows: 5, totalZombies: 10, spawnInterval: 19 },
  { rows: 5, totalZombies: 12, spawnInterval: 17 },
  { rows: 5, totalZombies: 14, spawnInterval: 15 },
  { rows: 5, totalZombies: 16, spawnInterval: 13 },
  { rows: 5, totalZombies: 18, spawnInterval: 11.5 },
];

export interface PlayOptions extends BattleOptions {
  accuracy: number;
  responseSeconds: number;
  wallUnlocked: boolean;
  step?: number;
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

/** Same attentive gardening for both answer policies. Only visible enemies and
 * the six-second warning guide placement; no access to future spawn rows. */
function tendGarden(battle: Battle, wallUnlocked: boolean): void {
  const { state } = battle;
  for (const sun of [...state.suns]) battle.collectSun(sun.id);
  const occupied = (row: number, col: number) => state.plants.some(plant => plant.row === row && plant.col === col);
  const rows = Array.from({ length: state.rows }, (_, row) => row);
  if (state.elapsed < 26 && state.plants.filter(plant => plant.kind === 'sunflower').length < 2) {
    const row = rows.find(row => !occupied(row, 0));
    if (row !== undefined) battle.plant('sunflower', row, 0);
    return;
  }
  const visibleThreats = [...state.zombies].sort((a, b) => a.x - b.x).map(enemy => enemy.row);
  const priorities = [...new Set([...visibleThreats, ...(state.nextWarning ? [state.nextWarning.row] : []), ...rows])];
  const uncovered = priorities.find(row => !state.plants.some(plant => plant.row === row && plant.kind === 'shooter')
    && !state.zombies.some(enemy => enemy.row === row && enemy.x < 1.05));
  if (uncovered !== undefined) {
    battle.plant('shooter', uncovered, 1);
    return;
  }
  const flowerRow = rows.find(row => !occupied(row, 0) && !state.zombies.some(enemy => enemy.row === row && enemy.x < 1));
  if (flowerRow !== undefined) battle.plant('sunflower', flowerRow, 0);
  if (wallUnlocked) {
    const wallRow = priorities.find(row => !occupied(row, 3) && !state.zombies.some(enemy => enemy.row === row && enemy.x < 3.45));
    if (wallRow !== undefined) battle.plant('wall', wallRow, 3);
  }
}

export function simulatePlay(options: PlayOptions): PlayResult {
  const battle = new Battle(options);
  let rng = (options.seed ?? 1) ^ 0xA5A5A5A5;
  const random = () => ((rng = Math.imul(rng, 1664525) + 1013904223 >>> 0) / 4294967296);
  let nextQuestionAt = 0;
  let pending: { id: string; appearedAt: number; answerAt: number } | null = null;
  let answers = 0;
  let correctAnswers = 0;
  let explanationSeconds = 0;
  let frames = 0;
  const step = options.step ?? 0.1;
  battle.start();
  while (battle.state.phase === 'playing' && battle.state.elapsed < 700) {
    tendGarden(battle, options.wallUnlocked);
    if (!pending && battle.canAsk && battle.state.elapsed + 1e-8 >= nextQuestionAt) {
      pending = { id: `question-${answers + 1}`, appearedAt: battle.state.elapsed, answerAt: battle.state.elapsed + options.responseSeconds };
    }
    if (pending && battle.state.elapsed + 1e-8 >= pending.answerAt) {
      const correct = options.answer?.(answers + 1) ?? random() < options.accuracy;
      answers++;
      if (correct) {
        if (!battle.grantAmmo(pending.id)) throw new Error('A presented question must fit its full reward.');
        correctAnswers++;
      } else {
        battle.setPaused(true);
        battle.update(3);
        explanationSeconds += 3;
        battle.setPaused(false);
      }
      options.onAnswer?.(correct, pending.id, battle);
      nextQuestionAt = Math.max(pending.appearedAt + 8, battle.state.elapsed + (correct ? 1.4 : 0));
      pending = null;
    }
    const before = battle.state.elapsed;
    battle.update(step);
    options.onStep?.(battle, battle.state.elapsed - before);
    frames++;
  }
  return {
    outcome: battle.state.phase,
    activeSeconds: battle.state.elapsed,
    modeledWallSeconds: battle.state.elapsed + explanationSeconds,
    failureRow: battle.state.phase === 'lost' ? battle.state.zombies.find(enemy => enemy.x <= -0.5 + 1e-8)?.row ?? null : null,
    answers, correct: correctAnswers, ammoSpent: battle.state.ammoSpent,
    rescuesUsed: battle.state.rescues.filter(available => !available).length,
    frames,
  };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export function comparePolicies(seedCount = 30): object[] {
  return PRESSURE_LEVELS.flatMap((config, index) => [
    { name: 'attentive-85-percent', accuracy: 0.85, responseSeconds: 6 },
    { name: 'uniform-fast-guess', accuracy: 1 / 3, responseSeconds: 1 },
  ].map(policy => {
    const games = Array.from({ length: seedCount }, (_, seed) => simulatePlay({ ...config, ...policy, seed, wallUnlocked: index >= 2 }));
    return {
      pressureLevel: index + 1, policy: policy.name, games: seedCount,
      wins: games.filter(game => game.outcome === 'won').length,
      losses: games.filter(game => game.outcome === 'lost').length,
      unfinished: games.filter(game => game.outcome !== 'won' && game.outcome !== 'lost').length,
      medianActiveSeconds: Math.round(median(games.map(game => game.activeSeconds)) * 10) / 10,
      medianModeledWallSeconds: Math.round(median(games.map(game => game.modeledWallSeconds)) * 10) / 10,
      medianAmmoSpent: median(games.map(game => game.ammoSpent)),
      medianRescuesUsed: median(games.map(game => game.rescuesUsed)),
      failureRows: Array.from({ length: config.rows }, (_, row) => games.filter(game => game.failureRow === row).length),
    };
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify({
    caveat: 'Seeded domain simulations, not child playtests. Both policies collect every sun immediately and use the same visible-threat gardening. Wrong explanations add exactly 3 wall seconds; real narration, resource loading and human gardening time are not modeled. Failure rows are zero-based.',
    policies: comparePolicies(),
  }, null, 2));
}
