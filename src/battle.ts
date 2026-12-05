export type PlantKind = 'shooter' | 'sunflower' | 'wall';
export type BattlePhase = 'ready' | 'playing' | 'paused' | 'won' | 'lost';

export interface Plant {
  id: string;
  row: number;
  col: number;
  kind: PlantKind;
  hp: number;
  productionElapsed: number;
}

export interface Zombie {
  id: string;
  row: number;
  x: number;
  hp: number;
  biteElapsed: number;
  targetId: string | null;
}

export interface Projectile {
  id: string;
  row: number;
  x: number;
}

export interface BattleState {
  phase: BattlePhase;
  plants: Plant[];
  zombies: Zombie[];
  projectiles: Projectile[];
  sun: number;
  wave: number;
  totalWaves: number;
  elapsed: number;
  waveDelay: number;
  systemSunElapsed: number;
  /** Number of accepted answer volleys, not individual peas. */
  shots: number;
  slow: boolean;
}

export const PLANT_RULES: Readonly<Record<PlantKind, { cost: number; hp: number }>> = {
  shooter: { cost: 100, hp: 4 },
  sunflower: { cost: 50, hp: 4 },
  wall: { cost: 50, hp: 12 },
};

const ROWS = 3;
const COLS = 5;
const ENTRY_X = 5.4;
const BREACH_X = -0.5;
const WALK_SPEED = (ENTRY_X - BREACH_X) / 90;
const PROJECTILE_SPEED = 4.8;
const PROJECTILE_EXIT_X = 5.8;
const PLANT_EDGE = 0.45;
const SUN_INTERVAL = 15;
const BITE_INTERVAL = 2;
const WAVE_GAP = 3;
const EPSILON = 1e-8;

/** Simulation only: no DOM, audio, storage, wall clock, or automatic shooting. */
export class Battle {
  readonly state: BattleState;
  private serial = 0;
  private readonly answeredQuestions = new Set<string>();

  constructor(options: { waves: number; slow?: boolean }) {
    if (!Number.isSafeInteger(options.waves) || options.waves < 1) {
      throw new RangeError('A battle must have a positive integer wave count.');
    }
    this.state = {
      phase: 'ready',
      plants: [],
      zombies: [],
      projectiles: [],
      sun: 100,
      wave: 0,
      totalWaves: options.waves,
      elapsed: 0,
      waveDelay: 0,
      systemSunElapsed: 0,
      shots: 0,
      slow: options.slow ?? false,
    };
    for (let row = 0; row < ROWS; row += 1) {
      this.state.plants.push(this.makePlant('shooter', row, 0));
    }
  }

  get canAsk(): boolean {
    return this.state.phase === 'playing'
      && this.state.zombies.length > 0
      && this.state.projectiles.length === 0;
  }

  start(): void {
    if (this.state.phase !== 'ready') return;
    this.state.phase = 'playing';
    this.spawnWave();
  }

  setPaused(paused: boolean): void {
    if (paused && this.state.phase === 'playing') this.state.phase = 'paused';
    if (!paused && this.state.phase === 'paused') this.state.phase = 'playing';
  }

  plant(kind: PlantKind, row: number, col: number): boolean {
    const { state } = this;
    if (!Object.hasOwn(PLANT_RULES, kind)) return false;
    const rule = PLANT_RULES[kind];
    if (state.phase !== 'ready' && state.phase !== 'playing') return false;
    if (!rule || !Number.isInteger(row) || !Number.isInteger(col)) return false;
    if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return false;
    if (state.sun < rule.cost) return false;
    if (state.plants.some((plant) => plant.row === row && plant.col === col)) return false;
    state.sun -= rule.cost;
    state.plants.push(this.makePlant(kind, row, col));
    return true;
  }

  shoot(questionId: string): boolean {
    if (!this.canAsk || typeof questionId !== 'string' || !questionId.trim() || this.answeredQuestions.has(questionId)) return false;
    this.answeredQuestions.add(questionId);
    this.state.shots += 1;
    for (const plant of this.state.plants) {
      if (plant.kind !== 'shooter') continue;
      this.state.projectiles.push({
        id: this.nextId('pea'),
        row: plant.row,
        x: plant.col + 0.3,
      });
    }
    return true;
  }

  /** The caller supplies foreground active time; pausing freezes every timer. */
  update(dt: number): void {
    if (this.state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    let remaining = dt;
    // Small deterministic steps prevent bullets or zombies tunnelling past targets.
    while (remaining > EPSILON && this.state.phase === 'playing') {
      const step = Math.min(remaining, 0.05);
      this.advance(step);
      remaining -= step;
    }
  }

  private advance(dt: number): void {
    const { state } = this;
    state.elapsed += dt;
    this.produceSun(dt);
    const hadZombies = state.zombies.length > 0;
    this.advanceProjectiles(dt);
    this.advanceZombies(dt);
    if (state.phase !== 'playing') return;

    if (hadZombies && state.zombies.length === 0) {
      if (state.wave === state.totalWaves) {
        state.phase = 'won';
        state.projectiles = [];
        state.waveDelay = 0;
      } else {
        state.waveDelay = WAVE_GAP;
      }
    } else if (!hadZombies && state.zombies.length === 0) {
      state.waveDelay = Math.max(0, state.waveDelay - dt);
      if (state.waveDelay < EPSILON) this.spawnWave();
    }
  }

  private produceSun(dt: number): void {
    const { state } = this;
    state.systemSunElapsed += dt;
    while (state.systemSunElapsed + EPSILON >= SUN_INTERVAL) {
      state.systemSunElapsed = Math.max(0, state.systemSunElapsed - SUN_INTERVAL);
      state.sun += 25;
    }
    for (const plant of state.plants) {
      if (plant.kind !== 'sunflower') continue;
      plant.productionElapsed += dt;
      while (plant.productionElapsed + EPSILON >= SUN_INTERVAL) {
        plant.productionElapsed = Math.max(0, plant.productionElapsed - SUN_INTERVAL);
        state.sun += 25;
      }
    }
  }

  private advanceProjectiles(dt: number): void {
    const { state } = this;
    let remaining = 0;
    let killed = false;
    for (const pea of state.projectiles) {
      const endX = pea.x + PROJECTILE_SPEED * dt;
      let target: Zombie | undefined;
      for (const zombie of state.zombies) {
        if (zombie.hp > 0 && zombie.row === pea.row && zombie.x >= pea.x - 0.25
          && zombie.x <= endX + 0.25 && (!target || zombie.x < target.x)) target = zombie;
      }
      if (target) {
        target.hp -= 1;
        killed ||= target.hp === 0;
      } else if (endX < PROJECTILE_EXIT_X) {
        pea.x = endX;
        state.projectiles[remaining++] = pea;
      }
    }
    state.projectiles.length = remaining;
    if (killed) state.zombies = state.zombies.filter(zombie => zombie.hp > 0);
  }

  private advanceZombies(dt: number): void {
    const { state } = this;
    const distance = WALK_SPEED * (state.slow ? 0.75 : 1) * dt;
    let destroyed = false;
    for (const zombie of state.zombies) {
      const nextX = zombie.x - distance;
      let blocker: Plant | undefined;
      for (const plant of state.plants) {
        if (plant.hp > 0 && plant.row === zombie.row && plant.col - PLANT_EDGE <= zombie.x + EPSILON
          && plant.col + PLANT_EDGE >= nextX - EPSILON && (!blocker || plant.col > blocker.col)) blocker = plant;
      }
      if (blocker) {
        zombie.x = Math.min(zombie.x, blocker.col + PLANT_EDGE);
        if (zombie.targetId !== blocker.id) {
          zombie.targetId = blocker.id;
          zombie.biteElapsed = 0;
        }
        zombie.biteElapsed += dt;
        if (zombie.biteElapsed + EPSILON >= BITE_INTERVAL) {
          blocker.hp -= 1;
          destroyed ||= blocker.hp === 0;
          zombie.biteElapsed = Math.max(0, zombie.biteElapsed - BITE_INTERVAL);
        }
      } else {
        zombie.x = nextX;
        zombie.targetId = null;
        zombie.biteElapsed = 0;
      }
      if (zombie.x <= BREACH_X) {
        state.phase = 'lost';
        break;
      }
    }
    if (destroyed) state.plants = state.plants.filter(plant => plant.hp > 0);
  }

  private spawnWave(): void {
    this.state.wave += 1;
    this.state.waveDelay = 0;
    this.state.zombies = Array.from({ length: ROWS }, (_, row) => ({
      id: this.nextId('zombie'),
      row,
      x: ENTRY_X,
      hp: 3,
      biteElapsed: 0,
      targetId: null,
    }));
  }

  private makePlant(kind: PlantKind, row: number, col: number): Plant {
    return {
      id: this.nextId('plant'),
      row,
      col,
      kind,
      hp: PLANT_RULES[kind].hp,
      productionElapsed: 0,
    };
  }

  private nextId(prefix: string): string {
    this.serial += 1;
    return `${prefix}-${this.serial}`;
  }
}
