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
  maxHp?: number;
  biteElapsed: number;
  targetId: string | null;
  /** A lethal bite can clear the target before the next draw. */
  lastBite?: { at: number; targetId: string };
}

export interface Projectile { id: string; row: number; x: number; boosted?: boolean; delay?: number }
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
  firstRow?: number;
  auto?: boolean;
  wallUnlocked?: boolean;
  lesson?: boolean;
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
  /** Travelling carts use the same coordinates as zombies. */
  carts: (number | null)[];
  flagRow: number | null;
  rescueActivations: number[];
  /** Only the first shooter is assigned a road. Other plants remain free. */
  openingRow?: number;
  nextWarning: { row: number; secondsUntil: number } | null;
  elapsed: number;
  /** Accepted answer rewards, independently of actual projectiles fired. */
  shots: number;
  /** Only a boosted burst consumes a reward. */
  ammoSpent: number;
  /** Roads that fired during the most recent world advance, even if the shot already landed. */
  firedRows: number[];
  shooterActions: { id: string; action: 'firing' | 'aiming'; boosted?: boolean }[];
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
const CART_SPEED = 3.5;
const CART_EDGE = 0.15;
const BASIC_DAMAGE = 0.25;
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
    if (!schedule.length && options.firstRow !== undefined) {
      // Swap within the shuffled bag so all roads still get one turn.
      const other = bag.indexOf(options.firstRow);
      [bag[0], bag[other]] = [bag[other], bag[0]];
    } else if (bag[0] === schedule.at(-1)?.row) {
      const other = 1 + Math.floor(random() * (bag.length - 1));
      [bag[0], bag[other]] = [bag[other], bag[0]];
    }
    for (const row of bag) {
      if (schedule.length === options.totalZombies) break;
      const at = (options.lesson ? 16 : 30) + schedule.length * options.spawnInterval;
      schedule.push({ at, row });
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
  private readonly auto: boolean;
  private readonly wallUnlocked: boolean;
  private readonly lesson: boolean;
  private prompt: 'listening' | 'thinking' | null = null;
  private nextQuestionAt: number;
  private finishing: 'launch' | 'wait' | null = null;

  constructor(options: BattleOptions) {
    if ((options.rows !== 3 && options.rows !== 5)
      || (options.firstRow !== undefined && (!Number.isInteger(options.firstRow) || options.firstRow < 0 || options.firstRow >= options.rows))
      || !Number.isSafeInteger(options.totalZombies) || options.totalZombies < 1 || options.totalZombies > 10000
      || !Number.isFinite(options.spawnInterval) || options.spawnInterval <= 0
      || !Number.isFinite(30 + (options.totalZombies - 1) * options.spawnInterval)
      || (options.seed !== undefined && (!Number.isSafeInteger(options.seed) || options.seed < 0 || options.seed > 0xFFFFFFFF))) {
      throw new RangeError('Invalid road count, spawn schedule, or unsigned 32-bit seed.');
    }
    const seed = options.seed ?? Math.floor(Math.random() * 4294967296);
    this.auto = !!options.auto;
    this.wallUnlocked = !!options.wallUnlocked;
    this.lesson = !!options.lesson;
    this.nextQuestionAt = this.lesson ? 9 : 0;
    this.randomSun = seededRandom(seed ^ 0x9E3779B9);
    this.state = {
      phase: 'ready', rows: options.rows, cols: COLS,
      plants: [], zombies: [], projectiles: [], suns: [], sun: 0, ammo: 0,
      cardCooldowns: { shooter: 0, sunflower: 0, wall: 0 },
      spawned: 0, totalZombies: options.totalZombies,
      spawnSchedule: spawnSchedule(options, seededRandom(seed)),
      rescues: Array<boolean>(options.rows).fill(true),
      carts: Array<number | null>(options.rows).fill(null), flagRow: options.firstRow ?? null,
      rescueActivations: Array<number>(options.rows).fill(0),
      openingRow: options.firstRow, nextWarning: null, elapsed: 0, shots: 0, ammoSpent: 0, firedRows: [], shooterActions: [], slow: options.slow ?? false,
    };
  }

  get canAsk(): boolean {
    return this.state.phase === 'playing' && this.hasPlantedShooter && !this.finishing;
  }

  get questionDue(): boolean {
    const { state } = this;
    return this.canAsk && !this.prompt && state.elapsed + EPSILON >= this.nextQuestionAt
      && !state.carts.some(x => x !== null) && !state.projectiles.some(p => p.boosted);
  }

  get focus() {
    return this.prompt;
  }

  beginQuestion(): void {
    if (!this.canAsk || this.prompt) return;
    this.prompt = 'listening';
    this.nextQuestionAt = this.state.elapsed + (this.lesson ? 16 : 8);
  }

  finishPrompt(): void {
    if (this.prompt && this.state.phase === 'playing') this.prompt = 'thinking';
  }

  beginReplay(): void {
    if (this.prompt && this.state.phase === 'playing') this.prompt = 'listening';
  }

  endQuestion(): void {
    this.prompt = null;
  }

  /** Finish the last answer and any rescue already on screen, without spawning another enemy. */
  finishLesson(): void {
    if (!this.lesson || this.finishing || this.state.phase !== 'playing') return;
    this.endQuestion();
    this.finishing = 'launch';
    this.state.nextWarning = null;
  }

  selectRow(row: number): boolean {
    const { state } = this;
    if (state.phase !== 'playing' || this.finishing || this.prompt || !this.validCell(row, 0)
      || (state.openingRow !== undefined && row !== state.openingRow)) return false;
    state.flagRow = row;
    return true;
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
    if (state.phase !== 'playing' || this.prompt || this.finishing || !Object.hasOwn(PLANT_RULES, kind) || !this.validCell(row, col)) return false;
    if (kind === 'shooter' && state.openingRow !== undefined && row !== state.openingRow) return false;
    const rule = PLANT_RULES[kind];
    if (state.sun < rule.cost || state.cardCooldowns[kind] > EPSILON
      || state.plants.some(plant => plant.row === row && plant.col === col)) return false;
    state.sun -= rule.cost;
    state.cardCooldowns[kind] = rule.cooldown;
    state.plants.push({ id: this.nextId('plant'), row, col, kind, hp: rule.hp, productionElapsed: 0, attackCooldown: 0 });
    if (kind === 'shooter') {
      this.hasPlantedShooter = true;
      state.openingRow = undefined;
    }
    return true;
  }

  removePlant(row: number, col: number): boolean {
    if (this.state.phase !== 'playing' || this.prompt || this.finishing || !this.validCell(row, col)) return false;
    const index = this.state.plants.findIndex(plant => plant.row === row && plant.col === col);
    if (index < 0) return false;
    this.state.plants.splice(index, 1);
    return true;
  }

  collectSun(id: string): boolean {
    if (this.state.phase !== 'playing' || this.prompt || this.finishing) return false;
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
    if (this.state.phase !== 'playing' || this.prompt || !Number.isFinite(dt) || dt <= 0) return;
    let remaining = dt;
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
    if (this.finishing) {
      this.advanceCarts(dt);
      this.advanceProjectiles(dt);
      if (this.finishing === 'launch') this.fireReadyShooters();
      this.finishing = 'wait';
      if (!state.carts.some(x => x !== null) && !state.projectiles.some(p => p.boosted)) state.phase = 'won';
      return;
    }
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
    this.advanceCarts(dt);
    if (this.auto) this.tendGarden();
    this.fireReadyShooters();
    // Only the lesson owner knows how many words are still outstanding.
    if (!this.lesson && state.spawned === state.totalZombies && state.zombies.length === 0 && !state.carts.some(x => x !== null)) {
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
      this.nextSkySunAt += this.nextSkySunAt < 7 ? 2 : this.lesson ? 5 : 8;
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
    if (this.auto) {
      this.state.sun += 25;
      return;
    }
    this.state.suns.push({ id: this.nextId('sun'), x, row, age: 0, value: 25, fallDuration: source === 'sky' ? 3 : 0, source });
  }

  /** Emergency coverage precedes reinforcement. Only the visible board and warning inform placement. */
  private tendGarden(): void {
    const s = this.state;
    if (s.sun < PLANT_RULES.sunflower.cost) return;
    const rows = Array.from({ length: s.rows }, (_, i) => i);
    const threats = this.threats();
    const urgent = [...new Set(threats.map(z => z.row))];
    if (s.nextWarning && !urgent.includes(s.nextWarning.row)) urgent.push(s.nextWarning.row);
    const focus = s.openingRow ?? s.flagRow;
    const priority = [...new Set([...(focus === null ? [] : [focus]), ...urgent, ...rows])];
    const free = (row: number, col: number) => !s.plants.some(p => p.row === row && p.col === col)
      && !threats.some(z => z.row === row && z.x < col + PLANT_EDGE);
    const shooters = (row: number) => s.plants.filter(p => p.row === row && p.kind === 'shooter').length;
    const need = s.openingRow ?? urgent.find(row => !shooters(row) && (free(row, 1) || free(row, 0)));
    if (need !== undefined || !this.hasPlantedShooter) {
      const row = need ?? priority[0];
      this.plant('shooter', row, free(row, 1) ? 1 : 0);
      return;
    }
    const order = priority.sort((a, b) => Number(b === focus) - Number(a === focus) || shooters(a) - shooters(b));
    for (const row of order) {
      if (s.sun >= PLANT_RULES.shooter.cost) {
        const col = [1, 2, 4].find(c => free(row, c));
        if (col !== undefined && this.plant('shooter', row, col)) return;
      }
      if (free(row, 0) && this.plant('sunflower', row, 0)) return;
      if (this.wallUnlocked && free(row, 3) && this.plant('wall', row, 3)) return;
    }
  }

  private threats(): Zombie[] {
    const { zombies, rescues, rows } = this.state;
    const turn = (row: number) => (row + rows - this.nextRow) % rows;
    return zombies.filter(z => this.state.carts[z.row] === null).sort((a, b) => a.x - b.x
      || Number(rescues[a.row]) - Number(rescues[b.row])
      || turn(a.row) - turn(b.row));
  }

  private hitsNeeded(target: Zombie): number {
    let hits = target.hp;
    for (const pea of this.state.projectiles) {
      if (pea.row === target.row && this.nearestTarget(pea.row, pea.x) === target) hits -= pea.boosted ? 1 : BASIC_DAMAGE;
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
    if (!state.zombies.length) return;
    // Each muzzle can only reach its first enemy. Start with the shortest flight
    // when fewer hits are needed than there are ready shooters.
    const shooters = state.plants.filter(p => p.kind === 'shooter')
      .sort((a, b) => b.col - a.col);
    for (const target of this.threats()) {
      const boosted = state.ammo > 0;
      if (this.finishing && !boosted) return;
      const hits = this.hitsNeeded(target);
      if (hits <= 0) continue;
      const volley = shooters.filter(p => p.row === target.row && (boosted || p.attackCooldown <= EPSILON)
        && this.nearestTarget(p.row, p.col + MUZZLE) === target);
      if (!volley.length) continue;
      // A reward can fire immediately, even after a basic shot. Share a three-pea
      // burst between available muzzles and stagger repeated shots from one muzzle.
      const count = boosted ? Math.min(3, Math.ceil(hits)) : Math.min(volley.length, Math.ceil(hits / BASIC_DAMAGE));
      for (let i = 0; i < count; i++) {
        const p = volley[i % volley.length];
        state.projectiles.push({ id: this.nextId('pea'), row: p.row, x: p.col + MUZZLE,
          boosted, delay: Math.floor(i / volley.length) * .13 });
        p.attackCooldown = ATTACK_INTERVAL;
      }
      volley.forEach((p, i) => state.shooterActions.push({ id: p.id, action: i < count ? 'firing' : 'aiming', boosted }));
      state.firedRows.push(target.row);
      if (boosted) {
        state.ammo--;
        state.ammoSpent++;
        this.nextRow = (target.row + 1) % state.rows;
        if (this.finishing) return;
      }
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
      const moving = dt - (pea.delay ?? 0);
      if (pea.delay) pea.delay = Math.max(0, -moving);
      if (moving <= 0) {
        state.projectiles[remaining++] = pea;
        continue;
      }
      const endX = pea.x + PROJECTILE_SPEED * moving;
      const target = this.nearestTarget(pea.row, pea.x);
      if (target && target.x <= endX + HIT_RADIUS) {
        target.hp -= pea.boosted ? 1 : BASIC_DAMAGE;
        killed ||= target.hp <= 0;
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
    const crossingSeconds = this.lesson ? 36 : 90;
    const distance = (ENTRY_X - BREACH_X) / crossingSeconds * (state.slow ? 0.75 : 1) * dt;
    let destroyed = false;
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
          state.carts[zombie.row] = BREACH_X;
        } else if (state.carts[zombie.row] === null) {
          state.phase = 'lost';
          break;
        }
      }
    }
    if (destroyed) state.plants = state.plants.filter(plant => plant.hp > 0);
  }

  private advanceCarts(dt: number): void {
    const { state } = this;
    for (let row = 0; row < state.rows; row++) {
      const start = state.carts[row];
      if (start === null) continue;
      const end = start + CART_SPEED * dt;
      // Test the swept path. Arrivals behind a departing cart survive.
      state.zombies = state.zombies.filter(z => z.row !== row || z.x < start - CART_EDGE || z.x > end + CART_EDGE);
      state.carts[row] = end >= PROJECTILE_EXIT_X ? null : end;
    }
  }

  private spawnDueZombies(): void {
    const { state } = this;
    while (state.spawned < state.totalZombies && state.elapsed + EPSILON >= state.spawnSchedule[state.spawned].at) {
      const { row } = state.spawnSchedule[state.spawned++];
      // A single sturdier visitor can reach a cart if its road has only basic fire.
      const hp = this.lesson && state.spawned === 2 ? 10 : 3;
      state.zombies.push({ id: this.nextId('zombie'), row, x: ENTRY_X, hp, maxHp: hp, biteElapsed: 0, targetId: null });
    }
    const next = state.spawnSchedule[state.spawned];
    const secondsUntil = next ? Math.max(0, next.at - state.elapsed) : Infinity;
    // Show the opening road before the automatic first shooter is planted at 7s.
    const lead = this.lesson && !state.spawned ? 10 : 6;
    state.nextWarning = next && secondsUntil <= lead + EPSILON ? { row: next.row, secondsUntil } : null;
  }

  private validCell(row: number, col: number): boolean {
    return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < this.state.rows && col >= 0 && col < COLS;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.serial}`;
  }
}
