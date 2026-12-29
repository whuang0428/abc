import { PLANT_RULES } from './battle.ts';
import type { Battle, BattleState, Zombie } from './battle.ts';

interface Sprite {
  element: HTMLElement;
  sheet?: HTMLElement;
  bar: HTMLElement | null;
  kind: string;
  row: number;
  x: number;
  hp?: number;
  biting: boolean;
  frame?: number;
  stride?: number;
  action?: { name: 'firing' | 'aiming'; start: number };
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function lanes(rows: number[]): string {
  return `第 ${rows.map(row => row + 1).join('、')} 路`;
}

// Each strip is one row. Percentages span the distance from first to last cell.
function pose(sprite: Sprite, frame: number, count: number): void {
  if (!sprite.sheet || sprite.frame === frame) return;
  sprite.frame = frame;
  sprite.sheet.style.backgroundPositionX = `${frame / (count - 1) * 100}%`;
}

function zombiePose(z: Zombie, elapsed: number, stride: number): number {
  // Hold the bite even if its victim disappeared during the same update.
  if (z.lastBite && (!z.targetId || z.lastBite.targetId === z.targetId)) {
    const age = elapsed - z.lastBite.at;
    if (age < .18) return 11;
    if (z.targetId && age < .6) return age < .4 ? 12 : 13;
  }
  if (z.targetId) return z.biteElapsed < 1 ? 8 : z.biteElapsed < 1.65 ? 9 : 10;
  return Math.floor(stride) % 8;
}

/** Cache DOM references and only write values that have actually changed. */
export class BattleRenderer {
  private sprites = new Map<string, Sprite>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private uiKey = '';
  private laneKey = '';
  private rescueKey = '';
  private lastDraw = -1;
  private reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private lastBoost = '';
  private earned = 0;
  private layer: HTMLElement;
  private board: HTMLElement;
  private sun: HTMLElement;
  private event: HTMLElement;
  private ammo: HTMLElement;
  private wave: HTMLElement;
  private fill: HTMLElement;
  private warning: HTMLElement;
  private danger: HTMLElement;
  private lane: HTMLElement;
  private rescues: HTMLElement[];
  private choices: HTMLButtonElement[];
  private document: Document;
  private image: (kind: string) => string;

  constructor(document: Document, image: (kind: string) => string) {
    this.document = document; this.image = image;
    const node = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
    this.layer = node('battle-entities'); this.board = node('battle-board');
    this.sun = node('sun-count'); this.ammo = node('ammo-count'); this.wave = node('wave-label'); this.fill = node('wave-fill');
    this.event = node('battle-event'); this.warning = node('enemy-warning');
    this.danger = node('danger'); this.lane = node('danger-lane');
    this.rescues = [...document.querySelectorAll<HTMLElement>('.rescue')];
    this.choices = [...document.querySelectorAll<HTMLButtonElement>('.lane-choice')];
  }

  private later(action: () => void, delay: number): void {
    const timer = setTimeout(() => { this.timers.delete(timer); action(); }, delay);
    this.timers.add(timer);
  }

  private highlight(node: HTMLElement): void {
    node.classList.add('lit');
    this.later(() => node.classList.remove('lit'), 550);
  }

  dispose(): void {
    this.timers.forEach(clearTimeout);
    this.timers.clear(); this.sprites.clear();
  }

  draw(state: BattleState, suspended = false, danger: Battle['danger'] = null, lesson = false): void {
    const alive = new Set<string>();
    const dt = state.elapsed - this.lastDraw;
    const advanced = dt > 0;
    const reduce = this.reducedMotion?.matches;
    this.lastDraw = state.elapsed;
    const left = (x: number) => `${(x + .5) / (state.cols + 1) * 100}%`;
    const put = (id: string, kind: string, row: number, x: number, hp?: number, maxHp?: number, biting = false) => {
      alive.add(id);
      let sprite = this.sprites.get(id);
      if (!sprite) {
        const element = this.document.createElement('div');
        element.className = `entity ${kind === 'zombie' || kind === 'pea' ? kind : 'plant'}`;
        if (kind === 'zombie' && maxHp && maxHp > 3) element.classList.add('strong');
        sprite = { element, bar: null, kind, row, x: NaN, biting: false };
        if (kind === 'zombie' || kind === 'shooter') {
          sprite.sheet = this.document.createElement('span');
          sprite.sheet.className = 'pose';
          element.append(sprite.sheet);
        } else if (kind !== 'pea') element.innerHTML = this.image(kind);
        if (kind !== 'pea') {
          const health = this.document.createElement('span');
          health.className = 'health-bar';
          sprite.bar = this.document.createElement('i');
          health.append(sprite.bar);
          element.append(health);
        }
        element.style.top = `${(row + 0.5) / state.rows * 100}%`;
        this.layer.append(element);
        this.sprites.set(id, sprite);
      }
      const { element, bar } = sprite;
      if (sprite.x !== x) { element.style.left = left(x); sprite.x = x; }
      if (sprite.biting !== biting) { element.classList.toggle('biting', biting); sprite.biting = biting; }
      if (hp !== undefined && hp !== sprite.hp) {
        if (bar && maxHp) bar.style.width = `${Math.max(0, hp) / maxHp * 100}%`;
        if (!reduce && sprite.hp !== undefined && hp < sprite.hp) {
          element.classList.add('hit'); this.later(() => element.classList.remove('hit'), 250);
        }
        sprite.hp = hp;
      }
      return sprite;
    };
    const boosted = new Set<number>();
    for (const p of state.plants) {
      const sprite = put(p.id, p.kind, p.row, p.col, p.hp, PLANT_RULES[p.kind].hp);
      if (p.kind !== 'shooter') continue;
      const shot = advanced && state.shooterActions.find(s => s.id === p.id);
      if (sprite.action && (shot || state.elapsed - sprite.action.start >= .3)) {
        sprite.element.classList.remove(sprite.action.name);
        sprite.action = undefined;
      }
      if (shot) {
        if (shot.boosted) boosted.add(p.row);
        sprite.action = { name: shot.action, start: state.elapsed };
        sprite.element.classList.add(shot.action);
      }
      const age = sprite.action?.name === 'firing' ? state.elapsed - sprite.action.start : .3;
      const frame = age < .075 ? 0 : age < .16 ? 1 : age < .24 ? 2 : 3;
      pose(sprite, reduce && age < .3 ? 0 : frame, 4);
    }
    for (const z of state.zombies) {
      const previous = this.sprites.get(z.id);
      let stride = previous?.stride ?? z.row * 3;
      if (advanced && previous && z.x < previous.x) {
        // One eight-frame stride covers about a third of a tile. Keep even the
        // slowest review pace legible, without marching in place while stopped.
        const frames = Math.min(8 * dt, Math.max(3 * dt, (previous.x - z.x) * 24));
        stride += frames * (reduce ? .6 : 1);
      }
      const frame = zombiePose(z, state.elapsed, stride);
      const sprite = put(z.id, 'zombie', z.row, z.x, z.hp, z.maxHp ?? 3, frame >= 8);
      sprite.stride = stride;
      pose(sprite, frame, 14);
    }
    for (const p of state.projectiles) {
      if (p.delay && p.delay > 0) continue;
      const fresh = !this.sprites.has(p.id);
      const pea = put(p.id, 'pea', p.row, p.x);
      if (fresh && p.boosted) pea.element.classList.add('boosted');
    }
    for (const [id, { element, kind, x, row }] of this.sprites) if (!alive.has(id)) {
      if (kind === 'pea') element.remove();
      else {
        const cart = state.carts[row];
        element.classList.add(kind === 'zombie' && cart !== null && x <= cart + .2 ? 'flattened' : 'departed');
        this.later(() => element.remove(), 300);
      }
      this.sprites.delete(id);
    }

    // The cart's front and the enemy use the same lawn coordinate system.
    const running: number[] = [];
    state.carts.forEach((x, row) => {
      if (x === null) return;
      running.push(row);
      if (advanced) this.rescues[row].style.left = left(x);
    });
    const warning = state.nextWarning ? `第 ${state.nextWarning.row + 1} 路 · ${Math.ceil(state.nextWarning.secondsUntil)} 秒后来客`
      : state.openingRow !== undefined ? `目标 · 第 ${state.openingRow + 1} 路` : '';
    const alert = danger ? `第 ${danger.row + 1} 路${danger.covered ? '危险' : '缺射手'}` : '';
    const cleared = state.spawned - state.zombies.length;
    const rescueKey = `${state.rescues}|${running}`;
    const active = !suspended && state.phase === 'playing';
    const laneKey = `${state.phase}|${suspended}|${state.flagRow}|${state.nextWarning?.row}|${state.openingRow}`;
    const key = `${lesson}|${state.sun}|${state.ammo}|${state.ammoSpent}|${cleared}|${state.phase}|${warning}|${alert}|${rescueKey}|${laneKey}`;
    if (key === this.uiKey) return;
    this.uiKey = key;
    if (Number(this.sun.textContent) < state.sun) this.highlight(this.sun);
    setText(this.sun, String(state.sun));
    setText(this.ammo, String(state.ammo));
    if (this.earned !== state.shots) {
      this.earned = state.shots;
      this.highlight(this.ammo);
    }
    if (!lesson) {
      setText(this.wave, state.phase === 'ready' ? '准备防线' : `已清除 ${cleared} / ${state.totalZombies}`);
      const width = `${cleared / state.totalZombies * 100}%`;
      if (this.fill.style.width !== width) this.fill.style.width = width;
    }
    setText(this.warning, warning);
    if (this.danger.textContent !== alert) {
      this.danger.textContent = alert;
      this.lane.style.top = danger ? `${danger.row / state.rows * 100}%` : '100%';
    }

    if (rescueKey !== this.rescueKey) {
      this.rescueKey = rescueKey;
      this.rescues.forEach((element, row) => {
        const moving = state.carts[row] !== null;
        element.classList.toggle('running', moving);
        element.classList.toggle('used', !moving && !state.rescues[row]);
        const status = moving ? '正在救援' : state.rescues[row] ? '还有一次救援' : '救援已用完';
        element.setAttribute('title', `第 ${row + 1} 路${status}`);
      });
    }
    if (boosted.size) {
      for (const row of boosted) this.highlight(this.choices[row]);
      this.lastBoost = `${lanes([...boosted])}强化连射！`;
    } else if (!state.zombies.length) this.lastBoost = '';
    setText(this.event, running.length ? `${lanes(running)}小车出发！`
      : state.ammo ? '连射已准备，遇到来客自动发射'
      : this.lastBoost || '阳光自动收集 · 每路一次救援');

    if (laneKey === this.laneKey) return;
    this.laneKey = laneKey;
    this.board.classList.toggle('frozen', !active);
    this.board.classList.toggle('studying', suspended && state.phase === 'playing');
    this.choices.forEach((button, row) => {
      button.disabled = !active || (state.openingRow !== undefined && state.openingRow !== row);
      button.setAttribute('aria-pressed', String(state.flagRow === row));
      button.classList.toggle('warned', (state.nextWarning?.row ?? state.openingRow) === row);
    });
  }
}
