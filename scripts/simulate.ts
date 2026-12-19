import { pathToFileURL } from 'node:url';
import { Battle, PLANT_RULES } from '../src/battle.ts';
import type { BattleOptions } from '../src/battle.ts';
import { PRESSURE_LEVELS } from '../src/content.ts';

export { PRESSURE_LEVELS };

type Formation = 'single' | 'multi';

export interface PlayOptions extends BattleOptions {
  accuracy: number;
  /** From question appearance, including listening. Infinity models no submissions. */
  responseSeconds: number;
  promptSeconds?: number;
  wallUnlocked: boolean;
  formation?: Formation;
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

/** Only visible enemies and the six-second warning guide placement. */
function tendGarden(battle: Battle, wallUnlocked: boolean, formation: Formation): void {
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
  if (formation === 'multi' && !state.cardCooldowns.shooter && state.sun >= PLANT_RULES.shooter.cost) {
    // Keep flowers in column 0 and walls in 3. Reinforce the inner columns first.
    for (const col of [1, 2, 4]) {
      const row = priorities.find(row => !occupied(row, col)
        && !state.zombies.some(enemy => enemy.row === row && enemy.x < col + 0.45));
      if (row !== undefined) {
        battle.plant('shooter', row, col);
        return;
      }
    }
  }
}

export function simulatePlay(options: PlayOptions): PlayResult {
  const battle = new Battle(options);
  let rng = (options.seed ?? 1) ^ 0xA5A5A5A5;
  const random = () => ((rng = Math.imul(rng, 1664525) + 1013904223 >>> 0) / 4294967296);
  let nextQuestionAt = 0;
  let pending: { id: string; appearedAt: number; heardAt: number; answerAt: number } | null = null;
  let answers = 0;
  let correctAnswers = 0;
  let explanationSeconds = 0;
  let frames = 0;
  const step = options.step ?? 0.1;
  const prompt = options.promptSeconds ?? 1;
  if (!Number.isFinite(step) || step <= 1e-7 || !Number.isFinite(prompt) || prompt < 0 || !(options.responseSeconds >= 0)) {
    throw new RangeError('Invalid simulation timing');
  }
  battle.start();
  while (battle.state.phase === 'playing' && battle.state.elapsed < 700) {
    // Playback and deliberation use foreground seconds. Spawn, production and
    // the eight-second question gap all use the shared protected world clock.
    const now = frames * step;
    tendGarden(battle, options.wallUnlocked, options.formation ?? 'single');
    if (!pending && battle.canAsk && battle.state.elapsed + 1e-8 >= nextQuestionAt) {
      battle.beginQuestion();
      pending = {
        id: `question-${answers + 1}`, appearedAt: battle.state.elapsed,
        heardAt: now + prompt, answerAt: now + Math.max(prompt, options.responseSeconds),
      };
    }
    if (pending && battle.focus === 'listening' && now + 1e-8 >= pending.heardAt) battle.finishPrompt();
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
      nextQuestionAt = Math.max(pending.appearedAt + 8, battle.state.elapsed + (correct ? Math.max(1.4, prompt) : 0));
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
export function comparePolicies(seedCount = 100, formation: Formation = 'single'): object[] {
  return PRESSURE_LEVELS.flatMap((config, index) => [
    { name: 'attentive-85-percent', accuracy: 0.85, responseSeconds: 6 },
    { name: 'deliberate-85-percent', accuracy: 0.85, responseSeconds: 10 },
    { name: 'uniform-fast-guess', accuracy: 1 / 3, responseSeconds: 1 },
    { name: 'no-submissions', accuracy: 0, responseSeconds: Infinity },
  ].map(policy => {
    const games = Array.from({ length: seedCount }, (_, seed) => simulatePlay({ ...config, ...policy, seed, formation, wallUnlocked: index >= 2 }));
    return {
      pressureLevel: index + 1, policy: policy.name, games: seedCount,
      wins: games.filter(game => game.outcome === 'won').length,
      losses: games.filter(game => game.outcome === 'lost').length,
      unfinished: games.filter(game => game.outcome !== 'won' && game.outcome !== 'lost').length,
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
    caveat: 'Seeds 0–99. Both formations collect each sun immediately and use visible threats and warnings. The default uses one shooter per road, the optional comparison up to three. Responses take 6, 10 or 1 seconds including an assumed 1-second prompt, or no submission. Explanations add 3 wall seconds. Actual audio, manual replay, resource loading and human gardening delays are unmeasured. Failure rows are zero-based.',
    policies: comparePolicies(),
    multiShooterPolicies: process.argv.includes('--compare') ? comparePolicies(100, 'multi') : undefined,
  }, null, 2));
}
