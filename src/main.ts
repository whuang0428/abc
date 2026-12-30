import './style.css';
import './board.css';
import './study.css';
import './garden.css';
import './chapters.css';
import './family.css';
import { profileStorage } from './family.ts';
import { chooseBackup, download, prepareOffline, template } from './settings.ts';
import { PHRASES, PhraseDeck } from './phrases.ts';
import { WORDS, LEVELS, LESSON_SIZE, OFFLINE_WORDS, THEMES, adventure } from './content.ts';
import type { Word, Level } from './content.ts';
import type { Battle } from './battle.ts';
import { AudioBus } from './audio.ts';
import type { BattleRenderer } from './renderer.ts';
import { BATTLE_ART, gardenFile, preloadImages } from './assets.ts';
import { QuestionDeck, selectLessonWords, selectReviewWords, eligibleReviewWords, selectDailyWords, selectErrorWords, focusLists, mistakes } from './questions.ts';
import type { Question } from './questions.ts';
import { freshProgress, currentCycle, levelsFor, carriedReviews, lessonTargets, loadProgress, saveProgress, markSeen, recordFirstChoice, recordLessonWord, growthStage, studySummary, trendSummary, beginChoice, markExposure, firstChoiceSummary } from './progress.ts';
import type { Progress, PracticeMode } from './progress.ts';

const app = document.querySelector<HTMLDivElement>('#app')!;
const base = import.meta.env.BASE_URL;
const previewPhrases = import.meta.env.MODE === 'p1';
const byId = new Map(WORDS.map(w => [w.id, w]));
const audio = new AudioBus();
let progress: Progress = freshProgress();
let storageStatus: 'ok' | 'corrupt' | 'unavailable' | 'conflict' = 'ok';
const ids = new Set(byId.keys());
const selection = 'word-garden:slot';
let slot: 1 | 2 = 1;
let storage: ReturnType<typeof profileStorage>;
let restore: (() => boolean) | undefined;
let offline = !navigator.onLine;
const available = () => offline ? OFFLINE_WORDS : WORDS;

function readProfile(): void {
  try {
    storage = profileStorage(localStorage, slot);
    ({ progress, status: storageStatus } = loadProgress(storage, ids));
  } catch { progress = freshProgress(); storageStatus = 'unavailable'; }
  audio.sfx = progress.sfx;
}
try { if (sessionStorage.getItem(selection) === '2') slot = 2; } catch { /* Private mode */ }
readProfile();

type View = 'family' | 'home' | 'learn' | 'battle' | 'practice' | 'collection' | 'parent' | 'result';
let view: View = 'home';
let currentLevel: Level = LEVELS[0];
let currentWords: Word[] = [];
let lessonWords: Word[] = [];
let learnIndex = 0;
let learnReady = false;
let battle: Battle | null = null;
let runMode: Parameters<typeof adventure>[1] = 'full';
let deck: QuestionDeck | PhraseDeck | null = null;
let question: Question | null = null;
let choice: ReturnType<typeof beginChoice> | undefined;
let practiceMode: PracticeMode | 'phrase' = 'mixed';
let showLabels = false;
let cardsReady = false;
let promptPlayed = false;
let exposureObserver: IntersectionObserver | undefined;
let audioPlaying = false;
let questionReady = false;
let feedbackRemaining = 0;
let token = 0;
let reviewMode = false;
let slowMode = false;
let guiding = false;
let lastTip = '';
let collectionTheme = 'all';
let savedSeconds = 0;
let assetsReady = false;
let battleSuspended = false;
type PauseReason = 'manual' | 'background' | 'portrait' | 'feedback' | 'resource' | 'storage';
const pauseReasons = new Set<PauseReason>();
let mistakeTimer: ReturnType<typeof setTimeout> | null = null;
let mistakeDelayDone = false;
let mistakeAudioDone = false;

function clearMistakeTimer(): void {
  if (mistakeTimer !== null) clearTimeout(mistakeTimer);
  mistakeTimer = null;
}
function syncPause(): void {
  battleSuspended = pauseReasons.size > 0;
  battle?.setPaused(battleSuspended);
  if (battleSuspended) stopLoop();
  drawBattle();
}
type FocusGroup = { words: Word[]; spaced: boolean };
function newSession(focus?: FocusGroup) {
  return { supplement: false, focus, unlocked: false, first: 0, questions: 0, total: 0, words: new Set<string>(), stars: new Set<string>() };
}
let session = newSession();
let defense: typeof import('./defense.ts');
let renderer: BattleRenderer | null = null;

const asset = (name: string) => base + gardenFile(name);
const picture = (word: Word) => `${base}${word.image}`;
const image = (name: string, cls = '', alt = '') => `<img class="painting ${cls}" src="${asset(name)}" alt="${alt}" draggable="false">`;
const wordImage = (word: Word, cls = '', alt = '单词图片') => PHRASES.includes(word)
  ? `<span class="scene" style="background-image:url('${picture(word)}');--x:${PHRASES.indexOf(word) % 3 * 50}%;--y:${PHRASES.indexOf(word) < 3 ? 0 : 100}%" aria-hidden="true"></span>`
  : `<img class="pixel ${cls}" src="${picture(word)}" loading="lazy" alt="${alt}" draggable="false">`;
const soundIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4zM17 8c3 2 3 6 0 8M19 4c6 4 6 12 0 16"/></svg>';
const themeNames = THEMES;

// Pin scenery to the lesson, even while an old word is being reviewed.
// CSS paints optional ornaments over the base garden, without blocking play.
function scenery(): string {
  return `data-garden="${reviewMode || !currentLevel.wordIds.length ? 'base' : currentLevel.theme}"`;
}

function persist(): void {
  if (storageStatus !== 'ok') return;
  try { if (!saveProgress(storage, progress)) storageStatus = 'unavailable'; }
  catch { storageStatus = 'unavailable'; }
  const warning = document.querySelector('#save-warning');
  if (warning) warning.textContent = saveMessage();
}

function saveMessage(): string {
  return storageStatus === 'conflict' ? '另一页面已更新记录。请刷新此页载入最新进度，本页已停止保存，避免覆盖。' :
    storageStatus === 'corrupt' ? '原存档无法读取，已保留。本次为临时游玩，进度不会覆盖原记录。' :
    storageStatus === 'unavailable' ? '浏览器暂时无法保存，本次进度只在当前页面保留。' : '';
}

function header(back = false): string {
  return template('site-header', {
    flower: image('sunflower'), seed: image('seed'), seen: progress.seen.length, total: WORDS.length,
    back: back ? '<button class="nav-button" data-action="home">返回花园</button>' : `<button class="nav-button" data-action="family">档案 ${slot} · 换人</button>`,
    collection: view === 'collection' ? 'active' : '', parent: view === 'parent' ? 'active' : '',
    toggle: progress.sfx ? '关闭' : '开启', sound: soundIcon + (progress.sfx ? '' : '<i class="muted-mark"></i>'),
  });
}

function footer(): string {
  return template('site-footer', { seed: image('seed'), warning: saveMessage() });
}

function expose(ids: string[]): void {
  // A phrase can cue an already learned word, but can never give it credit.
  if (practiceMode === 'phrase') ids = ids.flatMap(id => PHRASES.find(p => p.id === id)?.english.split(' ') ?? id);
  if (markExposure(progress, ids)) persist();
}

const studyCards = '.table-word, .dictionary-card, .word-chip, .phrase-chip, .focus-word, .history-word';

// Re-check on return and exit: a card can stay visible across midnight
// without moving far enough to trigger another intersection callback.
function exposeVisible(): void {
  if (view === 'learn' && currentWords[learnIndex]) expose([currentWords[learnIndex].id]);
  if (question && (view === 'practice' || view === 'battle')) {
    if ((choice || practiceMode === 'phrase') && showLabels) expose(question.options.map(w => w.id));
    else if (practiceMode !== 'phrase' || promptPlayed) expose(question.selectedId ? [question.word.id, question.selectedId] : [question.word.id]);
  }
  if (view !== 'collection' && view !== 'parent' && view !== 'result') return;
  const visible: string[] = [];
  for (const card of document.querySelectorAll<HTMLElement>(studyCards)) {
    if (!card.dataset.id || card.closest('details:not([open])')) continue;
    const rect = card.getBoundingClientRect?.();
    // Scrollable lists can clip rows that are inside the viewport.
    if (card.dataset.action === 'focus' || card.classList.contains('history-word')) {
      const list = card.parentElement?.getBoundingClientRect();
      if (!list || !rect || rect.bottom <= list.top || rect.top >= list.bottom) continue;
    }
    if (!rect || (rect.bottom > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth && rect.right > 0)) visible.push(card.dataset.id);
  }
  expose(visible);
}

// A long dictionary may contain many words the child never scrolled to.
function watchCards(): void {
  if (typeof IntersectionObserver === 'undefined') return exposeVisible();
  const cards = document.querySelectorAll<HTMLElement>(studyCards);
  const page = token;
  exposureObserver = new IntersectionObserver(entries => {
    if (token === page && !document.hidden) expose(entries.filter(e => e.isIntersecting).map(e => (e.target as HTMLElement).dataset.id!));
  });
  for (const card of cards) if (card.dataset.id) exposureObserver.observe(card);
}

function leave(): void {
  restore = undefined;
  exposeVisible();
  exposureObserver?.disconnect();
  choice = undefined;
  // A lesson opened from the bottom of the garden list starts at its own header.
  window.scrollTo(0, 0);
  stopLoop();
  clearMistakeTimer();
  token++;
  audio.stop();
  if (battle?.state.phase === 'playing') battle.setPaused(true);
  persist();
  question = null; deck = null; questionReady = false;
  battle = null; pauseReasons.clear(); battleSuspended = false;
  audioPlaying = false;
  renderer?.dispose(); renderer = null;
}

const chapters = Object.keys(THEMES);
function leafCount(): number {
  return progress.leaves?.length ?? 0;
}

// A completed review lights at most one leaf per chapter, including mixed groups.
function lightLeaves(): string {
  const before = leafCount();
  const leaves = new Set(progress.leaves);
  for (const id of session.words) leaves.add(chapters.indexOf(byId.get(id)!.theme) + 1);
  if (before === leaves.size) return '';
  progress.leaves = [...leaves];
  persist();
  return `<p class="leaf-note">点亮了 ${leaves.size - before} 片金叶！已收集 ${leaves.size} / 12</p>`;
}

function chapterMap(course: Level[], next?: Level): string {
  return chapters.map((theme, index) => {
    const levels = course.filter(l => l.theme === theme && (!offline || l.id <= 2));
    if (!levels.length) return '';
    const gold = progress.leaves?.includes(index + 1);
    return `<article class="chapter ${next?.theme === theme ? 'current' : ''}">
      <h3>${image(theme)}<span>第 ${index + 1} 章<b>${THEMES[levels[0].theme]}</b></span>
        <i class="leaf ${gold ? 'gold' : ''}">${gold ? '金叶' : '待点亮'}</i></h3>
      ${levels.map(level => {
        const done = progress.completed.includes(level.id);
        const current = next === level;
        return `<button data-action="level" data-id="${level.id}" ${done ? '' : current ? 'aria-current="step"' : 'disabled'}>
          <b>${level.id}</b>${level.title}<span>${done ? '✓ 已完成' : current ? '出发 →' : '未开启'}</span></button>`;
      }).join('')}</article>`;
  }).join('');
}

function home(): void {
  leave(); view = 'home';
  const course = levelsFor(progress);
  const next = course.find(l => !progress.completed.includes(l.id));
  const offlineDone = offline && progress.completed.includes(2);
  const practiceSize = Math.min(5, eligibleReviewWords(available(), progress).length);
  const pending = progress.pendingLesson;
  const credit = carriedReviews(progress).length;
  const goal = pending && !credit ? lessonTargets(pending).length : LESSON_SIZE;
  const recapButton = `<button class="button primary large" data-action="recap">${image('trophy')}花园回顾</button>`;
  const destination = credit
    ? `<button class="button primary large" data-action="level" data-id="2">第 2 关 · 已练 ${credit}/${goal}，认识水果</button>`
    : pending && !offlineDone
    ? `<button class="button primary large" data-action="level" data-id="${pending.level}">第 ${pending.level} 关 · 已练 ${pending.words.length}/${goal}，继续练 ${goal - pending.words.length} 个词</button>${next ? '' : recapButton}`
    : offlineDone ? '<button class="button primary large" data-action="level" data-id="1">再玩动物伙伴</button>' : next ? `<button class="button primary large" data-action="level" data-id="${next.id}">${image('seed')} ${progress.completed.length ? '继续冒险 · 第 ' + next.id + ' 关' : '开始守护'}</button>`
    : recapButton;
  const practice = practiceSize ? template('practice-picker', { size: practiceSize, seed: image('seed'), sound: soundIcon }) : '';
  app.innerHTML = `<div class="site-wrap journey cover">${header()}<main class="home-main">
    ${offline ? template('offline-note', {}) : ''}<section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">森林守护战</span>
        <h1>单词花园</h1>
        <p>听单词，选答案。练完 ${goal} 个词就过关！</p>
        <div class="hero-actions">${destination}</div>
      </div>
      <div class="hero-scene" aria-hidden="true">
        ${image('sunflower', 'scene-flower')}${image('wall', 'scene-wall')}
        ${image('shooter', 'scene-shooter')}<i class="demo-pea"></i>${image('zombie', 'scene-zombie')}
      </div>
    </section>
    ${practice}<section class="worlds"><div class="section-heading"><div><span class="eyebrow">ADVENTURE</span><h2>选择章节</h2></div>
      <span class="progress-note">已完成 <b>${progress.completed.length}</b> / ${course.length} 关 · 金叶 <b>${leafCount()}</b> / 12</span></div>
    <p>完成轻松练或复习守护战，点亮练过的章节金叶。</p><div class="chapters">${chapterMap(course, next)}</div></section></main>${footer()}</div>`;
}

async function openLevel(id: number, review = false, slow = false, mode: typeof runMode = 'full'): Promise<void> {
  if (offline && id > 2) return home();
  const level = levelsFor(progress).find(l => l.id === id);
  if (!level) return;
  if (!review && id > 1 && !progress.completed.includes(id - 1) && !progress.completed.includes(id)) return;
  leave();
  currentLevel = level;
  reviewMode = review; slowMode = slow; runMode = mode;
  practiceMode = 'mixed';
  session = newSession();
  learnIndex = 0;
  if (review) {
    currentWords = selectReviewWords(available(), progress);
    if (currentWords.length < 3) { parent(); toast('先在一个主题里认识至少三个词，再来复习吧'); return; }
    return prepareBattle();
  }
  const pending = progress.pendingLesson;
  if (mode === 'full' && pending?.level === id && !carriedReviews(progress).length) {
    lessonWords = lessonTargets(pending).map(key => byId.get(key)!);
    currentWords = lessonWords.filter(word => !pending.words.includes(word.id));
    return startPractice('mixed', 'lesson');
  }
  lessonWords = selectLessonWords(currentLevel, available(), progress);
  if (lessonWords.length !== LESSON_SIZE) {
    home(); toast('可复习的主题还不够，先回到前面的关卡练一练吧'); return;
  }
  // A normally unlocked finale has all 120 words. Fill any gaps in an
  // older profile with real cards before asking questions from that theme.
  currentWords = currentLevel.wordIds.length
    ? lessonWords.filter(w => id === 1 || currentLevel.wordIds.includes(w.id) || !progress.seen.includes(w.id))
    : WORDS.filter(w => !progress.seen.includes(w.id));
  if (!currentWords.length) return prepareBattle();
  view = 'learn'; renderLearn();
}

function speedChoices(): string {
  return `<div class="speed-choices" role="group" aria-label="来客速度">
    ${['普通', '慢一点'].map((label, i) => `<button class="speed-option" data-action="speed" data-id="${i}" aria-pressed="${slowMode === !!i}">${label}</button>`).join('')}
  </div>`;
}

function renderLearn(): void {
  const word = currentWords[learnIndex];
  const credit = currentLevel.id === 2 ? carriedReviews(progress).length : 0;
  const note = credit ? `已复习 ${credit} 个动物词，这次还练 ${LESSON_SIZE - credit} 个词`
    : !currentLevel.wordIds.length ? '先补听没见过的词，再开始综合复习'
    : currentWords.length === LESSON_SIZE ? '学习时没有僵尸，可以慢慢听'
    : `${currentWords.length} 个${progress.completed.includes(currentLevel.id) ? '重点词' : '新词'}，穿插 ${LESSON_SIZE - currentWords.length} 个复习词`;
  expose([word.id]);
  learnReady = false;
  const currentToken = ++token;
  app.innerHTML = `<div class="site-wrap journey" ${scenery()}>${header(true)}<main class="learn-main"><div class="learn-heading"><span class="eyebrow">${currentLevel.title}</span><h1>${progress.completed.includes(currentLevel.id) ? '再听一遍本关单词' : '认识本关单词'}</h1><p>${note}</p></div><div class="learn-card theme-${word.theme}"><div class="learn-picture">${wordImage(word, '', word.chinese)}<span class="word-number">${String(learnIndex + 1).padStart(2, '0')} / ${String(currentWords.length).padStart(2, '0')}</span></div><div class="learn-copy"><span class="eyebrow">${themeNames[word.theme]}</span><h2>${word.english}</h2><p class="ipa">${word.ipa}</p><p class="translation">${word.chinese}</p><button class="button listen" data-action="learn-audio">${soundIcon} 再听一遍</button><span class="audio-status" id="learn-status">正在准备声音…</span></div></div><div class="learn-navigation">
    ${learnIndex === currentWords.length - 1 ? speedChoices() : `<div class="learning-dots">${currentWords.map((_, i) => `<span class="${i === learnIndex ? 'current' : i < learnIndex ? 'done' : ''}"></span>`).join('')}</div>`}
    <button class="button primary" data-action="learn-next" disabled id="learn-next">${learnIndex === currentWords.length - 1 ? '去守护花园' : '认识下一个'}</button></div></main>${footer()}</div>`;
  void Promise.all([preloadImages([picture(word)]), audio.say(word)]).then(([, completed]) => {
    if (!completed || token !== currentToken || view !== 'learn') return;
    markSeen(progress, word.id); persist();
    document.querySelector('#seen-count')!.textContent = `${progress.seen.length}/${WORDS.length}`;
    learnReady = true;
    document.querySelector<HTMLButtonElement>('#learn-next')!.disabled = false;
    document.querySelector('#learn-status')!.textContent = '听到了吗？可以再听一次';
  }).catch(() => {
    if (token !== currentToken || view !== 'learn') return;
    audio.stop();
    document.querySelector('#learn-status')!.textContent = '图片或声音没有准备好，请点击“再听一遍”重试';
  });
}

function outsidePack(words: Word[]) {
  if (offline && words.some(w => !OFFLINE_WORDS.includes(w))) {
    home();
    toast('离线时可以玩前两关');
    return true;
  }
  return false;
}

async function prepareBattle(): Promise<void> {
  leave(); view = 'battle';
  assetsReady = false; savedSeconds = 0;
  const loadToken = token;
  app.innerHTML = `<main class="site-wrap">${footer()}</main>`;
  showOverlay('<h2>植物伙伴正在集合</h2><button class="button subtle" data-action="home">返回花园</button>');
  try {
    defense = await import('./defense.ts');
  } catch {
    if (token === loadToken) showOverlay('<h2>花园还没准备好</h2><button class="button primary" data-action="retry-load">重新加载</button><button class="button subtle" data-action="home">返回花园</button>');
    return;
  }
  if (token !== loadToken || view !== 'battle') return;
  if (!reviewMode) currentWords = lessonWords;
  if (outsidePack(currentWords)) return;
  createBattle();
  deck = new QuestionDeck(currentWords, available(), progress);
  if (campaign() && currentLevel.id === 2) {
    const answered = new Set(carriedReviews(progress));
    currentWords = lessonWords.filter(w => !answered.has(w.id));
    deck.prioritizeMissed(answered);
  }
  lastTip = ''; questionReady = false; feedbackRemaining = 0;
  renderBattle();
  const currentToken = token;
  showOverlay(`<span class="eyebrow">PACKING YOUR ADVENTURE</span><h2>植物伙伴正在集合</h2><p>准备图片和单词声音…</p><div class="loading-plants">${image('shooter')}${image('sunflower')}${image('wall')}</div>`);
  try {
    const words = deck.targetWords;
    await Promise.all([
      audio.prepare(words),
      preloadImages([...words.map(picture), ...BATTLE_ART.map(asset)]),
    ]);
    if (token !== currentToken || view !== 'battle') return;
    assetsReady = true;
    hideOverlay();
  } catch {
    if (token !== currentToken || view !== 'battle') return;
    showOverlay(`<h2>图片或声音还没准备好</h2><p>请检查网络，再试一次。准备好之前不会出现僵尸。</p><button class="button primary" data-action="retry-load">重新加载</button><button class="button subtle" data-action="home">返回花园</button>`);
  }
}

function routePicker(): string {
  if (currentLevel.id < 6) return '';
  const modes = [
    ['full', '完整关卡', `练完 ${LESSON_SIZE} 个词就过关`],
    ['short', '额外练习', '8 位来客 · 多练几次'],
    ['special', '第 3 路挑战', '优先守住第 3 路'],
  ];
  return `<section class="routes" role="group" aria-label="选择玩法">
    <strong>这次想怎么玩？</strong>
    <div>${modes.slice(0, currentLevel.id === 6 ? 3 : 2).map(([id, label, tip]) =>
      `<button class="route-option" data-action="route" data-id="${id}" aria-pressed="${runMode === id}">${label}<small>${tip}</small></button>`).join('')}</div>
    <span>只有完整关卡会记为通关</span></section>`;
}

function campaign(): boolean {
  return !reviewMode && runMode === 'full';
}

function createBattle(): void {
  battle = new defense.Battle({
    ...adventure(currentLevel, runMode), slow: slowMode, auto: true,
    wallUnlocked: progress.completed.includes(2), lesson: campaign(),
  });
}

function cycleMeter(start = false): string {
  const { number, rounds, covered } = currentCycle(progress, start);
  const count = covered.size;
  return template('cycle-meter', { number, rounds, count, left: WORDS.length - count, percent: Math.round(count * 100 / WORDS.length) });
}

function renderBattle(): void {
  const b = battle!;
  guiding = !progress.tutorialDone;
  const lanes = b.state.rescues.map((_, row) =>
    `<button class="lane-choice" data-action="lane" data-id="${row}" aria-label="第 ${row + 1} 路优先防守"><span class="lane-flag" aria-hidden="true">${row + 1}</span></button>`);
  const carts = b.state.rescues.map((_, row) =>
    `<span class="rescue" data-row="${row}" style="top:${(row + .5) / b.state.rows * 100}%" title="第 ${row + 1} 路还有一次救援"><i></i>${image('mower')}</span>`);
  app.innerHTML = `<main class="play-shell" ${scenery()}>${template('play-page', {
    flower: image('sunflower'), title: reviewMode ? '温习小花园' : currentLevel.title,
    speed: slowMode ? '慢一点模式' : 'WORD GARDEN', words: currentWords.length,
    sun: image('sun'), help: guiding ? '跳过' : '帮助', rows: b.state.rows, cols: b.state.cols + 1,
    lanes: lanes.join(''), carts: carts.join(''), routes: routePicker(), seed: image('seed'),
    prompt: currentLevel.wordIds.length ? '选一选来客的速度' : '10 个主题各复习 1 个词',
    note: currentLevel.wordIds.length
      ? trendSummary(progress).slow ? '想多点时间？试试「慢一点」。' : '选「慢一点」，来客走得慢些。'
      : cycleMeter(true),
    speeds: speedChoices(), warning: saveMessage(),
  })}</main>`;
  renderer = new defense.BattleRenderer(document, image);
  showLessonCount(); drawBattle(); checkOrientation();
}

const underlay = '.play-header, .battle-layout, .question-panel, .practice-heading, .practice-footer';
function showOverlay(html: string): void {
  const root = document.querySelector('#overlay-root');
  if (root) root.innerHTML = `<div class="overlay-backdrop"><section class="modal" role="dialog" aria-modal="true" tabindex="-1">${html}</section></div>`;
  document.querySelectorAll<HTMLElement>(underlay).forEach(element => { element.inert = true; });
  (root?.querySelector<HTMLElement>('button:enabled') ?? root?.querySelector<HTMLElement>('.modal'))?.focus();
}
function hideOverlay(): void {
  const root = document.querySelector('#overlay-root'); if (root) root.innerHTML = '';
  document.querySelectorAll<HTMLElement>(underlay).forEach(element => { element.inert = false; });
}

function setGuide(show: boolean): void {
  guiding = show;
  document.querySelector('.guide-button')!.textContent = show ? '跳过' : '帮助';
  lastTip = '';
}

function showLessonCount(): void {
  if (!campaign()) return;
  const total = lessonWords.length;
  const n = total - currentWords.length + session.words.size;
  document.querySelector('#wave-label')!.textContent = `已练 ${n}/${total}`;
  document.querySelector<HTMLElement>('#wave-fill')!.style.width = `${100 * n / total}%`;
}

function drawBattle(): void {
  if (!battle || view !== 'battle') return;
  const s = battle.state;
  const asking = !!question && !question.answered;
  renderer?.draw(s, battleSuspended || asking, battle.danger, campaign());
  if (s.phase !== 'playing') {
    if (lastTip) {
      document.querySelector<HTMLElement>('.play-shell')!.dataset.guide = '';
      lastTip = '';
    }
    return;
  }
  const tip = asking ? '花园已暂停，慢慢想'
    : s.openingRow !== undefined ? '第 3 路会先种下射手'
    : s.flagRow !== null ? `优先守第 ${s.flagRow + 1} 路 · 点其他路换旗`
    : '点一路插旗，优先加强这一路';
  if (tip === lastTip) return;
  lastTip = tip;
  document.querySelector<HTMLElement>('.play-shell')!.dataset.guide = guiding ? asking ? 'listen' : 'lane' : '';
  document.querySelector('#battle-tip')!.textContent = tip;
}

function begin(): void {
  if (!battle || battle.state.phase !== 'ready' || !assetsReady || document.hidden || window.innerHeight > window.innerWidth || document.querySelector('.overlay-backdrop')) return;
  document.querySelector('.routes')?.remove();
  if (runMode !== 'full') document.querySelector('#speed-label')!.textContent =
    (runMode === 'short' ? '额外练习' : '挑战') + (slowMode ? ' · 慢' : ' · 普通');
  renderWaiting();
  battle.start();
  drawBattle();
  startLoop();
}

function renderWaiting(): void {
  const panel = document.querySelector('#question-panel');
  if (!panel) return;
  panel.className = 'question-panel';
  panel.innerHTML = `<div class="ready-illustration">${image('shooter')}</div><div class="ready-copy"><h2>${campaign() ? `练完 ${currentWords.length} 个词就过关` : '一起守护花园'}</h2><p>伙伴自动种植，听到单词后选答案。</p></div>`;
}

function missedGroup(): Word[] {
  const missed = currentWords.filter(w => !session.words.has(w.id));
  const rest = currentWords.filter(w => session.words.has(w.id));
  return [...missed, ...rest].slice(0, Math.max(3, missed.length));
}

function startPractice(mode: typeof practiceMode = 'mixed', group: 'daily' | 'missed' | 'errors' | 'lesson' | FocusGroup = 'daily'): void {
  const focus = typeof group === 'object' ? group : undefined;
  const words = focus ? focus.words : mode === 'phrase' ? PHRASES : group === 'errors' ? selectErrorWords(available(), progress)
    : group === 'lesson' ? currentWords : group === 'missed' ? missedGroup() : selectDailyWords(available(), progress);
  if (outsidePack(words)) return;
  // Going offline on the results page can remove a target's distractors.
  if (focus && offline && words.some(w => !eligibleReviewWords(OFFLINE_WORDS, progress).includes(w))) return parent();
  if (!focus && group !== 'lesson' && words.length < 3) { toast('先在同一主题认识三个词吧'); return; }
  leave(); view = 'practice';
  practiceMode = mode;
  currentWords = words;
  deck = mode === 'phrase' ? new PhraseDeck() : new QuestionDeck(words, available(), progress);
  if (group === 'missed' && deck instanceof QuestionDeck) deck.prioritizeMissed(session.words);
  session = newSession(focus);
  session.supplement = group === 'lesson';
  session.total = focus?.spaced && deck instanceof QuestionDeck ? deck.planErrors() : words.length;
  app.innerHTML = `<div class="site-wrap">${template('practice-page', {
    seed: image('seed'), title: focus ? '专项练习' : session.supplement ? '补练本关单词' : mode === 'listen' ? '听音选图' : mode === 'read' ? '看词选图' : mode === 'phrase' ? '野餐短语' : '轻松练',
    exit: focus ? 'parent' : 'home', back: focus ? '返回家长小站' : '返回花园',
  })}${footer()}</div>`;
  advancePractice();
}

function advancePractice(): void {
  if (view !== 'practice' || !deck || battleSuspended || audioPlaying || document.hidden || question && !question.answered) return;
  if (session.questions === session.total) {
    if (session.supplement) return finish();
    leave(); view = 'result';
    if (practiceMode === 'phrase') {
      app.innerHTML = `<div class="site-wrap">${header(true)}<main class="result-main">
        <div class="result-badge">${image('sunflower')}</div><h1>野餐短语 · 答对 ${session.first} / 6</h1>
        <p>短语单独统计。点图片再听一次。</p>
        <div class="picnic">${PHRASES.map(w => `<button class="phrase-chip" data-action="phrase-audio" data-id="${w.id}">${wordImage(w)}<b lang="en">${w.english}</b>${w.chinese}</button>`).join('')}</div>
        <div class="result-actions"><button class="button primary" data-action="phrase">再练一次</button>
        <button class="button" data-action="home">回到花园</button></div></main>${footer()}</div>`;
      watchCards();
      return;
    }
    const focus = session.focus;
    if (focus?.spaced) focus.words = focus.words.filter(w => progress.stats[w.id].needsReview);
    const remaining = focus?.words.length;
    const result = template(focus ? 'focus-result' : 'practice-result', {
      title: !focus?.spaced ? '专项练习完成' : remaining ? `本组还需练习 ${remaining} 个词` : '本组错词已全部移出',
      repeat: remaining ? template('repeat-focus', {}) : '',
      badge: image('sunflower'), count: session.words.size, report: sessionReport(),
      leaves: session.focus ? '' : lightLeaves(),
      errors: !session.focus && selectErrorWords(available(), progress).length === 3 ? '<button class="button" data-action="errors">再练 3 个易错词</button>' : '',
    });
    app.innerHTML = `<div class="site-wrap">${header(true)}${result}${footer()}</div>`;
    watchCards();
    return;
  }
  question = (session.supplement || session.focus) && deck instanceof QuestionDeck ? deck.nextMissing() : deck.next();
  showLabels = cardsReady = promptPlayed = false;
  if (practiceMode !== 'phrase' && practiceMode !== 'mixed') {
    choice = beginChoice(progress, question.word.id, practiceMode);
    persist();
  }
  document.querySelector('#practice-count')!.textContent = `第 ${session.questions + 1} / ${session.total} 题`;
  void playQuestion(question);
}

function pictureQuestion(q: Question): string {
  const read = choice?.mode === 'read';
  const disabled = !questionReady || q.answered ? 'disabled' : '';
  const prompt = q.answered ? `${q.word.english} · ${q.word.chinese}`
    : read ? q.word.english : questionReady ? '你听到的是哪一幅图？' : '听一听';
  return `<div class="picture-prompt">
      <strong role="status" lang="${read && !q.answered ? 'en' : 'zh'}">${prompt}</strong>
      ${q.answered ? `<span class="ipa">${q.word.ipa}</span><b>${q.correct ? '✓ 选对啦！' : '再听听这个词'}</b>`
        : `<button class="button listen" data-action="question-audio" ${disabled}>${soundIcon}${read ? '帮我读' : '再听一次'}</button>
           <button class="button subtle" data-action="picture-help" ${disabled || (showLabels ? 'disabled' : '')}>看图意</button>`}
    </div>
    <div class="answer-options picture-options">${q.options.map((w, i) => {
      const right = q.answered && q.word.id === w.id;
      const label = showLabels ? w.chinese : `图 ${i + 1}`;
      return `<button class="answer-option ${right ? 'right' : q.selectedId === w.id ? 'wrong' : ''}" data-action="answer" data-id="${w.id}" ${disabled}>
        ${cardsReady ? wordImage(w, '', '') : ''}<span>${label}</span>${right ? '<i>✓</i>' : ''}</button>`;
    }).join('')}</div>`;
}

function renderQuestion(): void {
  const q = question; if (!q) return;
  const panel = document.querySelector('#question-panel'); if (!panel) return;
  const practice = view === 'practice';
  const prompt = q.answered ? q.correct ? practice || campaign() && session.words.size === currentWords.length ? '✓ 选对啦！' : '✓ 选对啦！强化连射 +1' : '再听听这个词'
    : questionReady ? '看图片，听声音，只选一次' : '先听完单词，再作答';
  panel.className = `question-panel ${q.correct ? 'correct-panel' : ''}`;
  panel.innerHTML = choice || practiceMode === 'phrase' ? pictureQuestion(q) : `<div class="question-prompt">${wordImage(q.word, 'target-picture', '题目图片')}<button class="listen-circle" data-action="question-audio" aria-label="再听一次题目单词" ${q.answered || !questionReady ? 'disabled' : ''}>${soundIcon}</button></div>
    <div class="question-content"><div class="question-instruction"><span role="status">${prompt}</span><small>${q.answered ? q.word.chinese : '听单词 · 音标小帮手'}</small></div>
    <div class="answer-options">${q.options.map(w => `<button class="answer-option ${q.answered && w.id === q.selectedId && !q.correct ? 'wrong' : ''} ${q.answered && w.id === q.word.id ? 'right' : ''}" data-action="answer" data-id="${w.id}" ${q.answered || !questionReady ? 'disabled' : ''}><b lang="en">${w.english}</b><span class="ipa">${w.ipa}</span>${q.answered && w.id === q.word.id ? '<i>✓</i>' : ''}</button>`).join('')}</div></div>`;
  if (practice) document.querySelector('#practice-footer')!.innerHTML = q.correct ?
    `<button class="button primary" data-action="practice-next" ${audioPlaying ? 'disabled' : ''}>${session.questions === session.total ? '看看收获' : '下一题'}</button>`
    : '这里没有来客，想多久都可以。';
}

function nextQuestion(): void {
  if (!battle?.questionDue || !(deck instanceof QuestionDeck)) return;
  if (campaign() && session.words.size === currentWords.length) return;
  question = campaign() ? deck.nextMissing() : deck.next();
  battle.beginQuestion();
  void playQuestion(question);
}

async function playQuestion(q: Question, help = false): Promise<void> {
  const currentToken = token;
  questionReady = false; audioPlaying = true;
  if (!choice && practiceMode !== 'phrase' && !q.answered) expose([q.word.id]);
  renderQuestion();
  try {
    if (choice || practiceMode === 'phrase') {
      const play = q.answered || !choice || choice.mode === 'listen' || help;
      if (!cardsReady) {
        await Promise.all([preloadImages(q.options.map(picture)), play && audio.prepare([q.word])]);
        if (token !== currentToken || question !== q) return;
        cardsReady = true;
        renderQuestion();
      }
      if (play) {
        if (choice && !q.answered && (help || promptPlayed)) choice.helped = true;
        if (!choice) expose([q.word.id]);
        promptPlayed = true;
        if (!await audio.say(q.word)) return;
      }
    } else {
      const [, completed] = await Promise.all([preloadImages([picture(q.word)]), audio.say(q.word)]);
      if (!completed) return;
    }
    if (token !== currentToken || question !== q) return;
    if (!q.answered) battle?.finishPrompt();
    audioPlaying = false; questionReady = !q.answered && !battleSuspended;
    if (session.supplement && q.correct && session.questions === session.total) return advancePractice();
    renderQuestion();
  } catch { if (token === currentToken && question === q) audioFailure(); }
}

async function answer(id: string): Promise<void> {
  const q = question;
  if (!q || q.answered || !questionReady || battleSuspended || document.hidden || !q.options.some(w => w.id === id)) return;
  if (view !== 'practice' && battle?.state.phase !== 'playing') return;
  const correct = id === q.word.id;
  if (correct) battle?.grantAmmo(q.id);
  battle?.endQuestion();
  q.answered = true; q.correct = correct; q.selectedId = id; questionReady = false;
  if (practiceMode === 'phrase') {
    const scores = progress.phrases ??= { attempts: 0, correct: 0 };
    if (scores.attempts < Number.MAX_SAFE_INTEGER) {
      scores.attempts++;
      if (correct) scores.correct++;
    }
  } else {
    const hadStar = progress.stats[q.word.id]?.starEarned;
    recordFirstChoice(progress, q.word.id, correct, Date.now(), id, choice);
    if (session.focus && !currentCycle(progress).covered.has(q.word.id)) (progress.focusWords ??= []).push(q.word.id);
    if (!hadStar && progress.stats[q.word.id]?.starEarned) { session.stars.add(q.word.id); toast(`★ ${q.word.english} 获得练习星`); }
  }
  session.questions++; session.words.add(q.word.id);
  if (session.supplement || battle && campaign()) {
    // Persist the answer and unlock together, before feedback can be interrupted.
    const wasComplete = progress.completed.includes(currentLevel.id);
    recordLessonWord(progress, currentLevel.id, q.word.id, lessonWords.map(w => w.id));
    session.unlocked = !wasComplete && progress.completed.includes(currentLevel.id);
    if (battle) {
      showLessonCount();
      if (session.words.size === currentWords.length) battle.finishLesson();
    }
  }
  if (correct) { session.first++; if (battle) feedbackRemaining = 1.4; }
  audio.effect(correct ? 'correct' : 'wrong'); persist(); drawBattle();
  if (correct) await playQuestion(q);
  else { renderQuestion(); pauseReasons.add('feedback'); syncPause(); await showMistake(q); }
}

function updateMistakeContinue(): void {
  const button = document.querySelector<HTMLButtonElement>('#mistake-continue');
  if (button) {
    button.disabled = audioPlaying || !mistakeDelayDone || !mistakeAudioDone;
    button.textContent = button.disabled ? '看一看，听完再继续…' : (session.supplement || battle && campaign()) && session.words.size === currentWords.length ? '看看收获' : view === 'practice' ? '继续练习' : '继续守护';
  }
  document.querySelectorAll<HTMLButtonElement>('.compare-word').forEach(el => { el.disabled = audioPlaying || !mistakeAudioDone; });
}

async function replayMistake(id: string): Promise<void> {
  if (!mistakeAudioDone || audioPlaying || !pauseReasons.has('feedback') || pauseReasons.size > 1 || document.hidden) return;
  const q = question;
  if (!q || (id !== q.word.id && id !== q.selectedId)) return;
  const currentToken = token;
  expose([id]);
  audioPlaying = true; updateMistakeContinue();
  try {
    if (!await audio.say(q.options.find(w => w.id === id)!) || token !== currentToken || question !== q) return;
  } catch {
    if (token !== currentToken || question !== q) return;
    toast('这个词没能播完，可以再点一次');
  }
  audioPlaying = false; updateMistakeContinue();
}

async function showMistake(q: Question): Promise<void> {
  if (q !== question || q.correct || !q.answered || !q.selectedId) return;
  clearMistakeTimer(); mistakeDelayDone = false; mistakeAudioDone = false;
  const currentToken = ++token;
  expose([q.word.id, q.selectedId]);
  audio.stop(); audioPlaying = true;
  const compare = (word: Word, label: string) => `<button class="compare-word" data-action="compare" data-id="${word.id}" disabled>
    <small>${label} ${soundIcon}</small>${wordImage(word, '', word.chinese)}<b lang="en">${word.english}</b><span class="ipa">${word.ipa}</span><span>${word.chinese}</span></button>`;
  showOverlay(template('mistake-pair', {
    target: compare(q.word, '题目里的词'), selected: compare(q.options.find(w => w.id === q.selectedId)!, '刚才选的词'),
  }));
  mistakeTimer = setTimeout(() => {
    mistakeTimer = null;
    if (token !== currentToken || question !== q) return;
    mistakeDelayDone = true; updateMistakeContinue();
  }, 3000);
  try {
    const completed = await audio.say(q.word);
    if (!completed || token !== currentToken || question !== q) return;
    audioPlaying = false; mistakeAudioDone = true; updateMistakeContinue();
  } catch { if (token === currentToken && question === q) audioFailure(); }
}
function continueMistake(): void {
  if (!mistakeDelayDone || !mistakeAudioDone || audioPlaying || !pauseReasons.has('feedback') || pauseReasons.size > 1
    || document.hidden || (view === 'battle' && window.innerHeight > window.innerWidth)) return;
  clearMistakeTimer(); pauseReasons.delete('feedback');
  syncPause();
  if (battleSuspended) return;
  hideOverlay(); feedbackRemaining = 0;
  if (view === 'practice') advancePractice();
  else { renderQuestion(); startLoop(); }
}

function pause(reason: PauseReason = 'manual'): void {
  if (storageStatus === 'conflict' && reason !== 'storage') return;
  if (view !== 'practice' && (view !== 'battle' || !battle || battle.state.phase === 'lost')) return;
  if (battle?.state.phase === 'ready' && !assetsReady) return;
  pauseReasons.add(reason); syncPause(); clearMistakeTimer();
  token++; audio.stop(); audioPlaying = false; questionReady = false;
  persist();
  if (view === 'practice') {
    showOverlay('<h2>休息一下</h2><button class="button primary" data-action="resume">继续练习</button><button class="button subtle" data-action="home">回到花园</button>');
    return;
  }
  showOverlay(`<span class="eyebrow">TAKE A LITTLE BREAK</span><h2>花园等你回来</h2><div class="pause-flower">${image('sunflower')}</div><p>僵尸、阳光、冷却和时间都暂停啦。</p><button class="button primary" data-action="resume">继续守护</button><button class="button subtle" data-action="home">结束本局，返回花园</button>`);
}

async function resume(): Promise<void> {
  if (storageStatus === 'conflict' || document.hidden) return;
  if (view !== 'practice' && (view !== 'battle' || !battle || window.innerHeight > window.innerWidth)) return;
  if (view === 'battle' && !assetsReady) return prepareBattle();
  const currentToken = ++token;
  const retryHelp = pauseReasons.has('resource') && choice?.mode === 'read' && promptPlayed && !question?.answered;
  const stillCurrent = () => token === currentToken && (view === 'practice' || view === 'battle');
  try {
    await audio.unlock();
    if (!stillCurrent()) return;
    if (pauseReasons.has('resource') && question && !choice && practiceMode !== 'phrase') {
      await Promise.all([preloadImages([picture(question.word)]), audio.prepare([question.word])]);
    }
  } catch { if (stillCurrent()) audioFailure(); return; }
  if (!stillCurrent() || document.hidden || (view === 'battle' && window.innerHeight > window.innerWidth)) return;
  for (const reason of ['manual', 'background', 'portrait', 'resource'] as PauseReason[]) pauseReasons.delete(reason);
  syncPause();
  if (pauseReasons.has('feedback') && question) { await showMistake(question); return; }
  if (battleSuspended) return;
  const q = question; questionReady = false; audioPlaying = !!q;
  hideOverlay(); drawBattle(); startLoop();
  if (q) await playQuestion(q, retryHelp);
}

function audioFailure(): void {
  pauseReasons.add('resource'); syncPause(); clearMistakeTimer();
  token++; audio.stop(); audioPlaying = false; questionReady = false;
  showOverlay(template('resource-error', {}));
}

function sessionReport(rescues?: number): string {
  return template('session-report', {
    count: session.words.size, stars: session.stars.size,
    score: session.questions ? session.first + ' / ' + session.questions : '—',
    rescues: rescues === undefined ? '' : `<div><strong>${rescues}</strong><span>小推车救援次数</span></div>`,
    words: [...session.words].map(id => {
      const w = byId.get(id)!;
      return template('report-word', {
        id, image: wordImage(w), english: w.english, ipa: w.ipa,
        status: progress.stats[id]?.needsReview ? '<em>再练练</em>' : soundIcon,
      });
    }).join(''),
  });
}

function finish(): void {
  const state = battle?.state;
  const lesson = session.supplement || campaign();
  const missed = currentWords.filter(w => !session.words.has(w.id)).length;
  const complete = lesson ? !missed : state?.phase === 'won' && state.openingRow === undefined;
  const rescues = state?.rescues.filter(available => !available).length;
  const next = lesson && complete && currentLevel.id < (offline ? 2 : levelsFor(progress).length);
  const title = lesson ? complete ? `本关 ${lessonWords.length} 个词都练完啦！` : '还差 ' + missed + ' 个词就过关'
    : !complete ? '下次再来守护吧' : runMode === 'special' ? '第 3 路挑战成功！' : '花园守住啦！';
  const advice = lesson && missed ? '补练剩下的单词就好，不用重新守护。'
    : session.supplement ? '补练完成！下面是这次的练习记录。'
    : '点下面的词，可以再听一遍。';
  leave(); view = 'result';
  if (complete) audio.effect('win');
  app.innerHTML = `<div class="site-wrap journey" ${scenery()}>${header(true)}<main class="result-main">
    <div class="result-badge">${image(complete ? 'trophy' : 'seed')}</div>
    <h1>${title}</h1><p>${advice}</p>
    ${lesson && !currentLevel.wordIds.length ? cycleMeter() : ''}
    ${reviewMode && complete ? lightLeaves() : ''}
    ${sessionReport(rescues)}
    ${session.unlocked && currentLevel.id === 2 ? `<div class="unlock-card">${image('wall')}<div><span>新的植物伙伴</span><h3>坚果守卫已加入花园</h3><p>站在前面保护射手，让你多一点思考时间。</p></div></div>` : ''}
    ${!lesson ? `<p>本组练到 ${currentWords.length - missed} / ${currentWords.length} 词</p>` : ''}
    <div class="result-actions">
      ${complete && lesson && !next && !offline ? '<button class="button yellow" data-action="recap">花园回顾</button>' : ''}
      ${runMode !== 'full' ? `<button class="button" data-action="level" data-id="${currentLevel.id}">挑战完整关卡</button>` : ''}
      ${missed ? `<button class="button primary" data-action="practice-level">补练剩余 ${lesson ? missed : Math.max(3, missed)} 个词</button>` : ''}
      ${next ? `<button class="button primary" data-action="level" data-id="${currentLevel.id + 1}">进入下一关</button>`
        : '<button class="button" data-action="retry">再守护一次</button>'}
      ${!complete ? '<button class="button yellow" data-action="slow-retry">慢一点再试</button>' : ''}
      <button class="button subtle" data-action="home">回到花园</button>
    </div></main>${footer()}</div>`;
  watchCards();
}

function recap(): void {
  const lastLevel = levelsFor(progress).length;
  if (!progress.completed.includes(lastLevel)) return;
  leave(); view = 'result';
  const mistakes = WORDS.filter(w => progress.stats[w.id]?.needsReview);
  app.innerHTML = `<div class="site-wrap journey">${header(true)}<main class="result-main recap">
    <div class="result-badge">${image('trophy')}</div><h1>十二座花园都练完啦！</h1>
    <p>完成 ${lastLevel} 关 · 见过 ${progress.seen.length} 个词 · 点亮 ${leafCount()} 片金叶</p>
    ${cycleMeter()}
    <div class="album">${chapters.map(theme => image(theme)).join('')}</div>
    <h2>${mistakes.length ? '易错词 · 点一点，再听听' : '暂时没有易错词'}</h2>
    <div class="practiced-words">${mistakes.slice(0, 5).map(w => `<button class="word-chip" data-action="word-audio" data-id="${w.id}">${wordImage(w)}${w.english}${soundIcon}</button>`).join('')}</div>
    <div class="result-actions">
      ${selectErrorWords(available(), progress).length === 3 ? '<button class="button" data-action="errors">再练易错词</button>' : ''}
      <button class="button primary" data-action="level" data-id="${lastLevel}">${progress.pendingLesson ? '继续练' : '再玩'}第 ${lastLevel} 关</button>
      <button class="button" data-action="home">跳过，回花园</button>
    </div></main>${footer()}</div>`;
  watchCards();
}

function growth(id: string): string {
  const s = progress.stats[id];
  const stage = growthStage(s);
  const label = ['种子', '发芽', '长叶', '开花', '结果'][stage];
  return `<span class="growth"><img class="pixel" src="${base}assets/${['seed', 'leaf', 'sunflower', 'flower', 'words/apple'][stage]}.svg" alt="">${label}<i style="--stage:${stage}"></i></span>
    <span class="word-status ${s?.needsReview ? 'review' : ''}">${s?.starEarned ? '★ ' : ''}${s?.needsReview ? '再练练' : '点我听'}</span>`;
}

function collection(): void {
  leave(); view = 'collection';
  const words = available().filter(w => offline || collectionTheme === 'all' || w.theme === collectionTheme);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="library-main"><div class="section-heading"><div><span class="eyebrow">MY LITTLE WORD COLLECTION</span><h1>我的单词图鉴</h1><p>点单词听读音。隔天第一次选对，单词会开花，再有一天选对就能结果。</p></div><div class="collection-total"><strong>${progress.seen.length}</strong><span>/ ${WORDS.length} 个词</span></div></div><div class="filter-tabs">${[['all', offline ? '离线单词' : '全部单词'], ...Object.entries(THEMES)].slice(0, offline ? 1 : undefined).map(([id, label]) => `<button class="${collectionTheme === id ? 'active' : ''}" data-action="filter" data-id="${id}">${label}</button>`).join('')}</div><div class="dictionary-grid">${words.map(w => { const seen = progress.seen.includes(w.id); return `<button class="dictionary-card theme-${w.theme} ${seen ? '' : 'undiscovered'}" data-action="word-audio" data-id="${w.id}" ${seen ? '' : 'disabled'}>${seen ? wordImage(w) : '<span class="unknown-word">?</span>'}<h2>${seen ? w.english : '等待发现'}</h2><span class="ipa">${seen ? w.ipa : '···'}</span><p>${seen ? w.chinese : '去花园认识新词吧'}</p>${seen ? growth(w.id) : '<span class="word-status">未遇见</span>'}</button>`; }).join('')}</div></main>${footer()}</div>`;
  watchCards();
}

function family(): void {
  leave(); view = 'family';
  let cached = false;
  try { cached = !!navigator.serviceWorker?.controller; } catch { /* Site storage disabled */ }
  app.innerHTML = `<div class="site-wrap">${header(true)}${template('family-page', {
    one: slot === 1, two: slot === 2, slot, done: progress.completed.length, seen: progress.seen.length,
    status: import.meta.env.MODE === 'development' ? '请在构建预览中准备离线包。'
      : cached ? '离线包已启用。缺少资源时请联网修复。' : '需使用 HTTPS 或本机预览。',
  })}${footer()}</div>`;
}

function focusPanel(words: Word[], group: 'missing' | 'errors'): string {
  const errors = group === 'errors';
  return template('focus-list', {
    label: errors ? '反复答错' : '本期未复习', count: words.length,
    tip: template(group + '-tip', {}),
    start: words.length ? `<button class="button" data-action="focus" data-id="${group}">${words.length > 5 ? '练前 5 个词' : '练这组'}</button>` : '',
    items: words.map(w => template('focus-word', {
      group, id: w.id, english: w.english, chinese: w.chinese,
      hint: errors ? template('error-hint', { count: mistakes(progress, w), streak: progress.stats[w.id].reviewStreak }) : '',
    })).join('') || '<p>暂无符合条件的词</p>',
  });
}

function parent(): void {
  leave(); view = 'parent';
  const stats = Object.values(progress.stats);
  const total = stats.reduce((sum, s) => sum + s.attempts, 0);
  const correct = stats.reduce((sum, s) => sum + s.firstCorrect, 0);
  const today = studySummary(progress);
  if (offline) today.confusions = today.confusions.filter(c => [c.target, c.selected].every(id => OFFLINE_WORDS.includes(byId.get(id)!)));
  const scores = firstChoiceSummary(progress);
  const ratio = (s: typeof scores.listen) => s.attempts ? `${s.correct} / ${s.attempts}` : '—';
  const ready = eligibleReviewWords(available(), progress).length >= 3;
  const trends = trendSummary(progress);
  const { missing, errors, mistakeHistory } = focusLists(available(), progress);
  const chart = (pair: typeof trends.read) => pair ? pair.map((item, i) => template('trend-row', {
    period: i ? '近 14 天' : '前 14 天', days: item.days, score: ratio(item), percent: 100 * item.correct / item.attempts,
  })).join('') : '<p>样本不足</p>';
  const pair = (id: string) => `<button class="word-chip" data-action="word-audio" data-id="${id}">${wordImage(byId.get(id)!)}${byId.get(id)!.english}${soundIcon}</button>`;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="parent-main">
    ${template('parent-summary', {
      missing: focusPanel(missing, 'missing'), errors: focusPanel(errors, 'errors'),
      historyCount: mistakeHistory.length,
      history: mistakeHistory.map(w => template('history-word', {
        id: w.id, english: w.english, chinese: w.chinese, count: mistakes(progress, w),
      })).join(''),
      slot, cycle: cycleMeter(), words: today.todayWords, due: today.due,
      today: today.todayAttempts ? `今天答对 ${today.todayCorrect} / ${today.todayAttempts} 题` : '今天还没有作答',
      delayed: today.delayedAttempts ? `${today.delayedCorrect} / ${today.delayedAttempts}` : '—',
      previous: today.delayedAttempts ? '以前练过的词，今天仅计第一次作答' : '今天还没练到以前答过的词',
      listen: ratio(scores.listen), read: ratio(scores.read), helped: ratio(scores.helped),
      listening: chart(trends.listen), reading: chart(trends.read), checked: !!progress.suggestions,
      reviewTitle: today.due ? '先练几个需要回顾的词' : '再和认识的单词见个面',
      tip: template(!ready ? 'review-locked' : today.confusions.length ? 'review-pair' : 'review-ready', {}),
      actions: `<button class="button primary" data-action="practice" ${ready ? '' : 'disabled'}>轻松练</button>
        <button class="button" data-action="review" ${ready ? '' : 'disabled'}>复习守护战</button>`,
    })}
    ${today.confusions.length ? `<section class="confusions"><h2>常混淆的词</h2>
      ${today.confusions.slice(0, 5).map(c => `<div>题目是 ${pair(c.target)} 选成 ${pair(c.selected)} 共 ${c.count} 次</div>`).join('')}</section>` : ''}
    ${previewPhrases && !offline ? `<section class="review-section"><div><h2>野餐短语 · ${progress.phrases ? '累计答对 ' + ratio(progress.phrases) : '尚未练习'}</h2>
      <p>6 个场景，独立计分。图义与发音待审校，仅供内部测试。</p></div>
      <button class="button" data-action="phrase">听短语选图</button></section>` : ''}
    <p class="totals">累计见过 ${progress.seen.length} / ${WORDS.length} 词 · ${total ? `答对 ${correct} / ${total} 题（${Math.round(correct / total * 100)}%）` : '还没有作答'} · 有效战斗 ${Math.floor(progress.seconds / 60)} 分 ${Math.floor(progress.seconds % 60)} 秒</p>
    <div class="progress-table-wrap"><table>${template('progress-head', {})}<tbody>${available().filter(w => progress.seen.includes(w.id)).map(w => { const s = progress.stats[w.id]; return `<tr><td><button class="table-word" data-action="word-audio" data-id="${w.id}">${wordImage(w)}<span><b>${w.english}</b><small class="ipa">${w.ipa}</small></span></button></td><td>${s?.attempts ?? 0}</td><td>${s?.firstCorrect ?? 0}</td><td>${s?.starEarned ? '★' : '—'} / ${s?.assisted ?? 0}</td><td><span class="word-status ${s?.needsReview ? 'review' : ''}">${s ? s.needsReview ? '需复习' : '最近首次选对' : '已见过'}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty-state">还没有学习记录。从第一个花园开始吧。</td></tr>'}</tbody></table></div><div class="parent-notes">${template('parent-notes', {})}<p>${saveMessage() || '本机记录可用。每次作答后自动保存，失败重试不清空学习记录。'}</p></div></main>${footer()}</div>`;
  watchCards();
}

function toast(message: string): void {
  document.querySelector('.toast')?.remove();
  const element = document.createElement('div'); element.className = 'toast'; element.setAttribute('role', 'status'); element.textContent = message;
  const bar = view === 'battle' ? '.play-header' : '.practice-heading';
  (battleSuspended ? app : document.querySelector(bar) ?? app).append(element);
  setTimeout(() => element.remove(), 2700);
}

function checkOrientation(): void {
  const portrait = window.innerHeight > window.innerWidth;
  if (view === 'battle' && portrait && battle && ['playing', 'paused', 'won'].includes(battle.state.phase) && !pauseReasons.has('portrait')) pause('portrait');
  document.querySelector('#rotate-notice')?.classList.toggle('visible', portrait);
}

app.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLElement>('[data-action]');
  if (!button || button instanceof HTMLButtonElement && button.disabled) return;
  const action = button.dataset.action ?? ''; const id = button.dataset.id ?? '';
  if (storageStatus === 'conflict' && action !== 'reload') { toast(saveMessage()); return; }
  if (view === 'battle' && battle && window.innerHeight > window.innerWidth && action !== 'reload') {
    if (action === 'portrait-exit') home();
    return;
  }
  if ((view === 'battle' || view === 'practice') && document.querySelector('.overlay-backdrop') && !button.closest('.overlay-backdrop')) return;
  if (action === 'reload') window.location.reload();
  else if (action === 'home') home();
  else if (action === 'family') family();
  else if (action === 'suggest' && view === 'parent') {
    progress.suggestions = !progress.suggestions;
    button.setAttribute('aria-pressed', String(progress.suggestions));
    persist();
  }
  else if (action === 'all') { offline = !navigator.onLine; home(); }
  else if (view === 'family' && ['switch', 'export', 'import', 'restore', 'cancel', 'install', 'animals'].includes(action)) {
    if (action === 'animals') { offline = true; home(); }
    else if (action === 'install') {
      if (import.meta.env.MODE === 'development') toast('请在构建预览中准备离线包');
      else void prepareOffline(button as HTMLButtonElement);
    } else if (action === 'export' && storageStatus !== 'corrupt') download(progress, slot);
    else if (action === 'cancel') family();
    else if (storageStatus !== 'ok' && !(action === 'switch' && storageStatus === 'corrupt')) toast(saveMessage());
    else if (action === 'import') {
      restore = undefined;
      chooseBackup(ids, storage, slot, commit => { restore = commit; });
    } else {
      if (action === 'restore') {
        if (!restore?.()) { toast('恢复失败，原档已保留。请刷新后重试。'); return; }
      } else {
        try { sessionStorage.setItem(selection, id); } catch { toast('浏览器暂时无法切换档案'); return; }
        slot = id === '2' ? 2 : 1;
      }
      collectionTheme = 'all'; practiceMode = 'mixed'; slowMode = false;
      readProfile();
      home();
    }
  }
  else if (action === 'level') void openLevel(Number(id));
  else if (action === 'recap') recap();
  else if (action === 'collection') collection();
  else if (action === 'parent') parent();
  else if (action === 'filter') { collectionTheme = id; collection(); }
  else if (action === 'sound') {
    progress.sfx = !progress.sfx; audio.sfx = progress.sfx; persist();
    button.setAttribute('aria-label', `${progress.sfx ? '关闭' : '开启'}游戏音效`);
    button.innerHTML = soundIcon + (progress.sfx ? '' : '<i class="muted-mark"></i>');
    toast(progress.sfx ? '游戏音效已开启' : '游戏音效已关闭，单词仍可点读');
  }
  else if (action === 'word-audio') { const w = byId.get(id); if (w && progress.seen.includes(id)) { expose([id]); void audio.say(w).catch(() => toast('声音加载失败，请检查网络后再点一次')); } }
  else if (action === 'learn-audio' && view === 'learn' && !document.hidden) { exposeVisible(); if (!learnReady) renderLearn(); else void audio.say(currentWords[learnIndex]).catch(() => toast('声音播放失败，请重试')); }
  else if (action === 'learn-next' && view === 'learn' && learnReady && !document.hidden) { exposeVisible(); if (++learnIndex >= currentWords.length) void prepareBattle(); else renderLearn(); }
  else if (action === 'retry-load') void prepareBattle();
  else if (action === 'route' && assetsReady && battle?.state.phase === 'ready' && !battleSuspended && !document.hidden &&
    currentLevel.id >= 6 && (id === 'full' || id === 'short' || id === 'special' && currentLevel.id === 6)) {
    runMode = id;
    createBattle();
    showLessonCount(); drawBattle();
    document.querySelectorAll<HTMLElement>('.route-option').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
  }
  else if (action === 'speed' && !document.hidden && (view === 'learn' || battle?.state.phase === 'ready' && !battleSuspended)) {
    slowMode = id === '1';
    if (battle) {
      battle.state.slow = slowMode;
      document.querySelector('#speed-label')!.textContent = slowMode ? '慢一点模式' : 'WORD GARDEN';
    }
    document.querySelectorAll<HTMLElement>('.speed-option').forEach(option => option.setAttribute('aria-pressed', String(option.dataset.id === id)));
  }
  else if (action === 'guide' && battle && !battleSuspended && !document.hidden && window.innerWidth >= window.innerHeight) {
    setGuide(!guiding);
    drawBattle();
  }
  else if (action === 'begin') begin();
  else if (action === 'pause') pause();
  else if (action === 'resume') void resume();
  else if (action === 'answer') void answer(id);
  else if (action === 'mistake-continue') continueMistake();
  else if (action === 'compare') void replayMistake(id);
  else if (previewPhrases && action === 'phrase') startPractice('phrase');
  else if (previewPhrases && action === 'phrase-audio') {
    expose([id]);
    void audio.say(PHRASES.find(w => w.id === id)!).catch(() => toast('声音加载失败，请再点一次'));
  }
  else if (action === 'focus' && view === 'parent') {
    const group = button.dataset.group ?? id;
    if (group !== 'missing' && group !== 'errors') return;
    const list = focusLists(available(), progress)[group];
    const words = id === group ? list.slice(0, 5) : list.filter(w => w.id === id);
    if (words.length) startPractice('mixed', { words, spaced: group === 'errors' });
  }
  else if (action === 'repeat-focus' && view === 'result' && session.focus?.words.length) startPractice('mixed', session.focus);
  else if (action === 'practice') startPractice();
  else if ((action === 'listen' || action === 'read') && view === 'home') startPractice(action);
  else if (action === 'errors' && view === 'result') startPractice('mixed', 'errors');
  else if (action === 'practice-level' && view === 'result') {
    if (campaign()) currentWords = currentWords.filter(word => !session.words.has(word.id));
    startPractice('mixed', campaign() ? 'lesson' : 'missed');
  }
  else if (action === 'practice-next' && question?.correct) advancePractice();
  else if (action === 'lane' && battle && !battleSuspended && !document.hidden && (!question || question.answered)) {
    if (battle.selectRow(Number(id))) {
      if (guiding) setGuide(false);
      if (!progress.tutorialDone) { progress.tutorialDone = true; persist(); }
      audio.effect('plant'); drawBattle();
    }
  }
  else if (action === 'question-audio' && question && questionReady && !audioPlaying && !battleSuspended && !document.hidden) {
    battle?.beginReplay();
    void playQuestion(question, true);
  }
  else if (action === 'picture-help' && (choice || practiceMode === 'phrase') && question && questionReady && !battleSuspended && !document.hidden) {
    showLabels = true;
    if (choice) choice.helped = true;
    expose(question.options.map(w => w.id));
    renderQuestion();
  }
  else if (action === 'review') void openLevel(1, true);
  else if (action === 'retry') void openLevel(currentLevel.id, reviewMode, slowMode, runMode);
  else if (action === 'slow-retry') void openLevel(currentLevel.id, reviewMode, true, runMode);
});

let previousTime = 0;
let frameId: number | null = null;
function stopLoop(): void {
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
}
function startLoop(): void {
  if (frameId !== null || !battle || battleSuspended || !['playing', 'won'].includes(battle.state.phase)) return;
  previousTime = performance.now();
  frameId = requestAnimationFrame(frame);
}
function frame(now: number): void {
  frameId = null;
  const dt = Math.min(0.1, Math.max(0, (now - previousTime) / 1000)); previousTime = now;
  if (view === 'battle' && battle && !battleSuspended) {
    if (battle.state.phase === 'playing') {
      const before = battle.state.elapsed;
      const spent = battle.state.ammoSpent;
      battle.update(dt);
      if (battle.state.ammoSpent !== spent && !audioPlaying) audio.effect('volley');
      const active = battle.state.elapsed - before;
      progress.seconds += active; savedSeconds += active;
      if (savedSeconds >= 5) { savedSeconds = 0; persist(); }
    }
    if (battle.state.phase === 'playing' || battle.state.phase === 'won') feedbackRemaining = Math.max(0, feedbackRemaining - dt);
    if (battle.state.phase === 'lost' || battle.state.phase === 'won' && feedbackRemaining === 0 && !audioPlaying) finish();
    else if (!question || question.answered && feedbackRemaining === 0 && !audioPlaying) {
      if (question) { question = null; renderWaiting(); }
      nextQuestion();
    }
    if (view === 'battle') drawBattle();
  }
  if (view === 'battle' && battle && !battleSuspended && ['playing', 'won'].includes(battle.state.phase)) frameId = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { exposeVisible(); return; }
  if (view === 'battle' || view === 'practice') pause('background');
  if (view === 'learn' && !learnReady) {
    token++;
    document.querySelector('#learn-status')!.textContent = '声音已暂停，回来后点“再听一遍”继续';
  }
  audio.stop(); persist();
});
window.addEventListener('pagehide', () => { exposeVisible(); persist(); });
window.addEventListener('resize', checkOrientation);
function networkChanged(): void {
  offline = !navigator.onLine;
  if (storageStatus === 'conflict') return;
  if (offline && view === 'practice' && session.focus) {
    parent();
    return toast('已离线，请重选练习');
  }
  if (view === 'home') home();
  if (view === 'collection') collection();
  if (view === 'parent') parent();
}
window.addEventListener('online', networkChanged);
window.addEventListener('offline', networkChanged);
window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || event.key !== null && (event.key !== storage?.key || event.oldValue === event.newValue)) return;
  storageStatus = 'conflict';
  if (view === 'battle' || view === 'practice') pause('storage');
  token++; stopLoop(); battleSuspended = true;
  audio.stop();
  const warning = document.querySelector('#save-warning');
  if (warning) warning.textContent = saveMessage();
  showOverlay(`<h2>另一页面更新了进度</h2><p>${saveMessage()}</p><button class="button primary" data-action="reload">刷新并载入记录</button>`);
});
home();
