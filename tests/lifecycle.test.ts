import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Battle, PLANT_RULES } from '../src/battle.ts';
import { WORDS, LEVELS } from '../src/content.ts';
import type { Word } from '../src/content.ts';
import { QuestionDeck, eligibleReviewWords } from '../src/questions.ts';
import type { Question } from '../src/questions.ts';
import * as progressModule from '../src/progress.ts';
import type { Progress } from '../src/progress.ts';

// These substitutes cover event/lifecycle contracts only. They do not emulate
// browser layout, AudioContext, or sound output; those need separate checks.
class ElementStub {
  attributes: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  disabled = false;
  className = '';
  textContent = '';
  private markup = '';
  private classes = new Set<string>();
  listeners = new Map<string, (event: { target: ElementStub }) => void>();
  onMarkup?: (html: string) => void;
  classList = {
    add: (name: string) => { this.classes.add(name); },
    remove: (name: string) => { this.classes.delete(name); },
    contains: (name: string) => this.classes.has(name) || this.className.split(' ').includes(name),
    toggle: (name: string, enabled: boolean) => { if (enabled) this.classes.add(name); else this.classes.delete(name); },
  };
  get innerHTML(): string { return this.markup; }
  set innerHTML(value: string) { this.markup = value; this.onMarkup?.(value); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  getAttribute(name: string): string | null { return this.attributes[name] ?? null; }
  closest(): ElementStub { return this; }
  querySelector(): null { return null; }
  append(_element: ElementStub): void { /* Rendered entities are outside these assertions. */ }
  remove(): void { /* Visual transition cleanup does not drive game state. */ }
  addEventListener(type: string, listener: (event: { target: ElementStub }) => void): void { this.listeners.set(type, listener); }
}

class DocumentStub {
  hidden = false;
  app = new ElementStub();
  ids = new Map<string, ElementStub>();
  actions = new Map<string, ElementStub>();
  listeners = new Map<string, () => void>();
  constructor() {
    // Only index IDs and action buttons, preserving rendered disabled/ARIA attributes.
    this.app.onMarkup = html => {
      this.ids.clear(); this.actions.clear();
      for (const match of html.matchAll(/<[a-z][\w-]*\b([^>]*)>/gi)) {
        const attributes: Record<string, string> = {};
        for (const attr of match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[attr[1]] = attr[2] ?? '';
        if (!attributes.id && !attributes['data-action']) continue;
        const element = new ElementStub();
        element.attributes = attributes;
        element.disabled = 'disabled' in attributes;
        element.className = attributes.class ?? '';
        for (const [key, value] of Object.entries(attributes)) if (key.startsWith('data-')) element.dataset[key.slice(5)] = value;
        if (attributes.id) this.ids.set(attributes.id, element);
        if (attributes['data-action']) this.actions.set(attributes['data-action'], element);
      }
    };
  }
  querySelector(selector: string): ElementStub | null {
    if (selector === '#app') return this.app;
    if (selector.startsWith('#')) return this.ids.get(selector.slice(1)) ?? null;
    if (selector === '.overlay-backdrop') {
      const overlay = this.ids.get('overlay-root');
      return overlay?.innerHTML.includes('overlay-backdrop') ? overlay : null;
    }
    return null;
  }
  querySelectorAll(): ElementStub[] { return []; }
  createElement(): ElementStub { return new ElementStub(); }
  addEventListener(type: string, listener: () => void): void { this.listeners.set(type, listener); }
  click(action: string): void {
    const button = this.actions.get(action);
    assert.ok(button, `Expected rendered ${action} button`);
    this.app.listeners.get('click')!({ target: button });
  }
  visibility(hidden: boolean): void { this.hidden = hidden; this.listeners.get('visibilitychange')!(); }
}

class ControlledAudio {
  sfx = true;
  spoken: string[] = [];
  private pending: { resolve: (completed: boolean) => void; reject: (error: Error) => void } | null = null;
  async unlock(): Promise<void> {}
  async prepare(): Promise<void> {}
  effect(): void {}
  say(word: Word): Promise<boolean> {
    this.stop();
    this.spoken.push(word.id);
    return new Promise((resolve, reject) => { this.pending = { resolve, reject }; });
  }
  stop(): void { const pending = this.pending; this.pending = null; pending?.resolve(false); }
  finish(): void { assert.ok(this.pending, 'Expected active pronunciation'); const pending = this.pending; this.pending = null; pending.resolve(true); }
  fail(): void { assert.ok(this.pending, 'Expected active pronunciation'); const pending = this.pending; this.pending = null; pending.reject(new Error('Test playback failure')); }
}

interface MainState {
  view: string;
  learnReady: boolean;
  learnIndex: number;
  audioPlaying: boolean;
  questionReady: boolean;
  battle: Battle | null;
  question: Question | null;
  progress: Progress;
}
interface MainHarness {
  audio: ControlledAudio;
  openLevel(id: number): Promise<void>;
  begin(): void;
  answer(id: string): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  frame(now: number): void;
  state(): MainState;
}

const source = stripTypeScriptTypes(readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  .replace(/^import[^\n]*\n/gm, '').replace('import.meta.env.BASE_URL', "'./'"));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function createHarness() {
  const document = new DocumentStub();
  const initial = progressModule.freshProgress();
  initial.tutorialDone = true;
  const saved = new Map([[progressModule.STORAGE_KEY, JSON.stringify(initial)]]);
  const localStorage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } };
  const api = runInNewContext(`${source}\n({ audio, openLevel, begin, answer, pause, resume, frame,
    state: () => ({ view, learnReady, learnIndex, audioPlaying, questionReady, battle, question, progress }) })`, {
    ...progressModule, WORDS, LEVELS, Battle, PLANT_RULES, QuestionDeck, eligibleReviewWords,
    AudioBus: ControlledAudio, document, localStorage, HTMLButtonElement: ElementStub,
    window: { innerWidth: 1024, innerHeight: 600, addEventListener: () => {} },
    performance: { now: () => 0 }, requestAnimationFrame: () => {}, setTimeout: () => 0,
  }, { filename: 'main-lifecycle-test.js' }) as MainHarness;
  let now = 0;
  const frames = (count: number) => { for (let i = 0; i < count; i++) api.frame(now += 100); };
  const startBattle = async () => {
    await api.openLevel(1);
    for (let i = 0; i < 5; i++) {
      api.audio.finish(); await flush();
      document.click('learn-next'); await flush();
    }
    assert.equal(api.state().view, 'battle');
    api.begin(); api.audio.finish(); await flush();
    assert.equal(api.state().questionReady, true);
  };
  return { api, document, saved, frames, startBattle };
}

test('backgrounding an unfinished lesson does not unlock Next until a complete replay', async () => {
  const { api, document } = createHarness();
  await api.openLevel(1);
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  document.visibility(true); await flush();
  assert.equal(api.state().learnReady, false);
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  document.visibility(false);
  document.click('learn-next');
  assert.equal(api.state().learnIndex, 0);
  document.click('learn-audio'); await flush();
  assert.equal(document.ids.get('learn-next')!.disabled, true);
  api.audio.finish(); await flush();
  assert.equal(document.ids.get('learn-next')!.disabled, false);
  document.click('learn-next');
  assert.equal(api.state().learnIndex, 1);
});

test('resuming an accepted answer replays feedback without another shot or score', async () => {
  const { api, frames, startBattle } = createHarness();
  await startBattle();
  const word = api.state().question!.word.id;
  const answering = api.answer(word);
  const recorded = structuredClone(api.state().progress.stats);
  api.pause(); await answering;
  assert.equal(api.state().battle!.state.phase, 'paused');
  const playedBefore = api.audio.spoken.length;
  const resuming = api.resume(); await flush();
  assert.equal(api.audio.spoken.length, playedBefore + 1);
  assert.equal(api.audio.spoken.at(-1), word);
  frames(30);
  assert.equal(api.state().question!.word.id, word, 'Wait for resumed feedback before choosing another question');
  assert.equal(api.state().battle!.state.shots, 1);
  assert.deepEqual(structuredClone(api.state().progress.stats), recorded);
  api.audio.finish(); await resuming;
  assert.equal(api.state().audioPlaying, false);
  assert.equal(api.state().questionReady, false, 'An accepted answer must not become answerable again');
});

test('feedback playback failure actually retries audio when the answer is already accepted', async () => {
  const { api, document, startBattle } = createHarness();
  await startBattle();
  const word = api.state().question!.word.id;
  const answering = api.answer(word);
  api.audio.fail(); await answering;
  assert.equal(api.state().battle!.state.phase, 'paused');
  assert.match(document.ids.get('overlay-root')!.innerHTML, /重试声音并继续/);
  const playedBefore = api.audio.spoken.length;
  const resuming = api.resume(); await flush();
  assert.equal(api.audio.spoken.length, playedBefore + 1);
  assert.equal(api.audio.spoken.at(-1), word);
  api.audio.finish(); await resuming;
  assert.equal(api.state().battle!.state.phase, 'playing');
  assert.equal(api.state().battle!.state.shots, 1);
  assert.equal(api.state().progress.stats[word].attempts, 1);
});

test('backgrounding the final kill waits for resumed feedback and then completes the level', async () => {
  const { api, document, frames, startBattle } = createHarness();
  await startBattle();
  for (let answer = 0; answer < 11; answer++) {
    const question = api.state().question!;
    const answering = api.answer(question.word.id);
    api.audio.finish(); await answering;
    for (let frame = 0; frame < 80 && api.state().question?.id === question.id; frame++) frames(1);
    assert.notEqual(api.state().question?.id, question.id, 'The next wave/question must appear');
    api.audio.finish(); await flush();
  }
  const answering = api.answer(api.state().question!.word.id);
  frames(20);
  assert.equal(api.state().battle!.state.phase, 'won');
  assert.equal(api.state().view, 'battle', 'Victory must wait for the last pronunciation');
  document.visibility(true); await answering;
  frames(40);
  assert.equal(api.state().view, 'battle', 'Hidden-page cancellation is not completed feedback');
  assert.equal(api.state().progress.completed.length, 0);
  document.visibility(false);
  const resuming = api.resume(); await flush();
  frames(20);
  assert.equal(api.state().view, 'battle');
  api.audio.finish(); await resuming;
  frames(20);
  assert.equal(api.state().view, 'result');
  assert.equal(api.state().battle!.state.shots, 12);
  assert.equal(api.state().progress.completed.join(','), '1');
});

test('sound preference updates the learning-page button and saved value immediately', async () => {
  const { api, document, saved } = createHarness();
  await api.openLevel(1);
  const button = document.actions.get('sound')!;
  assert.equal(button.getAttribute('aria-label'), '关闭游戏音效');
  document.click('sound');
  assert.equal(button.getAttribute('aria-label'), '开启游戏音效');
  assert.match(button.innerHTML, /muted-mark/);
  assert.equal(JSON.parse(saved.get(progressModule.STORAGE_KEY)!).sfx, false);
  assert.equal(api.audio.sfx, false);
  assert.equal(api.state().view, 'learn');
  document.click('sound');
  assert.equal(button.getAttribute('aria-label'), '关闭游戏音效');
  assert.doesNotMatch(button.innerHTML, /muted-mark/);
  assert.equal(JSON.parse(saved.get(progressModule.STORAGE_KEY)!).sfx, true);
  api.audio.finish(); await flush();
  assert.equal(api.state().learnReady, true, 'Changing effects must not interrupt the word pronunciation');
});
