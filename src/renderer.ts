import { PLANT_RULES } from './battle.ts';
import type { BattleState, PlantKind } from './battle.ts';

interface Sprite {
  element: HTMLElement;
  bar: HTMLElement | null;
  kind: string;
  x: number;
  hp?: number;
  biting: boolean;
}
interface SunSprite { element: HTMLButtonElement; top: number }

/** Cache DOM references and only write values that have actually changed. */
export class BattleRenderer {
  private sprites = new Map<string, Sprite>();
  private suns = new Map<string, SunSprite>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private uiKey = '';
  private layer: HTMLElement;
  private sunLayer: HTMLElement;
  private board: HTMLElement;
  private sun: HTMLElement;
  private ammo: HTMLElement;
  private wave: HTMLElement;
  private fill: HTMLElement;
  private warning: HTMLElement;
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
    this.warning = node('enemy-warning'); this.shovel = document.querySelector('.shovel-card')!;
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

  draw(state: BattleState, selected: PlantKind | 'shovel' | null, suspended = false): void {
    const alive = new Set<string>();
    let plantsChanged = false;
    const put = (id: string, kind: string, row: number, x: number, hp?: number, maxHp?: number, biting = false) => {
      alive.add(id);
      let sprite = this.sprites.get(id);
      if (!sprite) {
        const element = this.document.createElement('div');
        element.className = `entity ${kind === 'zombie' ? 'zombie' : kind === 'pea' ? 'pea' : 'plant'}`;
        element.innerHTML = kind === 'pea' ? '' : `${this.image(kind)}<span class="health-bar"><i></i></span>`;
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
    };
    for (const p of state.plants) put(p.id, p.kind, p.row, p.col, p.hp, PLANT_RULES[p.kind].hp);
    for (const z of state.zombies) put(z.id, 'zombie', z.row, z.x, z.hp, 3, Boolean(z.targetId));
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
    const key = `${state.sun}|${state.ammo}|${state.spawned}|${state.phase}|${selected}|${suspended}|${cooldowns}|${warning}|${state.rescues.join(',')}`;
    if (key === this.uiKey && !plantsChanged) return;
    this.uiKey = key;
    this.sun.textContent = String(state.sun); this.ammo.textContent = `${state.ammo} / 12`;
    this.wave.textContent = state.phase === 'ready' ? '准备防线' : `来客 ${state.spawned} / ${state.totalZombies}`;
    this.fill.style.width = `${state.spawned / state.totalZombies * 100}%`;
    this.warning.textContent = warning;
    this.cards.forEach(({ element, cooldown }) => {
      const kind = element.dataset.id as PlantKind;
      const seconds = Math.ceil(state.cardCooldowns[kind]);
      element.classList.toggle('selected', selected === kind);
      element.classList.toggle('too-expensive', state.sun < PLANT_RULES[kind].cost);
      element.classList.toggle('cooling', seconds > 0);
      if (cooldown) cooldown.textContent = seconds ? `${seconds} 秒` : '';
    });
    this.shovel.classList.toggle('selected', selected === 'shovel');
    this.slots.forEach(({ element, row, col }) => {
      const occupied = state.plants.some(p => p.row === row && p.col === col);
      element.classList.toggle('occupied', occupied);
      element.classList.toggle('can-plant', selected !== null && selected !== 'shovel' && state.sun >= PLANT_RULES[selected].cost && state.cardCooldowns[selected] === 0);
      element.classList.toggle('can-remove', selected === 'shovel' && occupied);
      element.classList.toggle('warned', state.nextWarning?.row === row);
    });
    this.rescues.forEach((element, row) => {
      element.classList.toggle('used', !state.rescues[row]);
      element.setAttribute('title', `第 ${row + 1} 路${state.rescues[row] ? '还有一次救援' : '救援已用完'}`);
    });
    this.board.classList.toggle('frozen', suspended || state.phase !== 'playing');
  }
}
