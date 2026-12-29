import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Battle, PLANT_RULES } from '../../src/battle.ts';
import type { BattleOptions } from '../../src/battle.ts';
import { PHRASES, PhraseDeck } from '../../src/phrases.ts';
import { WORDS, LEVELS, LESSON_SIZE, OFFLINE_WORDS, THEMES, adventure } from '../../src/content.ts';
import type { Word } from '../../src/content.ts';
import * as questionModule from '../../src/questions.ts';
import type { Question, QuestionDeck } from '../../src/questions.ts';
import { BATTLE_ART, gardenFile } from '../../src/assets.ts';
import * as familyModule from '../../src/family.ts';
import * as progressModule from '../../src/progress.ts';
import type { Progress } from '../../src/progress.ts';

// Event contracts and DOM API-call accounting only: no browser layout, paint,
// native audio output, or browser CPU performance is simulated here.
const markup = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const templates = new Map([...markup.matchAll(/<template id="([^"]+)">([\s\S]*?)<\/template>/g)].map(match => [match[1], match[2]]));

export class DocumentStub {
  hidden = false;
  counts = { writes: 0, queries: 0, byWrite: {} as Record<string, number> };
  app = new ElementStub(this);
  ids = new Map<string, ElementStub>();
  actions = new Map<string, ElementStub>();
  elements: ElementStub[] = [];
  listeners = new Map<string, () => void>();
  constructor() { this.app.onMarkup = html => { this.ids.clear(); this.actions.clear(); this.elements = []; this.index(html, this.app); }; }
  resetCounts(): void { this.counts = { writes: 0, queries: 0, byWrite: {} }; }
  write(kind: string): void { this.counts.writes++; this.counts.byWrite[kind] = (this.counts.byWrite[kind] ?? 0) + 1; }
  index(html: string, parent: ElementStub): void {
    for (const old of parent.children) {
      this.elements = this.elements.filter(e => e !== old);
      if (old.attributes.id) this.ids.delete(old.attributes.id);
      if (this.actions.get(old.dataset.action) === old) this.actions.delete(old.dataset.action);
    }
    parent.children = [];
    for (const match of html.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi)) {
      const attributes: Record<string, string> = {};
      for (const attr of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[attr[1]] = attr[2] ?? '';
      if (!attributes.id && !attributes.class && !attributes['data-action']) continue;
      const element = new ElementStub(this);
      element.tagName = match[1]; element.attributes = attributes; element.parent = parent;
      element.inOverlay = parent.attributes.id === 'overlay-root' || parent.inOverlay;
      element.disabled = 'disabled' in attributes; element.className = attributes.class ?? '';
      for (const [key, value] of Object.entries(attributes)) if (key.startsWith('data-')) element.dataset[key.slice(5)] = value;
      element.onMarkup = value => this.index(value, element);
      if (attributes.id) this.ids.set(attributes.id, element);
      if (attributes['data-action']) this.actions.set(attributes['data-action'], element);
      parent.children.push(element); this.elements.push(element);
    }
  }
  querySelector(selector: string): ElementStub | null {
    this.counts.queries++;
    if (selector === '#app') return this.app;
    if (templates.has(selector.slice(1))) {
      const template = new ElementStub(this);
      template.innerHTML = templates.get(selector.slice(1))!;
      return template;
    }
    if (selector.startsWith('#')) return this.ids.get(selector.slice(1)) ?? null;
    return this.elements.find(e => e.matches(selector)) ?? null;
  }
  querySelectorAll(selector: string): ElementStub[] { this.counts.queries++; return this.elements.filter(e => selector.split(',').some(s => e.matches(s.trim()))); }
  createElement(tagName = 'div'): ElementStub { const element = new ElementStub(this); element.tagName = tagName; return element; }
  addEventListener(type: string, listener: () => void): void { this.listeners.set(type, listener); }
  click(action: string, id?: string): void {
    // A modal may temporarily shadow a page button with the same action.
    const button = id === undefined ? this.actions.get(action) ?? this.elements.findLast(e => e.matchesAction(action))
      : this.elements.find(e => e.matchesAction(action) && e.dataset.id === id);
    assert.ok(button, `Expected rendered ${action} ${id ?? ''} button`);
    this.app.listeners.get('click')!({ target: button });
  }
  visibility(hidden: boolean): void { this.hidden = hidden; this.listeners.get('visibilitychange')!(); }
}

export class ElementStub {
  attributes: Record<string, string> = {};
  dataset: Record<string, string>;
  style: Record<string, string>;
  disabled = false;
  inert = false;
  tagName = 'div';
  parent: ElementStub | null = null;
  children: ElementStub[] = [];
  inOverlay = false;
  removed = false;
  private markup = '';
  private text = '';
  private classes = new Set<string>();
  private bar: ElementStub | null = null;
  listeners = new Map<string, (event: { target: ElementStub }) => void>();
  onMarkup?: (html: string) => void;
  private document: DocumentStub;
  constructor(document: DocumentStub) {
    this.document = document;
    const counted = (prefix: string) => new Proxy({} as Record<string, string>, {
      set: (target, key: string, value: string) => { document.write(`${prefix}.${key}`); target[key] = value; return true; },
    });
    this.dataset = counted('dataset'); this.style = counted('style');
  }
  classList = {
    add: (name: string) => { this.document.write('classList.add'); this.classes.add(name); },
    remove: (name: string) => { this.document.write('classList.remove'); this.classes.delete(name); },
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, enabled: boolean) => { this.document.write('classList.toggle'); if (enabled) this.classes.add(name); else this.classes.delete(name); },
  };
  get className(): string { return [...this.classes].join(' '); }
  set className(value: string) { this.document.write('className'); this.classes = new Set(value.split(' ').filter(Boolean)); }
  get textContent(): string { return this.text; }
  set textContent(value: string) { this.document.write('textContent'); this.text = value; }
  get innerHTML(): string { return this.markup; }
  set innerHTML(value: string) { this.document.write('innerHTML'); this.markup = value; this.bar = value.includes('health-bar') ? new ElementStub(this.document) : null; this.onMarkup?.(value); }
  setAttribute(name: string, value: string): void { this.document.write('setAttribute'); this.attributes[name] = value; }
  getAttribute(name: string): string | null { return this.attributes[name] ?? null; }
  matchesAction(action: string): boolean { return !this.removed && this.dataset.action === action; }
  matches(selector: string): boolean { return !this.removed && (selector.startsWith('.') ? this.classes.has(selector.slice(1)) : selector === this.tagName); }
  closest(selector: string): ElementStub | null { return selector === '[data-action]' ? this : selector === '.overlay-backdrop' && this.inOverlay ? this : null; }
  querySelector(selector: string): ElementStub | null {
    this.document.counts.queries++;
    return selector === '.health-bar i' ? this.bar : this.children.find(e => e.matches(selector)) ?? null;
  }
  append(element: ElementStub): void {
    this.document.write('append'); element.parent = this; this.children.push(element);
    this.document.elements.push(element);
  }
  remove(): void { this.document.write('remove'); this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(e => e !== this); }
  focus(): void {}
  addEventListener(type: string, listener: (event: { target: ElementStub }) => void): void { this.listeners.set(type, listener); }
}

export class ControlledAudio {
  sfx = true;
  spoken: string[] = [];
  prepared: string[][] = [];
  unlockGate: Promise<void> | null = null;
  prepareGate: Promise<void> | null = null;
  private pending: { resolve: (completed: boolean) => void; reject: (error: Error) => void } | null = null;
  async unlock(): Promise<void> { await this.unlockGate; }
  async prepare(words: Word[]): Promise<void> { this.prepared.push(words.map(w => w.id)); await this.prepareGate; }
  effect(): void {}
  say(word: Word): Promise<boolean> {
    this.stop(); this.spoken.push(word.id);
    return new Promise((resolve, reject) => { this.pending = { resolve, reject }; });
  }
  stop(): void { const pending = this.pending; this.pending = null; pending?.resolve(false); }
  finish(): void { assert.ok(this.pending, 'Expected active pronunciation'); const pending = this.pending; this.pending = null; pending.resolve(true); }
  fail(): void { assert.ok(this.pending, 'Expected active pronunciation'); const pending = this.pending; this.pending = null; pending.reject(new Error('Test playback failure')); }
}

interface MainState {
  view: string; learnReady: boolean; learnIndex: number; audioPlaying: boolean; questionReady: boolean;
  battle: Battle | null; question: Question | null; progress: Progress;
  pauseReasons: Set<string>; mistakeDelayDone: boolean; mistakeAudioDone: boolean;
  battleSuspended: boolean; deck: QuestionDeck | null;
}
interface MainHarness {
  audio: ControlledAudio;
  openLevel(id: number, review?: boolean, slow?: boolean): Promise<void>; begin(): void; answer(id: string): Promise<void>;
  pause(reason?: string): void; resume(): Promise<void>; frame(now: number): void; drawBattle(): void; home(): void;
  continueMistake(): void;
  state(): MainState;
}

const readSource = (name: string) => readFileSync(new URL(`../../src/${name}.ts`, import.meta.url), 'utf8');
const strip = (source: string) => stripTypeScriptTypes(source.replace(/^import[^\n]*\n/gm, '').replace(/^export /gm, '').replaceAll('import.meta.env.MODE', "'p1'").replace('import.meta.env.BASE_URL', "'./'"));
export const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

export function createHarness(mainSource = readSource('main'), initialProgress?: Progress, battleSeed?: number) {
  const document = new DocumentStub();
  const navigator = { onLine: true };
  const session = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => session.get(k), setItem: (k: string, v: string) => session.set(k, v) };
  const initial = initialProgress ?? progressModule.freshProgress();
  if (!initialProgress) initial.tutorialDone = true;
  const saved = new Map([[progressModule.STORAGE_KEY, JSON.stringify(initial)]]);
  const images = { gate: null as Promise<void> | null, calls: [] as string[][] };
  const defenseLoader = { gate: null as Promise<void> | null };
  let storageWrites = 0;
  const localStorage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { storageWrites++; saved.set(key, value); } };
  let now = 0; let serial = 0;
  const raf = new Map<number, (now: number) => void>();
  const timers = new Map<number, { at: number; action: () => void }>();
  const windowListeners = new Map<string, (event: Record<string, unknown>) => void>();
  const window = {
    innerWidth: 1024, innerHeight: 600, scrollY: 0,
    scrollTo(_x: number, y: number) { this.scrollY = y; },
    location: { reload: () => {} },
    addEventListener: (type: string, callback: (event: Record<string, unknown>) => void) => windowListeners.set(type, callback),
  };
  const HarnessBattle = battleSeed === undefined ? Battle : class extends Battle {
    constructor(options: BattleOptions) { super({ ...options, seed: battleSeed }); }
  };
  const api = runInNewContext(`${strip(readSource('settings'))}\n${strip(readSource('renderer'))}\n${strip(mainSource).replace("await import('./defense.ts')", "await loadDefense(BattleRenderer)")}\n({ audio, openLevel, begin, answer, pause, resume, frame, drawBattle, home, continueMistake,
    state: () => ({ view, learnReady, learnIndex, audioPlaying, questionReady, battle, question, progress,
      pauseReasons, mistakeDelayDone, mistakeAudioDone, battleSuspended, deck }) })`, {
    ...progressModule, ...familyModule, navigator, sessionStorage, PHRASES, PhraseDeck, adventure, BATTLE_ART, gardenFile, WORDS, LEVELS, LESSON_SIZE, OFFLINE_WORDS, THEMES, Battle: HarnessBattle, PLANT_RULES, ...questionModule,
    loadDefense: async (BattleRenderer: unknown) => {
      await defenseLoader.gate;
      return { Battle: HarnessBattle, PLANT_RULES, BattleRenderer };
    },
    preloadImages: (urls: string[]) => { images.calls.push(urls); return images.gate ?? Promise.resolve(); },
    AudioBus: ControlledAudio, document, localStorage, HTMLButtonElement: ElementStub, window,
    performance: { now: () => now },
    requestAnimationFrame: (callback: (now: number) => void) => { raf.set(++serial, callback); return serial; },
    cancelAnimationFrame: (id: number) => raf.delete(id),
    setTimeout: (action: () => void, delay: number) => { timers.set(++serial, { at: now + delay, action }); return serial; },
    clearTimeout: (id: number) => timers.delete(id),
  }, { filename: 'main-lifecycle-test.js' }) as MainHarness;
  const frames = (count: number, milliseconds = 100) => {
    for (let i = 0; i < count; i++) {
      now += milliseconds;
      for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.action(); }
      const pending = [...raf.values()]; raf.clear(); pending.forEach(callback => callback(now));
    }
  };
  const prepareBattle = async (id = 1) => {
    await api.openLevel(id);
    for (let i = 0; i < LESSON_SIZE && api.state().view === 'learn'; i++) { api.audio.finish(); await flush(); document.click('learn-next'); await flush(); }
    assert.equal(api.state().view, 'battle');
  };
  const waitForQuestion = () => {
    for (let i = 0; i < 350 && (!api.state().question || api.state().question!.answered); i++) frames(1);
    assert.equal(api.state().question?.answered, false, 'Expected a question during battle');
  };
  const startBattle = async (id = 1) => {
    await prepareBattle(id); api.begin();
    waitForQuestion();
    api.audio.finish(); await flush();
    assert.equal(api.state().questionReady, true);
  };
  const dispatch = (type: string, event: Record<string, unknown> = {}) => windowListeners.get(type)?.(event);
  return { api, document, saved, localStorage, sessionStorage, navigator, images, defenseLoader, window, dispatch, raf, timers, frames, prepareBattle, startBattle, waitForQuestion, storageWrites: () => storageWrites };
}
