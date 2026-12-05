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

/** Cache DOM references and only write values that have actually changed. */
export class BattleRenderer {
  private sprites = new Map<string, Sprite>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private uiKey = '';
  private layer: HTMLElement;
  private board: HTMLElement;
  private sun: HTMLElement;
  private wave: HTMLElement;
  private fill: HTMLElement;
  private cards: HTMLButtonElement[];
  private slots: Array<{ element: HTMLElement; row: number; col: number }>;
  private document: Document;
  private image: (kind: string) => string;

  constructor(document: Document, image: (kind: string) => string) {
    this.document = document; this.image = image;
    const node = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
    this.layer = node('battle-entities'); this.board = node('battle-board');
    this.sun = node('sun-count'); this.wave = node('wave-label'); this.fill = node('wave-fill');
    this.cards = [...document.querySelectorAll<HTMLButtonElement>('.plant-card')];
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
    this.timers.clear(); this.sprites.clear();
  }

  draw(state: BattleState, selected: PlantKind | null, suspended = false): void {
    const alive = new Set<string>();
    let plantsChanged = false;
    const put = (id: string, kind: string, row: number, x: number, hp?: number, maxHp?: number, biting = false) => {
      alive.add(id);
      let sprite = this.sprites.get(id);
      if (!sprite) {
        const element = this.document.createElement('div');
        element.className = `entity ${kind === 'zombie' ? 'zombie' : kind === 'pea' ? 'pea' : 'plant'}`;
        element.innerHTML = kind === 'pea' ? '' : `${this.image(kind)}<span class="health-bar"><i></i></span>`;
        element.style.top = `${(row + 0.5) / 3 * 100}%`;
        this.layer.append(element);
        sprite = { element, bar: element.querySelector<HTMLElement>('.health-bar i'), kind, x: NaN, biting: false };
        this.sprites.set(id, sprite);
        plantsChanged ||= kind !== 'pea' && kind !== 'zombie';
      }
      const { element, bar } = sprite;
      if (sprite.x !== x) { element.style.left = `${(x + 0.5) / 6 * 100}%`; sprite.x = x; }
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

    const key = `${state.sun}|${state.wave}|${state.phase}|${selected}|${suspended}`;
    if (key === this.uiKey && !plantsChanged) return;
    this.uiKey = key;
    this.sun.textContent = String(state.sun);
    this.wave.textContent = state.phase === 'ready' ? '准备防线' : `第 ${state.wave} / ${state.totalWaves} 波`;
    this.fill.style.width = `${state.wave / state.totalWaves * 100}%`;
    this.cards.forEach(button => {
      const kind = button.dataset.id as PlantKind;
      button.classList.toggle('selected', selected === kind);
      button.classList.toggle('too-expensive', state.sun < PLANT_RULES[kind].cost);
    });
    this.slots.forEach(({ element, row, col }) => {
      element.classList.toggle('occupied', state.plants.some(p => p.row === row && p.col === col));
      element.classList.toggle('can-plant', selected !== null && state.sun >= PLANT_RULES[selected].cost);
    });
    this.board.classList.toggle('frozen', suspended || state.phase !== 'playing');
  }
}
