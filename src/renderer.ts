import { PLANT_RULES } from './battle.ts';
import type { Battle, BattleState, PlantKind, Zombie } from './battle.ts';

interface Sprite {
  element: HTMLElement;
  bar: HTMLElement | null;
  kind: string;
  x: number;
  hp?: number;
  biting: boolean;
  frame?: number;
  action?: { name: 'firing' | 'aiming'; start: number };
}
interface SunSprite { element: HTMLButtonElement; top: number }

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function lanes(rows: number[]): string {
  return `第 ${[...new Set(rows)].map(row => row + 1).join('、')} 路`;
}

// Each strip is one row. Percentages span the distance from first to last cell.
function pose(sprite: Sprite, frame: number, count: number): void {
  if (sprite.frame === frame) return;
  sprite.frame = frame;
  sprite.element.style.backgroundPositionX = `${frame / (count - 1) * 100}%`;
}

function zombiePose(z: Zombie, elapsed: number): number {
  // Hold the bite even if its victim disappeared during the same update.
  if (z.lastBite && (!z.targetId || z.targetId === z.lastBite.targetId)) {
    const age = elapsed - z.lastBite.at;
    if (age < .18) return 11;
    if (z.targetId && age < .6) return age < .4 ? 12 : 13;
  }
  if (z.targetId) return z.biteElapsed < 1 ? 8 : z.biteElapsed < 1.65 ? 9 : 10;
  // Sample from world position, so walking also slows down in retry mode.
  return Math.floor((6 - z.x) * 80 + z.row * 3) % 8;
}

/** Cache DOM references and only write values that have actually changed. */
export class BattleRenderer {
  private sprites = new Map<string, Sprite>();
  private suns = new Map<string, SunSprite>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private uiKey = '';
  private slotKey = '';
  private cardKey = '';
  private rescueKey = '';
  private lastShot = '';
  private spent = 0;
  private layer: HTMLElement;
  private sunLayer: HTMLElement;
  private board: HTMLElement;
  private sun: HTMLElement;
  private gather: HTMLButtonElement;
  private gatherHint: HTMLElement;
  private event: HTMLElement;
  private ammo: HTMLElement;
  private wave: HTMLElement;
  private fill: HTMLElement;
  private warning: HTMLElement;
  private danger: HTMLElement;
  private lane: HTMLElement;
  private shovel: HTMLElement;
  private rescues: HTMLElement[];
  private cards: Array<{ element: HTMLButtonElement; cooldown: HTMLElement | null }>;
  private slots: Array<{ element: HTMLElement; row: number; col: number }>;
  private document: Document;
  private image: (kind: string) => string;

  constructor(document: Document, image: (kind: string) => string) {
    this.document = document; this.image = image;
    const node = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
    this.layer = node('battle-entities'); this.sunLayer = node('sun-entities'); this.board = node('battle-board');
    this.sun = node('sun-count'); this.ammo = node('ammo-count'); this.wave = node('wave-label'); this.fill = node('wave-fill');
    this.gather = document.querySelector<HTMLButtonElement>('.gather-all')!;
    this.gatherHint = node('gather-hint'); this.event = node('battle-event');
    this.warning = node('enemy-warning'); this.shovel = document.querySelector('.shovel-card')!;
    this.danger = node('danger'); this.lane = node('danger-lane');
    this.rescues = [...document.querySelectorAll<HTMLElement>('.rescue')];
    this.cards = [...document.querySelectorAll<HTMLButtonElement>('.plant-card')].map(element => ({ element, cooldown: element.querySelector('.card-cooldown') }));
    this.slots = [...document.querySelectorAll<HTMLElement>('.plant-slot')].map(element => {
      const [row, col] = element.dataset.id!.split(',').map(Number);
      return { element, row, col };
    });
  }

  private later(action: () => void, delay: number): void {
    const timer = setTimeout(() => { this.timers.delete(timer); action(); }, delay);
    this.timers.add(timer);
  }

  dispose(): void {
    this.timers.forEach(clearTimeout);
    this.timers.clear(); this.sprites.clear(); this.suns.clear();
  }

  draw(state: BattleState, selected: PlantKind | 'shovel' | null, suspended = false, danger: Battle['danger'] = null): void {
    const alive = new Set<string>();
    let plantsChanged = false;
    const put = (id: string, kind: string, row: number, x: number, hp?: number, maxHp?: number, biting = false) => {
      alive.add(id);
      let sprite = this.sprites.get(id);
      if (!sprite) {
        const element = this.document.createElement('div');
        element.className = `entity ${kind === 'zombie' || kind === 'pea' ? kind : 'plant'}`;
        if (kind !== 'pea') {
          const art = kind === 'zombie' || kind === 'shooter' ? '<span class="pose"></span>' : this.image(kind);
          element.innerHTML = `${art}<span class="health-bar"><i></i></span>`;
        }
        element.style.top = `${(row + 0.5) / state.rows * 100}%`;
        this.layer.append(element);
        sprite = { element, bar: element.querySelector<HTMLElement>('.health-bar i'), kind, x: NaN, biting: false };
        this.sprites.set(id, sprite);
        plantsChanged ||= kind !== 'pea' && kind !== 'zombie';
      }
      const { element, bar } = sprite;
      if (sprite.x !== x) { element.style.left = `${(x + 0.5) / (state.cols + 1) * 100}%`; sprite.x = x; }
      if (sprite.biting !== biting) { element.classList.toggle('biting', biting); sprite.biting = biting; }
      if (hp !== undefined && hp !== sprite.hp) {
        if (bar && maxHp) bar.style.width = `${Math.max(0, hp) / maxHp * 100}%`;
        if (sprite.hp !== undefined && hp < sprite.hp) {
          element.classList.add('hit'); this.later(() => element.classList.remove('hit'), 250);
        }
        sprite.hp = hp;
      }
      return sprite;
    };
    for (const p of state.plants) {
      const sprite = put(p.id, p.kind, p.row, p.col, p.hp, PLANT_RULES[p.kind].hp);
      if (p.kind !== 'shooter') continue;
      const shot = this.spent !== state.ammoSpent && state.shooterActions.find(s => s.id === p.id);
      if (sprite.action && (shot || state.elapsed - sprite.action.start >= .3)) {
        sprite.element.classList.remove(sprite.action.name);
        sprite.action = undefined;
      }
      if (shot) {
        sprite.action = { name: shot.action, start: state.elapsed };
        sprite.element.classList.add(shot.action);
      }
      const age = sprite.action?.name === 'firing' ? state.elapsed - sprite.action.start : .3;
      pose(sprite, age < .075 ? 0 : age < .16 ? 1 : age < .24 ? 2 : 3, 4);
    }
    for (const z of state.zombies) {
      const frame = zombiePose(z, state.elapsed);
      pose(put(z.id, 'zombie', z.row, z.x, z.hp, 3, frame >= 8), frame, 14);
    }
    for (const p of state.projectiles) put(p.id, 'pea', p.row, p.x);
    for (const [id, { element, kind }] of this.sprites) if (!alive.has(id)) {
      if (kind === 'pea') element.remove();
      else { element.classList.add('departed'); this.later(() => element.remove(), 300); }
      plantsChanged ||= kind !== 'pea' && kind !== 'zombie';
      this.sprites.delete(id);
    }
    const sunIds = new Set<string>();
    for (const sun of state.suns) {
      sunIds.add(sun.id);
      let sprite = this.suns.get(sun.id);
      if (!sprite) {
        const element = this.document.createElement('button');
        element.className = 'collectible-sun'; element.dataset.action = 'collect-sun'; element.dataset.id = sun.id;
        element.setAttribute('aria-label', '收集 25 阳光'); element.innerHTML = this.image('sun');
        element.style.left = `${(sun.x + .5) / (state.cols + 1) * 100}%`;
        this.sunLayer.append(element); sprite = { element, top: NaN }; this.suns.set(sun.id, sprite);
      }
      const top = (sun.row + .5) / state.rows * 100 * (sun.fallDuration ? Math.min(1, sun.age / sun.fallDuration) : 1);
      if (sprite.top !== top) { sprite.element.style.top = `clamp(24px, ${top}%, calc(100% - 24px))`; sprite.top = top; }
    }
    for (const [id, sprite] of this.suns) if (!sunIds.has(id)) { sprite.element.remove(); this.suns.delete(id); }

    const cooldowns = Object.values(state.cardCooldowns).map(Math.ceil).join(',');
    const warning = state.nextWarning ? `第 ${state.nextWarning.row + 1} 路 · ${Math.ceil(state.nextWarning.secondsUntil)} 秒后来客` : '';
    const alert = danger ? `第 ${danger.row + 1} 路${danger.covered ? '危险' : '缺射手'}` : '';
    const cleared = state.spawned - state.zombies.length;
    const rescueKey = state.rescues.join(',');
    const cardKey = `${state.sun}|${selected}|${cooldowns}`;
    const key = `${cardKey}|${state.suns.length}|${state.ammo}|${state.ammoSpent}|${cleared}|${state.phase}|${suspended}|${warning}|${alert}|${rescueKey}`;
    if (key === this.uiKey && !plantsChanged) return;
    this.uiKey = key;
    const active = !suspended && state.phase === 'playing';
    setText(this.sun, String(state.sun));
    setText(this.gatherHint, state.suns.length ? `收取 ×${state.suns.length}` : '收取');
    const label = `已有 ${state.sun} 阳光，可收取 ${state.suns.length} 颗`;
    if (this.gather.getAttribute('aria-label') !== label) this.gather.setAttribute('aria-label', label);
    const disabled = !active || !state.suns.length;
    if (this.gather.disabled !== disabled) this.gather.disabled = disabled;
    setText(this.ammo, `${state.ammo} / 12`);
    setText(this.wave, state.phase === 'ready' ? '准备防线' : `已清除 ${cleared} / ${state.totalZombies}`);
    const width = `${cleared / state.totalZombies * 100}%`;
    if (this.fill.style.width !== width) this.fill.style.width = width;
    setText(this.warning, warning);
    if (this.danger.textContent !== alert) {
      this.danger.textContent = alert;
      this.lane.style.top = danger ? `${danger.row / state.rows * 100}%` : '100%';
    }
    this.board.classList.toggle('frozen', !active);

    if (this.spent !== state.ammoSpent || this.rescueKey !== rescueKey) {
      if (this.spent !== state.ammoSpent && state.firedRows.length) {
        const peas = state.shooterActions.filter(shot => shot.action === 'firing').length;
        this.lastShot = `${lanes(state.firedRows)}齐射 ${peas} 颗（本局 ${state.ammoSpent} 次）`;
      }
      this.spent = state.ammoSpent;
      const used = state.rescues.flatMap((available, row) => available ? [] : [row]);
      const rescue = used.length ? `${lanes(used)}已用救援` : '';
      if (rescue || this.lastShot) setText(this.event, [rescue, this.lastShot].filter(Boolean).join(' · '));
    }
    if (this.rescueKey !== rescueKey) {
      this.rescueKey = rescueKey;
      this.rescues.forEach((element, row) => {
        element.classList.toggle('used', !state.rescues[row]);
        element.setAttribute('title', `第 ${row + 1} 路${state.rescues[row] ? '还有一次救援' : '救援已用完'}`);
      });
    }
    if (this.cardKey !== cardKey) {
      this.cardKey = cardKey;
      this.drawCards(state, selected);
    }

    // A countdown tick or a shot must not rewrite 25 touch targets.
    const canPlant = active && selected !== null && selected !== 'shovel'
      && state.sun >= PLANT_RULES[selected].cost && state.cardCooldowns[selected] === 0;
    const removing = active && selected === 'shovel';
    const slotKey = `${canPlant}|${removing}|${state.nextWarning?.row}`;
    if (slotKey === this.slotKey && !plantsChanged) return;
    this.slotKey = slotKey;
    this.slots.forEach(({ element, row, col }) => {
      const occupied = state.plants.some(p => p.row === row && p.col === col);
      element.classList.toggle('occupied', occupied);
      element.classList.toggle('can-plant', canPlant && !occupied);
      element.classList.toggle('can-remove', removing && occupied);
      element.classList.toggle('warned', state.nextWarning?.row === row);
      const action = occupied ? removing ? '铲除' : '已有植物' : canPlant ? '可种植' : '空地';
      element.setAttribute('aria-label', `第${row + 1}路第${col + 1}格，${action}`);
    });
  }

  private drawCards(state: BattleState, selected: PlantKind | 'shovel' | null): void {
    this.cards.forEach(({ element, cooldown }) => {
      const kind = element.dataset.id as PlantKind;
      const seconds = Math.ceil(state.cardCooldowns[kind]);
      const missing = PLANT_RULES[kind].cost - state.sun;
      element.classList.toggle('selected', selected === kind);
      element.setAttribute('aria-pressed', String(selected === kind));
      element.classList.toggle('too-expensive', missing > 0);
      element.classList.toggle('cooling', seconds > 0);
      if (cooldown && !element.disabled) setText(cooldown, seconds ? `${seconds} 秒` : missing > 0 ? `差 ${missing}` : '');
    });
    this.shovel.classList.toggle('selected', selected === 'shovel');
    this.shovel.setAttribute('aria-pressed', String(selected === 'shovel'));
  }
}
