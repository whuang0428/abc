import './style.css';
import { WORDS, LEVELS, THEMES } from './content.ts';
import type { Word, Level } from './content.ts';
import { Battle, PLANT_RULES } from './battle.ts';
import type { PlantKind } from './battle.ts';
import { AudioBus } from './audio.ts';
import { BattleRenderer } from './renderer.ts';
import { preloadImages } from './assets.ts';
import { QuestionDeck, eligibleReviewWords } from './questions.ts';
import type { Question } from './questions.ts';
import { freshProgress, loadProgress, saveProgress, markSeen, recordFirstChoice, completeLevel, STORAGE_KEY } from './progress.ts';
import type { Progress } from './progress.ts';

const app = document.querySelector<HTMLDivElement>('#app')!;
const base = import.meta.env.BASE_URL;
const byId = new Map(WORDS.map(w => [w.id, w]));
const audio = new AudioBus();
let progress: Progress = freshProgress();
let storageStatus: 'ok' | 'corrupt' | 'unavailable' | 'conflict' = 'ok';
try { ({ progress, status: storageStatus } = loadProgress(localStorage, new Set(byId.keys()))); }
catch { storageStatus = 'unavailable'; }
audio.sfx = progress.sfx;

type View = 'home' | 'learn' | 'battle' | 'collection' | 'parent' | 'result';
let view: View = 'home';
let currentLevel: Level = LEVELS[0];
let currentWords: Word[] = [];
let learnIndex = 0;
let learnReady = false;
let battle: Battle | null = null;
let deck: QuestionDeck | null = null;
let question: Question | null = null;
let selectedPlant: PlantKind | 'shovel' | null = 'shooter';
let audioPlaying = false;
let questionReady = false;
let feedbackRemaining = 0;
let token = 0;
let reviewMode = false;
let slowMode = false;
let tutorStep = -1;
let collectionTheme = 'all';
let savedSeconds = 0;
let assetsReady = false;
let battleSuspended = false;
type PauseReason = 'manual' | 'background' | 'portrait' | 'feedback' | 'resource' | 'storage';
const pauseReasons = new Set<PauseReason>();
let lastQuestionAt = -Infinity;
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
let session = { first: 0, mistakes: 0, questions: 0, words: new Set<string>(), stars: new Set<string>() };
let renderer: BattleRenderer | null = null;

const asset = (name: string) => `${base}assets/${name}.svg`;
const picture = (word: Word) => `${base}${word.image}`;
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const image = (name: string, cls = '', alt = '') => `<img class="pixel ${cls}" src="${asset(name)}" alt="${alt}" draggable="false">`;
const wordImage = (word: Word, cls = '', alt = '单词图片') => `<img class="pixel ${cls}" src="${picture(word)}" loading="lazy" alt="${alt}" draggable="false">`;
const soundIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4zM17 8c3 2 3 6 0 8M19 4c6 4 6 12 0 16"/></svg>';
const plantNames: Record<PlantKind, string> = { shooter: '豆豆射手', sunflower: '阳光花', wall: '坚果守卫' };
const themeNames = THEMES;

function persist(): void {
  if (storageStatus !== 'ok') return;
  try { if (!saveProgress(localStorage, progress)) storageStatus = 'unavailable'; }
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
  return `<header class="site-header"><button class="brand" data-action="home" aria-label="返回花园首页">${image('sunflower')}<span><b>WORD GARDEN</b><small>单词花园保卫战</small></span></button>
    <nav>${back ? '<button class="nav-button" data-action="home">返回花园</button>' : ''}<button class="nav-button ${view === 'collection' ? 'active' : ''}" data-action="collection">${image('leaf')}单词图鉴 <span>${progress.seen.length}/${WORDS.length}</span></button><button class="nav-button ${view === 'parent' ? 'active' : ''}" data-action="parent">家长小站</button><button class="icon-button" data-action="sound" aria-label="${progress.sfx ? '关闭' : '开启'}游戏音效" title="游戏音效；单词读音始终可播放">${soundIcon}${progress.sfx ? '' : '<i class="muted-mark"></i>'}</button></nav></header>`;
}

function footer(): string {
  return `<footer class="site-footer"><span>${image('seed')}一个单词，一点成长。</span><span>原创像素花园 <i>·</i> <a href="${base}ASSET-LICENSES.md" target="_blank" rel="noopener">声音来源</a></span></footer><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p>`;
}

function leave(): void {
  stopLoop();
  clearMistakeTimer();
  token++;
  audio.stop();
  if (battle?.state.phase === 'playing') battle.setPaused(true);
  persist();
  question = null;
  audioPlaying = false;
  renderer?.dispose(); renderer = null;
}

function home(): void {
  leave(); view = 'home'; battle = null; tutorStep = -1;
  const next = LEVELS.find(l => !progress.completed.includes(l.id)) ?? LEVELS[LEVELS.length - 1];
  app.innerHTML = `<div class="site-wrap">${header()}<main class="home-main">
    <section class="hero"><div class="hero-copy"><span class="eyebrow"><i></i> LITTLE WORDS. BIG ADVENTURES.</span><h1>小小单词，<br><em>大大守护力。</em></h1><p>看图、听音、选单词。<br>和植物伙伴一起，守护你的像素花园。</p><div class="hero-actions"><button class="button primary large" data-action="level" data-id="${next.id}">${image('seed')} ${progress.completed.length ? '继续冒险' : '开始守护'}</button><span class="session-note">每局约 3–5 分钟<br><small>慢慢想，也没关系</small></span></div><div class="hero-facts"><span><b>${WORDS.length}</b> 个生活单词</span><span><b>${LEVELS.length}</b> 个花园关卡</span><span><b>3</b> 位植物伙伴</span></div></div>
    <div class="hero-scene" aria-label="像素植物守护花园"><div class="scene-sky"><span class="cloud cloud-one"></span><span class="cloud cloud-two"></span><span class="scene-sun">${image('sun')}</span><span class="scene-label">YOUR LITTLE GARDEN</span></div><div class="scene-fence"></div><div class="scene-lawn"><span class="ground-flower f1">✦</span><span class="ground-flower f2">✦</span><span class="ground-flower f3">✦</span><div class="scene-character scene-shooter">${image('shooter')}</div><div class="scene-character scene-flower">${image('sunflower')}</div><div class="scene-character scene-wall">${image('wall')}</div><div class="scene-character scene-zombie">${image('zombie')}</div><i class="demo-pea"></i><div class="scene-answer">${wordImage(WORDS[0])}<span><b>${WORDS[0].english}</b><small>${WORDS[0].ipa}</small></span><i>✓</i></div><div class="garden-sign">答对啦！弹药 +1</div></div><div class="scene-bottom">${image('leaf')} 学会一个词，守护一片绿。</div></div></section>
    <section class="worlds"><div class="section-heading"><div><span class="eyebrow">CHOOSE YOUR ADVENTURE</span><h2>今天，去哪个花园？</h2></div><span class="progress-note">已完成 <b>${progress.completed.length}</b> / ${LEVELS.length} 关</span></div><div class="level-grid">${LEVELS.map(level => {
      const unlocked = level.id === 1 || progress.completed.includes(level.id - 1) || progress.completed.includes(level.id);
      const done = progress.completed.includes(level.id);
      const sample = byId.get(level.wordIds[0])!;
      return `<button class="level-card theme-${level.theme} ${unlocked ? '' : 'locked'} ${done ? 'completed' : ''}" data-action="level" data-id="${level.id}" ${unlocked ? '' : 'disabled'}><span class="level-top"><span>${String(level.id).padStart(2, '0')}</span><span>${done ? '✓ 已守护' : unlocked ? '可以出发' : '待解锁'}</span></span><div class="level-art">${wordImage(sample)}${wordImage(byId.get(level.wordIds[1])!)}</div><h3>${level.title}</h3><p>${unlocked ? '5 个新词 · ' + level.totalZombies + ' 位来客' : '完成上一关后开启'}</p><div class="level-track"><i style="width:${done ? 100 : level.wordIds.filter(id => progress.seen.includes(id)).length * 20}%"></i></div></button>`;
    }).join('')}</div></section></main>${footer()}</div>`;
}

async function openLevel(id: number, review = false, slow = false): Promise<void> {
  if (!LEVELS.some(level => level.id === id)) return;
  if (!review && id > 1 && !progress.completed.includes(id - 1) && !progress.completed.includes(id)) return;
  leave();
  currentLevel = LEVELS.find(l => l.id === id) ?? LEVELS[0];
  reviewMode = review; slowMode = slow;
  const reviewWords = eligibleReviewWords(WORDS, progress);
  currentWords = review ? reviewWords.filter(w => progress.stats[w.id]?.needsReview) : currentLevel.wordIds.map(id => byId.get(id)!);
  if (review && !currentWords.length) currentWords = reviewWords;
  if (review) currentWords = currentWords.slice(0, 5);
  if (!currentWords.length) { parent(); toast('先在一个主题里认识至少三个词，再来复习吧'); return; }
  session = { first: 0, mistakes: 0, questions: 0, words: new Set(), stars: new Set() };
  learnIndex = 0;
  if (review) return prepareBattle();
  view = 'learn'; renderLearn();
}

function renderLearn(): void {
  const word = currentWords[learnIndex];
  markSeen(progress, word.id); persist();
  learnReady = false;
  const currentToken = ++token;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="learn-main"><div class="learn-heading"><span class="eyebrow">MEET YOUR NEW WORDS</span><h1>先和新单词打个招呼</h1><p>${currentLevel.title} · 学习时没有僵尸，放心慢慢听</p></div><div class="learn-card theme-${word.theme}"><div class="learn-picture">${wordImage(word, '', word.chinese)}<span class="word-number">${String(learnIndex + 1).padStart(2, '0')} / 05</span></div><div class="learn-copy"><span class="eyebrow">${themeNames[word.theme]}</span><h2>${word.english}</h2><p class="ipa">${word.ipa}</p><p class="translation">${word.chinese}</p><button class="button listen" data-action="learn-audio">${soundIcon} 再听一遍</button><span class="audio-status" id="learn-status">正在准备声音…</span></div></div><div class="learn-navigation"><div class="learning-dots">${currentWords.map((_, i) => `<span class="${i === learnIndex ? 'current' : i < learnIndex ? 'done' : ''}"></span>`).join('')}</div><button class="button primary" data-action="learn-next" disabled id="learn-next">${learnIndex === currentWords.length - 1 ? '认识啦，去布阵！' : '认识下一个'}</button></div></main>${footer()}</div>`;
  void Promise.all([preloadImages([picture(word)]), audio.say(word)]).then(([, completed]) => {
    if (!completed || token !== currentToken || view !== 'learn') return;
    learnReady = true;
    document.querySelector<HTMLButtonElement>('#learn-next')!.disabled = false;
    document.querySelector('#learn-status')!.textContent = '听到了吗？可以再听一次';
  }).catch(() => {
    if (token !== currentToken || view !== 'learn') return;
    audio.stop();
    document.querySelector('#learn-status')!.textContent = '图片或声音没有准备好，请点击“再听一遍”重试';
  });
}

async function prepareBattle(): Promise<void> {
  leave(); view = 'battle';
  assetsReady = false; battleSuspended = false; pauseReasons.clear(); lastQuestionAt = -Infinity; savedSeconds = 0;
  battle = new Battle({ rows: reviewMode ? 3 : currentLevel.rows, totalZombies: reviewMode ? 8 : currentLevel.totalZombies, spawnInterval: reviewMode ? 20 : currentLevel.spawnInterval, slow: slowMode });
  deck = new QuestionDeck(currentWords, WORDS, progress);
  selectedPlant = 'shooter'; questionReady = false; feedbackRemaining = 0;
  renderBattle();
  const currentToken = token;
  showOverlay(`<span class="eyebrow">PACKING YOUR ADVENTURE</span><h2>植物伙伴正在集合</h2><p>准备图片和单词声音…</p><div class="loading-plants">${image('shooter')}${image('sunflower')}${image('wall')}</div>`);
  try {
    const words = deck.targetWords;
    await Promise.all([
      audio.prepare(words),
      preloadImages([...words.map(picture), ...['shooter', 'sunflower', 'wall', 'zombie', 'sun', 'mower', 'shovel'].map(asset)]),
    ]);
    if (token !== currentToken || view !== 'battle') return;
    assetsReady = true;
    hideOverlay();
    if (!progress.tutorialDone) { tutorStep = 0; renderTutorial(); }
  } catch {
    if (token !== currentToken || view !== 'battle') return;
    showOverlay(`<h2>图片或声音还没准备好</h2><p>请检查网络，再试一次。准备好之前不会出现僵尸。</p><button class="button primary" data-action="retry-load">重新加载</button><button class="button subtle" data-action="home">返回花园</button>`);
  }
}

function plantUnlocked(kind: PlantKind): boolean {
  return kind !== 'wall' || progress.completed.includes(2);
}

function renderBattle(): void {
  const b = battle!;
  app.innerHTML = `<main class="play-shell"><header class="play-header"><button class="play-logo" data-action="pause">${image('sunflower')}<span>${reviewMode ? '温习小花园' : currentLevel.title}<small>${slowMode ? '慢一点模式' : 'WORD GARDEN'}</small></span></button><div class="wave-meter"><span id="wave-label">准备防线</span><div><i id="wave-fill"></i></div></div><div class="ammo-counter"><span>共享弹药</span><strong id="ammo-count">0 / 12</strong></div><div class="sun-counter">${image('sun')}<strong id="sun-count">0</strong></div><button class="icon-button pause-button" data-action="pause" aria-label="暂停游戏">Ⅱ</button></header>
    <div class="battle-layout"><aside class="plant-tray"><span class="tray-title">植物伙伴</span>${(['shooter', 'sunflower', 'wall'] as PlantKind[]).map(kind => `<button class="plant-card ${selectedPlant === kind ? 'selected' : ''} ${plantUnlocked(kind) ? '' : 'unavailable'}" data-action="select-plant" data-id="${kind}" ${plantUnlocked(kind) ? '' : 'disabled'}>${image(kind)}<strong>${plantNames[kind]}</strong><span>${plantUnlocked(kind) ? image('sun') + PLANT_RULES[kind].cost : '第 2 关后解锁'}</span><small class="card-cooldown"></small></button>`).join('')}<button class="shovel-card" data-action="shovel" aria-label="选择铲子，免费移除一株植物">${image('shovel')}<span>铲子</span></button></aside>
    <section class="board-wrap"><div class="board-caption"><span id="battle-tip">捡阳光，种花攒钱，再种射手守住来敌道路</span><span id="enemy-warning" role="status"></span></div><div class="battle-board" id="battle-board" style="--rows:${b.state.rows};--cols:${b.state.cols + 1}"><div class="board-tiles">${Array.from({ length: b.state.rows * (b.state.cols + 1) }, (_, i) => { const row = Math.floor(i / (b.state.cols + 1)), col = i % (b.state.cols + 1); return col < b.state.cols ? `<button class="plant-slot" data-action="plant" data-id="${row},${col}" aria-label="第${row + 1}路第${col + 1}格种植"><span>＋</span></button>` : '<div class="entry-path"></div>'; }).join('')}</div><div class="battle-entities" id="battle-entities" aria-hidden="true"></div><div class="sun-entities" id="sun-entities"></div><div class="rescue-lanes">${b.state.rescues.map((_, row) => `<span class="rescue" data-row="${row}" style="top:${(row + .5) / b.state.rows * 100}%" title="第 ${row + 1} 路还有一次救援">${image('mower')}</span>`).join('')}</div><div class="fence-edge"></div></div><div class="board-bottom"><span>${image('sun')} 点阳光才能收集 · 每路一次救援</span><span>答对 +1 发 · 射手同路自动攻击</span></div></section></div>
    <section class="question-panel" id="question-panel"><div class="ready-illustration">${image('seed')}</div><div class="ready-copy"><span class="eyebrow">READY, LITTLE GARDENER?</span><h2>从一片空草坪开始</h2><p>先捡阳光、种植物。第一株射手种下后，答题补弹！</p></div><button class="button primary large" data-action="begin">开始守护</button></section><div id="overlay-root"></div><div class="rotate-notice" id="rotate-notice">${image('leaf')}<h2>把平板横过来</h2><p>横屏才能看见完整花园。游戏已暂停。</p></div><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p></main>`;
  renderer = new BattleRenderer(document, image); drawBattle(); checkOrientation();
}

function showOverlay(html: string): void {
  const root = document.querySelector('#overlay-root');
  if (root) root.innerHTML = `<div class="overlay-backdrop"><section class="modal" role="dialog" aria-modal="true">${html}</section></div>`;
  document.querySelectorAll<HTMLElement>('.play-header, .battle-layout, .question-panel').forEach(element => { element.inert = true; });
  root?.querySelector<HTMLButtonElement>('button')?.focus();
}
function hideOverlay(): void {
  const root = document.querySelector('#overlay-root'); if (root) root.innerHTML = '';
  document.querySelectorAll<HTMLElement>('.play-header, .battle-layout, .question-panel').forEach(element => { element.inert = false; });
}

function renderTutorial(): void {
  const word = currentWords[0];
  const steps = [
    `<h2>先捡阳光</h2><p>空草坪、零阳光开局。天上掉下的阳光要点一下才进钱包，每颗 25。</p><button class="tutorial-plant" data-action="tutorial-next">${image('sun')}<b>点一下，收集阳光</b></button>`,
    `<h2>阳光花帮你攒钱</h2><p>攒 50 阳光种花，每 15 秒产一颗阳光，记得收集。攒 100 阳光可以种射手。</p><button class="tutorial-plant" data-action="tutorial-next">${image('sunflower')}<b>选择阳光花</b></button>`,
    `<h2>看准道路，再种射手</h2><p>僵尸会从不同道路来。先点植物，再点草坪格子；卡片冷却结束后才能再种。</p><div class="tutorial-lane"><button class="tutorial-plot" data-action="tutorial-next" aria-label="在练习格子种射手">＋</button><i></i><i></i>${image('zombie')}</div>`,
    `<h2>答对一次，补充 1 发</h2><p>所有射手共享弹药。每题只能选一次；选错会暂停讲解，稍后再练。</p><div class="tutorial-question">${wordImage(word)}<b>${word.english} <span class="ipa">${word.ipa}</span></b></div><button class="button primary" data-action="tutorial-next">记住了，答题补弹</button>`,
    `<h2>需要换位置，就用铲子</h2><p>铲子免费移除一株植物，不返还阳光。每路小推车会救援一次；来敌道路会提前提醒。</p><button class="tutorial-plant" data-action="tutorial-done">${image('shovel')}<b>开始我的冒险</b></button>`,
  ];
  showOverlay(`<span class="eyebrow">新版小园丁课堂 · ${tutorStep + 1} / ${steps.length}</span>${steps[tutorStep]}`);
}

function drawBattle(): void {
  if (battle && view === 'battle') renderer?.draw(battle.state, selectedPlant, battleSuspended);
}

function begin(): void {
  if (!battle || battle.state.phase !== 'ready' || !assetsReady || tutorStep >= 0 || document.hidden || window.innerHeight > window.innerWidth || document.querySelector('.overlay-backdrop')) return;
  battle.start();
  document.querySelector('#battle-tip')!.textContent = '点阳光收集；射手只攻击前方同路敌人';
  renderWaiting();
  startLoop();
}

function renderWaiting(): void {
  const panel = document.querySelector('#question-panel');
  if (panel) panel.innerHTML = `<div class="ready-illustration">${image('sun')}</div><div class="ready-copy"><h2>先捡阳光，布置你的花园</h2><p>种下第一株射手后，开始答题补弹。僵尸在第 30 秒出现。</p></div>`;
}

function renderQuestion(): void {
  const q = question; if (!q) return;
  const panel = document.querySelector('#question-panel'); if (!panel) return;
  panel.className = `question-panel ${q.correct ? 'correct-panel' : ''}`;
  panel.innerHTML = `<div class="question-prompt">${wordImage(q.word, 'target-picture', '题目图片')}<button class="listen-circle" data-action="question-audio" aria-label="再听一次题目单词" ${q.answered ? 'disabled' : ''}>${soundIcon}</button></div><div class="question-content"><div class="question-instruction"><span>${q.answered ? q.correct ? '✓ 选对啦！共享弹药 +1' : '一起记住这个单词' : questionReady ? '看图片，听声音，只选一次' : '先听完单词，再作答'}</span><small>${q.answered ? q.word.chinese + ' · 可以捡阳光、布阵' : '美式发音 · 音标小帮手'}</small></div><div class="answer-options">${q.options.map(w => `<button class="answer-option ${q.answered && w.id === q.selectedId && !q.correct ? 'wrong' : ''} ${q.answered && w.id === q.word.id ? 'right' : ''}" data-action="answer" data-id="${w.id}" ${q.answered || !questionReady ? 'disabled' : ''}><b>${w.english}</b><span class="ipa">${w.ipa}</span>${q.answered && w.id === q.word.id ? '<i>✓</i>' : ''}</button>`).join('')}</div></div>`;
}

function nextQuestion(): void {
  if (!battle?.canAsk || !deck || battle.state.elapsed - lastQuestionAt < 8) return;
  question = deck.next(); lastQuestionAt = battle.state.elapsed;
  void playQuestion(question);
}

async function playQuestion(q: Question): Promise<void> {
  const currentToken = token;
  questionReady = false; audioPlaying = true; renderQuestion();
  try {
    const [, completed] = await Promise.all([preloadImages([picture(q.word)]), audio.say(q.word)]);
    if (!completed || token !== currentToken || question !== q) return;
    audioPlaying = false; questionReady = !q.answered && !battleSuspended; renderQuestion();
  } catch { if (token === currentToken && question === q) audioFailure(); }
}

async function answer(id: string): Promise<void> {
  const q = question;
  if (!q || q.answered || !questionReady || battleSuspended || battle?.state.phase !== 'playing' || !q.options.some(w => w.id === id)) return;
  const correct = id === q.word.id;
  if (correct && !battle.grantAmmo(q.id)) return;
  q.answered = true; q.correct = correct; q.selectedId = id; questionReady = false;
  const hadStar = progress.stats[q.word.id]?.starEarned;
  recordFirstChoice(progress, q.word.id, correct);
  if (!hadStar && progress.stats[q.word.id]?.starEarned) { session.stars.add(q.word.id); toast(`★ ${q.word.english} 获得练习星`); }
  session.questions++; session.words.add(q.word.id);
  if (correct) { session.first++; feedbackRemaining = 1.4; }
  else session.mistakes++;
  audio.effect(correct ? 'correct' : 'wrong'); persist(); renderQuestion(); drawBattle();
  if (correct) await playQuestion(q);
  else { pauseReasons.add('feedback'); syncPause(); await showMistake(q); }
}

function updateMistakeContinue(): void {
  const button = document.querySelector<HTMLButtonElement>('#mistake-continue');
  if (button) { button.disabled = !mistakeDelayDone || !mistakeAudioDone; button.textContent = button.disabled ? '看一看，听完再继续…' : '记住了，继续守护'; }
}
async function showMistake(q: Question): Promise<void> {
  if (q !== question || q.correct || !q.answered) return;
  clearMistakeTimer(); mistakeDelayDone = false; mistakeAudioDone = false;
  const currentToken = ++token;
  audio.stop(); audioPlaying = true;
  showOverlay(`<span class="eyebrow">一起记住它</span><div class="mistake-word">${wordImage(q.word)}<h2>${q.word.english}</h2><p class="ipa">${q.word.ipa}</p><p>${q.word.chinese}</p></div><p>这次没有补弹。隔几题，我们再和它见面。</p><button id="mistake-continue" class="button primary" data-action="mistake-continue" disabled>看一看，听完再继续…</button>`);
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
  if (!mistakeDelayDone || !mistakeAudioDone || !pauseReasons.has('feedback') || document.hidden || window.innerHeight > window.innerWidth) return;
  clearMistakeTimer(); pauseReasons.delete('feedback');
  syncPause();
  if (battleSuspended) return;
  hideOverlay(); feedbackRemaining = 0; renderQuestion(); startLoop();
}

function pause(reason: PauseReason = 'manual'): void {
  if (view !== 'battle' || !battle || tutorStep >= 0 || battle.state.phase === 'lost') return;
  if (battle.state.phase === 'ready' && !assetsReady) return;
  pauseReasons.add(reason); syncPause(); clearMistakeTimer();
  token++; audio.stop(); audioPlaying = false; questionReady = false;
  persist();
  showOverlay(`<span class="eyebrow">TAKE A LITTLE BREAK</span><h2>花园等你回来</h2><div class="pause-flower">${image('sunflower')}</div><p>僵尸、阳光、冷却和时间都暂停啦。</p><button class="button primary" data-action="resume">继续守护</button><button class="button subtle" data-action="home">结束本局，返回花园</button>`);
}

async function resume(): Promise<void> {
  if (view !== 'battle' || !battle || storageStatus === 'conflict' || document.hidden || window.innerHeight > window.innerWidth) return;
  if (!assetsReady) return prepareBattle();
  const resumingBattle = battle;
  const currentToken = ++token;
  const stillCurrent = () => token === currentToken && view === 'battle' && battle === resumingBattle;
  try {
    await audio.unlock();
    if (!stillCurrent()) return;
    // Resource recovery must finish before clocks resume; ordinary pronunciation
    // still plays over an active battlefield after the assets are ready.
    if (pauseReasons.has('resource') && question) {
      await Promise.all([preloadImages([picture(question.word)]), audio.prepare([question.word])]);
    }
  } catch { if (stillCurrent()) audioFailure(); return; }
  if (!stillCurrent() || document.hidden || window.innerHeight > window.innerWidth) return;
  for (const reason of ['manual', 'background', 'portrait', 'resource'] as PauseReason[]) pauseReasons.delete(reason);
  syncPause();
  if (pauseReasons.has('feedback') && question) { await showMistake(question); return; }
  if (battleSuspended) return;
  const q = question; questionReady = false; audioPlaying = !!q;
  hideOverlay(); drawBattle(); startLoop();
  if (q) await playQuestion(q);
}

function audioFailure(): void {
  pauseReasons.add('resource'); syncPause(); clearMistakeTimer();
  token++; audio.stop(); audioPlaying = false; questionReady = false;
  showOverlay(`<h2>让我们先找回图片和声音</h2><p>资源暂时没有准备好，花园已经暂停。点下面的按钮重试。</p><button class="button primary" data-action="resume">重试声音并继续</button><button class="button subtle" data-action="home">返回花园</button>`);
}

function finish(): void {
  stopLoop();
  const won = battle?.state.phase === 'won';
  const firstClear = won && !reviewMode && !progress.completed.includes(currentLevel.id);
  if (won && !reviewMode) completeLevel(progress, currentLevel.id);
  persist(); audio.stop(); if (won) audio.effect('win');
  view = 'result'; token++; question = null;
  const reward = firstClear && currentLevel.id === 2 ? 'wall' : null;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="result-main"><div class="result-badge">${image(won ? 'trophy' : 'leaf')}</div><span class="eyebrow">${won ? 'GARDEN PROTECTED!' : 'A LITTLE PRACTICE, A LITTLE GROWTH'}</span><h1>${won ? '花园守住啦！' : '再试一次，会更熟悉'}</h1><p>${won ? '每一个选对的单词，都让花园更有力量。' : '单词已经记进图鉴，植物伙伴陪你重新出发。'}</p><div class="result-stats"><div><strong>${session.words.size}</strong><span>练习过的单词</span></div><div><strong>${session.first}</strong><span>首次选对</span></div><div><strong>${session.mistakes}</strong><span>一起复习</span></div><div><strong>${session.stars.size}</strong><span>新获得的练习星</span></div></div>${reward ? `<div class="unlock-card">${image(reward)}<div><span>新的植物伙伴</span><h3>${plantNames[reward as PlantKind]}已加入花园</h3><p>站在前面保护射手，让你多一点思考时间。</p></div></div>` : ''}<div class="practiced-words">${[...session.words].map(id => { const w = byId.get(id)!; return `<button data-action="word-audio" data-id="${id}" class="word-chip">${wordImage(w)}<span>${w.english}<small>${w.ipa}</small></span>${progress.stats[id]?.needsReview ? '<em>再练练</em>' : soundIcon}</button>`; }).join('')}</div><div class="result-actions">${won && !reviewMode && currentLevel.id < LEVELS.length ? `<button class="button primary" data-action="level" data-id="${currentLevel.id + 1}">去下一个花园</button>` : `<button class="button primary" data-action="retry">${won ? '再守护一次' : '重新挑战'}</button>`}${!won ? '<button class="button yellow" data-action="slow-retry">慢一点再试</button>' : ''}<button class="button subtle" data-action="home">回到花园</button></div></main>${footer()}</div>`;
}

function collection(): void {
  leave(); view = 'collection';
  const words = WORDS.filter(w => collectionTheme === 'all' || w.theme === collectionTheme);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="library-main"><div class="section-heading"><div><span class="eyebrow">MY LITTLE WORD COLLECTION</span><h1>我的单词图鉴</h1><p>听一听，认一认。每个单词都藏着一次小冒险。</p></div><div class="collection-total"><strong>${progress.seen.length}</strong><span>/ ${WORDS.length} 个词</span></div></div><div class="filter-tabs">${[['all', '全部单词'], ...Object.entries(THEMES)].map(([id, label]) => `<button class="${collectionTheme === id ? 'active' : ''}" data-action="filter" data-id="${id}">${label}</button>`).join('')}</div><div class="dictionary-grid">${words.map(w => { const seen = progress.seen.includes(w.id); return `<button class="dictionary-card theme-${w.theme} ${seen ? '' : 'undiscovered'}" data-action="word-audio" data-id="${w.id}" ${seen ? '' : 'disabled'}>${seen ? wordImage(w) : '<span class="unknown-word">?</span>'}<h2>${seen ? w.english : '等待发现'}</h2><span class="ipa">${seen ? w.ipa : '···'}</span><p>${seen ? w.chinese : '去花园认识新词吧'}</p><span class="word-status ${progress.stats[w.id]?.needsReview ? 'review' : ''}">${seen ? progress.stats[w.id]?.needsReview ? '需复习' : progress.stats[w.id]?.starEarned ? '★ 练习星 · 点我听' : '已见过 · 点我听' : '未遇见'}</span></button>`; }).join('')}</div></main>${footer()}</div>`;
}

function parent(): void {
  leave(); view = 'parent';
  const stats = Object.values(progress.stats);
  const total = stats.reduce((sum, s) => sum + s.attempts, 0);
  const correct = stats.reduce((sum, s) => sum + s.firstCorrect, 0);
  const weak = WORDS.filter(w => progress.stats[w.id]?.needsReview);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="parent-main"><div class="section-heading"><div><span class="eyebrow">A LITTLE WINDOW INTO THEIR GROWTH</span><h1>家长小站</h1><p>看见练习的过程，陪孩子慢慢积累。</p></div>${image('sunflower', 'parent-mascot')}</div><div class="parent-stats"><article><span>见过的单词</span><strong>${progress.seen.length}<small> / ${WORDS.length}</small></strong><p>包括战前学习与图鉴记录</p></article><article><span>首次选词正确</span><strong>${total ? Math.round(correct / total * 100) + '%' : '—'}</strong><p>${correct} / ${total} 道作答题目</p></article><article><span>实际战斗练习</span><strong>${Math.floor(progress.seconds / 60)}<small> 分 ${Math.floor(progress.seconds % 60)} 秒</small></strong><p>不包含暂停和后台时间</p></article></div><section class="review-section"><div><span class="eyebrow">A LITTLE MORE PRACTICE</span><h2>${weak.length ? '这些单词，再陪它们玩一次' : '再和认识的单词见个面'}</h2><p>${weak.length ? `${weak.length} 个词最近答错需要复习，下一关也会适量复现。` : eligibleReviewWords(WORDS, progress).length ? '没有待复习记录。已认识的单词也可以再练一次。' : '先在一个主题里认识至少三个词，再来一起复习。'}</p></div><button class="button primary" data-action="review" ${eligibleReviewWords(WORDS, progress).length ? '' : 'disabled'}>开始${weak.length ? '薄弱词' : '单词'}复习</button></section><div class="progress-table-wrap"><table><thead><tr><th>单词</th><th>作答题次</th><th>首次选对</th><th>练习星 / 旧版提示</th><th>最近情况</th></tr></thead><tbody>${WORDS.filter(w => progress.seen.includes(w.id)).map(w => { const s = progress.stats[w.id]; return `<tr><td><button class="table-word" data-action="word-audio" data-id="${w.id}">${wordImage(w)}<span><b>${w.english}</b><small class="ipa">${w.ipa}</small></span></button></td><td>${s?.attempts ?? 0}</td><td>${s?.firstCorrect ?? 0}</td><td>${s?.starEarned ? '★' : '—'} / ${s?.assisted ?? 0}</td><td><span class="word-status ${s?.needsReview ? 'review' : ''}">${s ? s.needsReview ? '需复习' : '最近首次选对' : '已见过'}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty-state">还没有学习记录。从第一个花园开始吧。</td></tr>'}</tbody></table></div><div class="parent-notes"><p>每词累计两次间隔正确获得练习星；以后答错保留星星，重新列入复习。练习星不表示已经掌握。</p><p>这里记录的是<strong>图片与声音辅助下的选词表现</strong>，不等同于独立认读、听力或音标掌握程度。</p><p>进度只保存在当前浏览器。清除网站数据或更换浏览器后，记录不会自动同步。</p><p>${saveMessage() || '本机记录可用。每次作答后自动保存，失败重试不清空学习记录。'}</p></div></main>${footer()}</div>`;
}

function toast(message: string): void {
  document.querySelector('.toast')?.remove();
  const element = document.createElement('div'); element.className = 'toast'; element.setAttribute('role', 'status'); element.textContent = message;
  app.append(element); setTimeout(() => element.remove(), 2700);
}

function checkOrientation(): void {
  const portrait = window.innerHeight > window.innerWidth;
  if (view === 'battle' && portrait && battle && ['playing', 'paused', 'won'].includes(battle.state.phase) && !pauseReasons.has('portrait')) pause('portrait');
  document.querySelector('#rotate-notice')?.classList.toggle('visible', portrait);
}

app.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLElement>('[data-action]');
  if (!button || button instanceof HTMLButtonElement && button.disabled) return;
  const action = button.dataset.action; const id = button.dataset.id ?? '';
  if (storageStatus === 'conflict' && action !== 'reload') { toast(saveMessage()); return; }
  if (view === 'battle' && document.querySelector('.overlay-backdrop') && !button.closest('.overlay-backdrop')) return;
  if (action === 'reload') window.location.reload();
  else if (action === 'home') home();
  else if (action === 'level') void openLevel(Number(id));
  else if (action === 'collection') collection();
  else if (action === 'parent') parent();
  else if (action === 'filter') { collectionTheme = id; collection(); }
  else if (action === 'sound') {
    progress.sfx = !progress.sfx; audio.sfx = progress.sfx; persist();
    button.setAttribute('aria-label', `${progress.sfx ? '关闭' : '开启'}游戏音效`);
    button.innerHTML = soundIcon + (progress.sfx ? '' : '<i class="muted-mark"></i>');
    toast(progress.sfx ? '游戏音效已开启' : '游戏音效已关闭，单词仍可点读');
  }
  else if (action === 'word-audio') { const w = byId.get(id); if (w && progress.seen.includes(id)) void audio.say(w).catch(() => toast('声音加载失败，请检查网络后再点一次')); }
  else if (action === 'learn-audio') { if (!learnReady) renderLearn(); else void audio.say(currentWords[learnIndex]).catch(() => toast('声音播放失败，请重试')); }
  else if (action === 'learn-next' && learnReady) { if (++learnIndex >= currentWords.length) void prepareBattle(); else renderLearn(); }
  else if (action === 'retry-load') void prepareBattle();
  else if (action === 'begin') begin();
  else if (action === 'pause') pause();
  else if (action === 'resume') void resume();
  else if (action === 'answer') void answer(id);
  else if (action === 'mistake-continue') continueMistake();
  else if (action === 'collect-sun' && battle && !battleSuspended && !document.hidden && window.innerWidth >= window.innerHeight) { if (battle.collectSun(id)) drawBattle(); }
  else if (action === 'shovel' && !battleSuspended && tutorStep < 0) { selectedPlant = selectedPlant === 'shovel' ? null : 'shovel'; drawBattle(); }
  else if (action === 'question-audio' && question && !question.answered && !audioPlaying && battle?.state.phase === 'playing') {
    void playQuestion(question);
  }
  else if (action === 'select-plant' && !battleSuspended && tutorStep < 0 && window.innerWidth >= window.innerHeight && Object.hasOwn(PLANT_RULES, id) && plantUnlocked(id as PlantKind)) { selectedPlant = selectedPlant === id ? null : id as PlantKind; drawBattle(); }
  else if (action === 'plant' && battle && !battleSuspended && tutorStep < 0 && window.innerWidth >= window.innerHeight && selectedPlant) {
    const [row, col] = id.split(',').map(Number);
    if (selectedPlant === 'shovel') { if (battle.removePlant(row, col)) { selectedPlant = null; drawBattle(); } }
    else if (battle.plant(selectedPlant, row, col)) { audio.effect('plant'); drawBattle(); }
    else toast(battle.state.plants.some(p => p.row === row && p.col === col) ? '这里已经有植物啦，选一块空地吧' : battle.state.cardCooldowns[selectedPlant] > 0 ? '植物卡片还在冷却，等一会儿再种' : '阳光还不够，点掉落的阳光来收集');
  }
  else if (action === 'review') void openLevel(1, true);
  else if (action === 'retry') void openLevel(currentLevel.id, reviewMode, slowMode);
  else if (action === 'slow-retry') void openLevel(currentLevel.id, reviewMode, true);
  else if (action === 'tutorial-next') { tutorStep++; renderTutorial(); }
  else if (action === 'tutorial-done') { progress.tutorialDone = true; tutorStep = -1; persist(); audio.stop(); hideOverlay(); }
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
      battle.update(dt);
      const active = battle.state.elapsed - before;
      progress.seconds += active; savedSeconds += active;
      if (savedSeconds >= 5) { savedSeconds = 0; persist(); }
    }
    if (battle.state.phase === 'playing' || battle.state.phase === 'won') feedbackRemaining = Math.max(0, feedbackRemaining - dt);
    if (battle.state.phase === 'lost' || battle.state.phase === 'won' && feedbackRemaining === 0 && !audioPlaying) finish();
    else if ((!question || question.answered && feedbackRemaining === 0 && !audioPlaying) && battle.canAsk) nextQuestion();
    if (view === 'battle') drawBattle();
  }
  if (view === 'battle' && battle && !battleSuspended && ['playing', 'won'].includes(battle.state.phase)) frameId = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (view === 'battle') pause('background');
  if (view === 'learn' && !learnReady) {
    token++;
    document.querySelector('#learn-status')!.textContent = '声音已暂停，回来后点“再听一遍”继续';
  }
  audio.stop(); persist();
});
window.addEventListener('pagehide', persist);
window.addEventListener('resize', checkOrientation);
window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || event.key !== null && (event.key !== STORAGE_KEY || event.oldValue === event.newValue)) return;
  storageStatus = 'conflict';
  if (view === 'battle') pause('storage');
  token++; stopLoop(); battleSuspended = true;
  audio.stop();
  const warning = document.querySelector('#save-warning');
  if (warning) warning.textContent = saveMessage();
  if (view === 'battle') showOverlay(`<h2>另一页面更新了进度</h2><p>${saveMessage()}</p><button class="button primary" data-action="reload">刷新并载入记录</button>`);
  else toast(saveMessage());
});
home();
