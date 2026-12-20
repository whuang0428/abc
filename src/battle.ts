export type PlantKind = 'shooter' | 'sunflower' | 'wall';
export type BattlePhase = 'ready' | 'playing' | 'paused' | 'won' | 'lost';

export interface Plant {
  id: string;
  row: number;
  col: number;
  kind: PlantKind;
  hp: number;
  productionElapsed: number;
  attackCooldown: number;
}

export interface Zombie {
  id: string;
  row: number;
  x: number;
  hp: number;
  biteElapsed: number;
  targetId: string | null;
  /** A lethal bite can clear the target before the next draw. */
  lastBite?: { at: number; targetId: string };
}

export interface Projectile { id: string; row: number; x: number }
export interface Sun {
  id: string;
  /** Landing position in the same column/row coordinates as plants. */
  x: number;
  row: number;
  age: number;
  value: number;
  fallDuration: number;
  source: 'sky' | 'sunflower';
}
export interface Spawn { at: number; row: number }
export interface BattleOptions {
  rows: 3 | 5;
  totalZombies: number;
  spawnInterval: number;
  seed?: number;
  slow?: boolean;
}

export interface BattleState {
  phase: BattlePhase;
  rows: 3 | 5;
  cols: number;
  plants: Plant[];
  zombies: Zombie[];
  projectiles: Projectile[];
  suns: Sun[];
  sun: number;
  ammo: number;
  cardCooldowns: Record<PlantKind, number>;
  spawned: number;
  totalZombies: number;
  spawnSchedule: readonly Spawn[];
  /** True until this road's one rescue is consumed. */
  rescues: boolean[];
  rescueActivations: number[];
  nextWarning: { row: number; secondsUntil: number } | null;
  elapsed: number;
  /** Accepted answer rewards, independently of actual projectiles fired. */
  shots: number;
  /** One energy per volley, regardless of the number of shooters. */
  ammoSpent: number;
  /** Roads that fired during the most recent world advance, even if the shot already landed. */
  firedRows: number[];
  shooterActions: { id: string; action: 'firing' | 'aiming' }[];
  slow: boolean;
}

export const PLANT_RULES: Readonly<Record<PlantKind, { cost: number; hp: number; cooldown: number }>> = {
  shooter: { cost: 100, hp: 4, cooldown: 7.5 },
  sunflower: { cost: 50, hp: 4, cooldown: 7.5 },
  wall: { cost: 50, hp: 12, cooldown: 20 },
};

const COLS = 5;
const ENTRY_X = 5.4;
const BREACH_X = -0.5;
const WALK_SPEED = (ENTRY_X - BREACH_X) / 90;
const PROJECTILE_SPEED = 4.8;
const PROJECTILE_EXIT_X = 5.8;
const PLANT_EDGE = 0.45;
const FLOWER_INTERVAL = 15;
const SUN_LIFETIME = 20;
const BITE_INTERVAL = 2;
const ATTACK_INTERVAL = 1.5;
const EPSILON = 1e-8;
const MUZZLE = 0.3;
const HIT_RADIUS = 0.25;

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let result = Math.imul(value ^ value >>> 15, value | 1);
    result ^= result + Math.imul(result ^ result >>> 7, result | 61);
    return ((result ^ result >>> 14) >>> 0) / 4294967296;
  };
}

function spawnSchedule(options: BattleOptions, random: () => number): Spawn[] {
  const schedule: Spawn[] = [];
  while (schedule.length < options.totalZombies) {
    const bag = Array.from({ length: options.rows }, (_, row) => row);
    for (let index = bag.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [bag[index], bag[other]] = [bag[other], bag[index]];
    }
    if (bag[0] === schedule.at(-1)?.row) {
      const other = 1 + Math.floor(random() * (bag.length - 1));
      [bag[0], bag[other]] = [bag[other], bag[0]];
    }
    for (const row of bag) {
      if (schedule.length === options.totalZombies) break;
      schedule.push({ at: 30 + schedule.length * options.spawnInterval, row });
    }
  }
  return schedule;
}

/** Pure active-time simulation: no DOM, audio, storage, or wall clock. */
export class Battle {
  readonly state: BattleState;
  private serial = 0;
  private nextSkySunAt = 1;
  private hasPlantedShooter = false;
  private nextRow = 0;
  private readonly randomSun: () => number;
  private readonly answeredQuestions = new Set<string>();
  // A null replay budget means the first voluntary replay is still available.
  private prompt: { first: boolean; thinking: number; replay: number | null } | null = null;

  constructor(options: BattleOptions) {
    if ((options.rows !== 3 && options.rows !== 5)
      || !Number.isSafeInteger(options.totalZombies) || options.totalZombies < 1 || options.totalZombies > 10000
      || !Number.isFinite(options.spawnInterval) || options.spawnInterval <= 0
      || !Number.isFinite(30 + (options.totalZombies - 1) * options.spawnInterval)
      || (options.seed !== undefined && (!Number.isSafeInteger(options.seed) || options.seed < 0 || options.seed > 0xFFFFFFFF))) {
      throw new RangeError('Invalid road count, spawn schedule, or unsigned 32-bit seed.');
    }
    const seed = options.seed ?? Math.floor(Math.random() * 4294967296);
    this.randomSun = seededRandom(seed ^ 0x9E3779B9);
    this.state = {
      phase: 'ready', rows: options.rows, cols: COLS,
      plants: [], zombies: [], projectiles: [], suns: [], sun: 0, ammo: 0,
      cardCooldowns: { shooter: 0, sunflower: 0, wall: 0 },
      spawned: 0, totalZombies: options.totalZombies,
      spawnSchedule: spawnSchedule(options, seededRandom(seed)),
      rescues: Array<boolean>(options.rows).fill(true),
      rescueActivations: Array<number>(options.rows).fill(0),
      nextWarning: null, elapsed: 0, shots: 0, ammoSpent: 0, firedRows: [], shooterActions: [], slow: options.slow ?? false,
    };
  }

  get canAsk(): boolean {
    return this.state.phase === 'playing' && this.hasPlantedShooter && this.state.ammo < 12;
  }

  get focus(): 'listening' | 'thinking' | null {
    if (!this.prompt) return null;
    if (this.prompt.first || this.prompt.replay) return 'listening';
    return this.prompt.thinking ? 'thinking' : null;
  }

  beginQuestion(): void {
    if (this.canAsk && !this.prompt) this.prompt = { first: true, thinking: 3, replay: null };
  }

  finishPrompt(): void {
    if (!this.prompt || this.state.phase !== 'playing') return;
    this.prompt.first = false;
    if (this.prompt.replay !== null) this.prompt.replay = 0;
  }

  beginReplay(): void {
    if (this.state.phase === 'playing' && this.prompt && !this.prompt.first && this.prompt.replay === null) {
      this.prompt.replay = 2;
    }
  }

  endQuestion(): void {
    this.prompt = null;
  }

  start(): void {
    if (this.state.phase === 'ready') this.state.phase = 'playing';
  }

  setPaused(paused: boolean): void {
    if (paused && this.state.phase === 'playing') this.state.phase = 'paused';
    if (!paused && this.state.phase === 'paused') this.state.phase = 'playing';
  }

  plant(kind: PlantKind, row: number, col: number): boolean {
    const { state } = this;
    if (state.phase !== 'playing' || !Object.hasOwn(PLANT_RULES, kind) || !this.validCell(row, col)) return false;
    const rule = PLANT_RULES[kind];
    if (state.sun < rule.cost || state.cardCooldowns[kind] > EPSILON
      || state.plants.some(plant => plant.row === row && plant.col === col)) return false;
    state.sun -= rule.cost;
    state.cardCooldowns[kind] = rule.cooldown;
    state.plants.push({ id: this.nextId('plant'), row, col, kind, hp: rule.hp, productionElapsed: 0, attackCooldown: 0 });
    if (kind === 'shooter') this.hasPlantedShooter = true;
    return true;
  }

  removePlant(row: number, col: number): boolean {
    if (this.state.phase !== 'playing' || !this.validCell(row, col)) return false;
    const index = this.state.plants.findIndex(plant => plant.row === row && plant.col === col);
    if (index < 0) return false;
    this.state.plants.splice(index, 1);
    return true;
  }

  collectSun(id: string): boolean {
    if (this.state.phase !== 'playing') return false;
    const index = this.state.suns.findIndex(sun => sun.id === id);
    if (index < 0) return false;
    this.state.sun += this.state.suns[index].value;
    this.state.suns.splice(index, 1);
    return true;
  }

  /** A question's entire reward is accepted once, or not at all. */
  grantAmmo(questionId: string): boolean {
    if (!this.canAsk || typeof questionId !== 'string' || !questionId.trim() || this.answeredQuestions.has(questionId)) return false;
    this.answeredQuestions.add(questionId);
    this.state.ammo++;
    this.state.shots++;
    return true;
  }

  /** The caller supplies foreground active time; pausing freezes every timer. */
  update(dt: number): void {
    if (this.state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    if (this.prompt?.first) return;
    let remaining = dt;
    // Consume real foreground time before stepping the common world clock.
    // A long frame can cross both the replay and half-speed boundaries.
    if (this.prompt) {
      const { replay, thinking } = this.prompt;
      if (replay) {
        this.prompt.replay = replay > remaining + EPSILON ? replay - remaining : 0;
        remaining = Math.max(0, remaining - replay);
      }
      const slow = Math.min(thinking, remaining);
      this.prompt.thinking = thinking > slow + EPSILON ? thinking - slow : 0;
      remaining -= slow / 2;
    }
    if (remaining <= EPSILON) return;
    this.state.firedRows.length = 0;
    this.state.shooterActions.length = 0;
    while (remaining > EPSILON && this.state.phase === 'playing') {
      const step = Math.min(remaining, 0.05);
      this.advance(step);
      remaining -= step;
    }
  }

  private advance(dt: number): void {
    const { state } = this;
    state.elapsed += dt;
    for (const kind of Object.keys(PLANT_RULES) as PlantKind[]) {
      const remaining = state.cardCooldowns[kind] - dt;
      state.cardCooldowns[kind] = remaining > EPSILON ? remaining : 0;
    }
    for (const plant of state.plants) plant.attackCooldown = Math.max(0, plant.attackCooldown - dt);
    this.produceSun(dt);
    this.spawnDueZombies();
    this.advanceProjectiles(dt);
    this.advanceZombies(dt);
    if (state.phase !== 'playing') return;
    this.fireReadyShooters();
    if (state.spawned === state.totalZombies && state.zombies.length === 0) {
      state.phase = 'won';
      state.projectiles = [];
      state.nextWarning = null;
    }
  }

  private produceSun(dt: number): void {
    const { state } = this;
    for (const sun of state.suns) sun.age += dt;
    state.suns = state.suns.filter(sun => sun.age + EPSILON < SUN_LIFETIME);
    while (state.elapsed + EPSILON >= this.nextSkySunAt) {
      this.makeSun(this.randomSun() * (COLS - 1), Math.floor(this.randomSun() * state.rows), 'sky');
      this.nextSkySunAt += this.nextSkySunAt < 7 ? 2 : 8;
    }
    for (const plant of state.plants) {
      if (plant.kind !== 'sunflower') continue;
      plant.productionElapsed += dt;
      while (plant.productionElapsed + EPSILON >= FLOWER_INTERVAL) {
        plant.productionElapsed = Math.max(0, plant.productionElapsed - FLOWER_INTERVAL);
        this.makeSun(plant.col, plant.row, 'sunflower');
      }
    }
  }

  private makeSun(x: number, row: number, source: Sun['source']): void {
    this.state.suns.push({ id: this.nextId('sun'), x, row, age: 0, value: 25, fallDuration: source === 'sky' ? 3 : 0, source });
  }

  private threats(): Zombie[] {
    const { zombies, rescues, rows } = this.state;
    const turn = (row: number) => (row + rows - this.nextRow) % rows;
    return [...zombies].sort((a, b) => a.x - b.x
      || Number(rescues[a.row]) - Number(rescues[b.row])
      || turn(a.row) - turn(b.row));
  }

  private hitsNeeded(target: Zombie): number {
    let hits = target.hp;
    for (const pea of this.state.projectiles) {
      if (pea.row === target.row && this.nearestTarget(pea.row, pea.x) === target) hits--;
    }
    return hits;
  }

  /** Show an uncovered road even when the next volley must go elsewhere. */
  get danger() {
    const target = this.threats().find(zombie => this.hitsNeeded(zombie) > 0);
    if (!target) return null;
    const covered = this.state.plants.some(p => p.kind === 'shooter' && p.row === target.row
      && p.col + MUZZLE <= target.x + HIT_RADIUS);
    return { row: target.row, covered };
  }

  private fireReadyShooters(): void {
    const { state } = this;
    if (!state.ammo || !state.zombies.length) return;
    // Each muzzle can only reach its first enemy. Start with the shortest flight
    // when fewer hits are needed than there are ready shooters.
    const shooters = state.plants.filter(p => p.kind === 'shooter' && p.attackCooldown <= EPSILON)
      .sort((a, b) => b.col - a.col);
    for (const target of this.threats()) {
      let hits = this.hitsNeeded(target);
      if (hits <= 0) continue;
      const volley = shooters.filter(p => p.row === target.row && this.nearestTarget(p.row, p.col + MUZZLE) === target);
      if (!volley.length) continue;
      for (const plant of volley) {
        state.shooterActions.push({ id: plant.id, action: hits > 0 ? 'firing' : 'aiming' });
        if (hits <= 0) continue;
        hits--;
        state.projectiles.push({ id: this.nextId('pea'), row: plant.row, x: plant.col + MUZZLE });
        plant.attackCooldown = ATTACK_INTERVAL;
      }
      state.ammo--;
      state.ammoSpent++;
      state.firedRows.push(target.row);
      this.nextRow = (target.row + 1) % state.rows;
      if (!state.ammo) break;
    }
  }

  private nearestTarget(row: number, x: number): Zombie | undefined {
    let target: Zombie | undefined;
    for (const zombie of this.state.zombies) {
      if (zombie.hp > 0 && zombie.row === row && zombie.x >= x - HIT_RADIUS
        && (!target || zombie.x < target.x)) target = zombie;
    }
    return target;
  }

  private advanceProjectiles(dt: number): void {
    const { state } = this;
    let remaining = 0;
    let killed = false;
    for (const pea of state.projectiles) {
      const endX = pea.x + PROJECTILE_SPEED * dt;
      const target = this.nearestTarget(pea.row, pea.x);
      if (target && target.x <= endX + HIT_RADIUS) {
        target.hp--;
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
    let rescued = false;
    for (const zombie of state.zombies) {
      if (zombie.hp <= 0) continue;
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
          blocker.hp--;
          zombie.lastBite = { at: state.elapsed, targetId: blocker.id };
          destroyed ||= blocker.hp === 0;
          zombie.biteElapsed = Math.max(0, zombie.biteElapsed - BITE_INTERVAL);
        }
      } else {
        zombie.x = nextX;
        zombie.targetId = null;
        zombie.biteElapsed = 0;
      }
      if (zombie.x <= BREACH_X + EPSILON) {
        if (state.rescues[zombie.row]) {
          state.rescues[zombie.row] = false;
          state.rescueActivations[zombie.row]++;
          for (const other of state.zombies) if (other.row === zombie.row) other.hp = 0;
          rescued = true;
        } else {
          state.phase = 'lost';
          break;
        }
      }
    }
    if (destroyed) state.plants = state.plants.filter(plant => plant.hp > 0);
    if (rescued) state.zombies = state.zombies.filter(zombie => zombie.hp > 0);
  }

  private spawnDueZombies(): void {
    const { state } = this;
    while (state.spawned < state.totalZombies && state.elapsed + EPSILON >= state.spawnSchedule[state.spawned].at) {
      const { row } = state.spawnSchedule[state.spawned++];
      state.zombies.push({ id: this.nextId('zombie'), row, x: ENTRY_X, hp: 3, biteElapsed: 0, targetId: null });
    }
    const next = state.spawnSchedule[state.spawned];
    const secondsUntil = next ? Math.max(0, next.at - state.elapsed) : Infinity;
    state.nextWarning = next && secondsUntil <= 6 + EPSILON ? { row: next.row, secondsUntil } : null;
  }

  private validCell(row: number, col: number): boolean {
    return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < this.state.rows && col >= 0 && col < COLS;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.serial}`;
  }
}
