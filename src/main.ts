import './style.css';
import './board.css';
import './study.css';
import { WORDS, LEVELS, THEMES } from './content.ts';
import type { Word, Level } from './content.ts';
import { Battle, PLANT_RULES } from './battle.ts';
import type { PlantKind } from './battle.ts';
import { AudioBus } from './audio.ts';
import { BattleRenderer } from './renderer.ts';
import { preloadImages } from './assets.ts';
import { QuestionDeck, selectReviewWords, eligibleReviewWords } from './questions.ts';
import type { Question } from './questions.ts';
import { freshProgress, loadProgress, saveProgress, markSeen, recordFirstChoice, completeLevel, growthStage, studySummary, STORAGE_KEY } from './progress.ts';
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

type View = 'home' | 'learn' | 'battle' | 'practice' | 'collection' | 'parent' | 'result';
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
let lastTip = '';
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
function newSession() {
  return { first: 0, questions: 0, words: new Set<string>(), stars: new Set<string>() };
}
let session = newSession();
let renderer: BattleRenderer | null = null;

const asset = (name: string) => `${base}assets/${name}.svg`;
const picture = (word: Word) => `${base}${word.image}`;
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
    <nav>${back ? '<button class="nav-button" data-action="home">返回花园</button>' : ''}<button class="nav-button ${view === 'collection' ? 'active' : ''}" data-action="collection">${image('leaf')}单词图鉴 <span id="seen-count">${progress.seen.length}/${WORDS.length}</span></button><button class="nav-button ${view === 'parent' ? 'active' : ''}" data-action="parent">家长小站</button><button class="icon-button" data-action="sound" aria-label="${progress.sfx ? '关闭' : '开启'}游戏音效" title="游戏音效；单词读音始终可播放">${soundIcon}${progress.sfx ? '' : '<i class="muted-mark"></i>'}</button></nav></header>`;
}

function footer(): string {
  return `<div id="overlay-root"></div><footer class="site-footer"><span>${image('seed')}一个单词，一点成长。</span><span>原创像素花园 <i>·</i> <a href="${base}ASSET-LICENSES.md" target="_blank" rel="noopener">声音来源</a></span></footer><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p>`;
}

function leave(): void {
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

function home(): void {
  leave(); view = 'home';
  const next = LEVELS.find(l => !progress.completed.includes(l.id));
  const practiceSize = Math.min(5, eligibleReviewWords(WORDS, progress).length);
  const adventure = next ? `<button class="button primary large" data-action="level" data-id="${next.id}">${image('seed')} ${progress.completed.length ? '继续冒险' : '开始守护'}</button>` : '';
  const practice = practiceSize ? `<button class="button ${next ? 'yellow' : 'primary large'}" data-action="practice">${image('leaf')} 轻松练 ${practiceSize} 词</button>` : '';
  app.innerHTML = `<div class="site-wrap">${header()}<main class="home-main">
    <section class="hero"><div class="hero-copy"><span class="eyebrow"><i></i> LITTLE WORDS. BIG ADVENTURES.</span><h1>小小单词，<br><em>大大守护力。</em></h1><p>看图、听音、选单词。<br>${practiceSize ? '想慢慢练？选轻松练，不用守护花园。' : '和植物伙伴一起，守护你的像素花园。'}</p><div class="hero-actions">${adventure}${practice || '<span class="session-note">随时可暂停<br><small>慢慢想，也没关系</small></span>'}</div><div class="hero-facts"><span><b>${WORDS.length}</b> 个生活单词</span><span><b>${LEVELS.length}</b> 个花园关卡</span><span><b>3</b> 位植物伙伴</span></div></div>
    <div class="hero-scene" aria-label="像素植物守护花园"><div class="scene-sky"><span class="cloud cloud-one"></span><span class="cloud cloud-two"></span><span class="scene-sun">${image('sun')}</span><span class="scene-label">YOUR LITTLE GARDEN</span></div><div class="scene-fence"></div><div class="scene-lawn"><span class="ground-flower f1">✦</span><span class="ground-flower f2">✦</span><span class="ground-flower f3">✦</span><div class="scene-character scene-shooter">${image('shooter')}</div><div class="scene-character scene-flower">${image('sunflower')}</div><div class="scene-character scene-wall">${image('wall')}</div><div class="scene-character scene-zombie">${image('zombie')}</div><i class="demo-pea"></i><div class="scene-answer">${wordImage(WORDS[0])}<span><b>${WORDS[0].english}</b><small>${WORDS[0].ipa}</small></span><i>✓</i></div><div class="garden-sign">答对啦！弹药 +1</div></div><div class="scene-bottom">${image('leaf')} 学会一个词，守护一片绿。</div></div></section>
    <section class="worlds"><div class="section-heading"><div><span class="eyebrow">CHOOSE YOUR ADVENTURE</span><h2>今天，去哪个花园？</h2></div><span class="progress-note">已完成 <b>${progress.completed.length}</b> / ${LEVELS.length} 关</span></div><div class="level-grid">${LEVELS.map(level => {
      const unlocked = level.id === 1 || progress.completed.includes(level.id - 1) || progress.completed.includes(level.id);
      const done = progress.completed.includes(level.id);
      const sample = byId.get(level.wordIds[0])!;
      return `<button class="level-card theme-${level.theme} ${unlocked ? '' : 'locked'} ${done ? 'completed' : ''}" data-action="level" data-id="${level.id}" ${unlocked ? '' : 'disabled'}><span class="level-top"><span>${String(level.id).padStart(2, '0')}</span><span>${done ? '✓ 已守护' : unlocked ? '可以出发' : '待解锁'}</span></span><div class="level-art">${wordImage(sample)}${wordImage(byId.get(level.wordIds[1])!)}</div><h3>${level.title}</h3><p>${unlocked ? '5 个单词 · ' + level.totalZombies + ' 位来客' : '完成上一关后开启'}</p><div class="level-track"><i style="width:${done ? 100 : level.wordIds.filter(id => progress.seen.includes(id)).length * 20}%"></i></div></button>`;
    }).join('')}</div></section></main>${footer()}</div>`;
}

async function openLevel(id: number, review = false, slow = false): Promise<void> {
  if (!LEVELS.some(level => level.id === id)) return;
  if (!review && id > 1 && !progress.completed.includes(id - 1) && !progress.completed.includes(id)) return;
  leave();
  currentLevel = LEVELS.find(l => l.id === id) ?? LEVELS[0];
  reviewMode = review; slowMode = slow;
  currentWords = review ? selectReviewWords(WORDS, progress) : currentLevel.wordIds.map(id => byId.get(id)!);
  if (currentWords.length < 3) { parent(); toast('先在一个主题里认识至少三个词，再来复习吧'); return; }
  session = newSession();
  learnIndex = 0;
  if (review) return prepareBattle();
  view = 'learn'; renderLearn();
}

function renderLearn(): void {
  const word = currentWords[learnIndex];
  learnReady = false;
  const currentToken = ++token;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="learn-main"><div class="learn-heading"><span class="eyebrow">MEET YOUR NEW WORDS</span><h1>先和新单词打个招呼</h1><p>${currentLevel.title} · 学习时没有僵尸，放心慢慢听</p></div><div class="learn-card theme-${word.theme}"><div class="learn-picture">${wordImage(word, '', word.chinese)}<span class="word-number">${String(learnIndex + 1).padStart(2, '0')} / 05</span></div><div class="learn-copy"><span class="eyebrow">${themeNames[word.theme]}</span><h2>${word.english}</h2><p class="ipa">${word.ipa}</p><p class="translation">${word.chinese}</p><button class="button listen" data-action="learn-audio">${soundIcon} 再听一遍</button><span class="audio-status" id="learn-status">正在准备声音…</span></div></div><div class="learn-navigation"><div class="learning-dots">${currentWords.map((_, i) => `<span class="${i === learnIndex ? 'current' : i < learnIndex ? 'done' : ''}"></span>`).join('')}</div><button class="button primary" data-action="learn-next" disabled id="learn-next">${learnIndex === currentWords.length - 1 ? '认识啦，去布阵！' : '认识下一个'}</button></div></main>${footer()}</div>`;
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

async function prepareBattle(): Promise<void> {
  leave(); view = 'battle';
  assetsReady = false; lastQuestionAt = -Infinity; savedSeconds = 0;
  const { rows, totalZombies, spawnInterval } = reviewMode ? LEVELS[0] : currentLevel;
  battle = new Battle({ rows, totalZombies, spawnInterval, slow: slowMode });
  deck = new QuestionDeck(currentWords, WORDS, progress);
  selectedPlant = 'shooter'; lastTip = ''; questionReady = false; feedbackRemaining = 0;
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
  app.innerHTML = `<main class="play-shell"><header class="play-header"><button class="play-logo" data-action="pause">${image('sunflower')}<span>${reviewMode ? '温习小花园' : currentLevel.title}<small>${slowMode ? '慢一点模式' : 'WORD GARDEN'}</small></span></button><div class="wave-meter"><span id="wave-label">准备防线</span><div><i id="wave-fill"></i></div></div><div class="ammo-counter"><span>共享弹药</span><strong id="ammo-count">0 / 12</strong></div><button class="sun-counter gather-all" data-action="gather-all">${image('sun')}<strong id="sun-count">0</strong><span id="gather-hint">收取</span></button><button class="icon-button pause-button" data-action="pause" aria-label="暂停游戏">Ⅱ</button></header>
    <div class="battle-layout"><aside class="plant-tray"><span class="tray-title">植物伙伴</span>${(['shooter', 'sunflower', 'wall'] as PlantKind[]).map(kind => `<button class="plant-card ${selectedPlant === kind ? 'selected' : ''} ${plantUnlocked(kind) ? '' : 'unavailable'}" data-action="select-plant" data-id="${kind}" ${plantUnlocked(kind) ? '' : 'disabled'}>${image(kind)}<strong>${plantNames[kind]}</strong><span>${plantUnlocked(kind) ? image('sun') + PLANT_RULES[kind].cost : '第 2 关后解锁'}</span><small class="card-cooldown"></small></button>`).join('')}<button class="shovel-card" data-action="shovel" aria-label="选择铲子，免费移除一株植物">${image('shovel')}<span>铲子</span></button></aside>
    <section class="board-wrap"><div class="board-caption"><span id="battle-tip">捡阳光，种花攒钱，再种射手守住来敌道路</span><span id="enemy-warning" role="status"></span></div><div class="battle-board" id="battle-board" style="--rows:${b.state.rows};--cols:${b.state.cols + 1}"><div class="board-tiles">${Array.from({ length: b.state.rows * (b.state.cols + 1) }, (_, i) => { const row = Math.floor(i / (b.state.cols + 1)), col = i % (b.state.cols + 1); return col < b.state.cols ? `<button class="plant-slot" data-action="plant" data-id="${row},${col}" aria-label="第${row + 1}路第${col + 1}格种植"><span>＋</span></button>` : '<div class="entry-path"></div>'; }).join('')}</div><div class="battle-entities" id="battle-entities" aria-hidden="true"></div><div class="sun-entities" id="sun-entities"></div><div class="rescue-lanes">${b.state.rescues.map((_, row) => `<span class="rescue" data-row="${row}" style="top:${(row + .5) / b.state.rows * 100}%" title="第 ${row + 1} 路还有一次救援">${image('mower')}</span>`).join('')}</div><div class="fence-edge"></div></div><div class="board-bottom"><span id="battle-event" role="status">点阳光收集 · 每路一次救援</span><span>答对 +1 发 · 射手同路自动攻击</span></div></section></div>
    <section class="question-panel" id="question-panel"><div class="ready-illustration">${image('seed')}</div><div class="ready-copy"><span class="eyebrow">READY, LITTLE GARDENER?</span><h2>从一片空草坪开始</h2><p>点阳光攒到 100 → 选豆豆射手 → 点亮起的空格。也可以先种阳光花。</p></div><button class="button primary large" data-action="begin">开始守护</button></section><div id="overlay-root"></div><div class="rotate-notice" id="rotate-notice">${image('leaf')}<h2>把平板横过来</h2><p>横屏才能看见完整花园。游戏已暂停。</p></div><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p></main>`;
  renderer = new BattleRenderer(document, image); drawBattle(); checkOrientation();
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

function battleTip(b: Battle): string {
  const state = b.state;
  if (selectedPlant === 'shovel') return '点一株植物移除 · 不退还阳光';
  if (b.focus === 'listening') return '安心听，花园暂停了';
  if (b.focus === 'thinking') return '慢慢想，花园正在慢速前进';
  if (state.plants.length === state.rows * state.cols) return '草坪种满了，想换植物可以用铲子';
  if (!selectedPlant) return '选左侧的植物，再点亮起的空格';
  const name = plantNames[selectedPlant];
  const remaining = Math.ceil(state.cardCooldowns[selectedPlant]);
  const cost = PLANT_RULES[selectedPlant].cost - state.sun;
  if (remaining) return `${name}还要等 ${remaining} 秒，可以先选别的植物`;
  if (cost > 0) return `再收 ${cost} 阳光就能种${name}`;
  if (selectedPlant === 'sunflower' && !state.plants.some(p => p.kind === 'shooter') && state.sun >= 100)
    return '点射手卡开始布防，也可以继续种花';
  if (selectedPlant === 'sunflower') return '点亮格种花 · 每 15 秒多一颗阳光';
  if (selectedPlant === 'wall') return '点射手前面的亮格，种坚果挡住来客';
  return `已选${name} · 点亮起的空格种下`;
}

function drawBattle(): void {
  if (!battle || view !== 'battle') return;
  renderer?.draw(battle.state, selectedPlant, battleSuspended);
  if (battle.state.phase !== 'playing') return;
  const tip = battleTip(battle);
  if (tip === lastTip) return;
  lastTip = tip;
  document.querySelector('#battle-tip')!.textContent = tip;
}

function begin(): void {
  if (!battle || battle.state.phase !== 'ready' || !assetsReady || document.hidden || window.innerHeight > window.innerWidth || document.querySelector('.overlay-backdrop')) return;
  battle.start();
  drawBattle();
  renderWaiting();
  startLoop();
}

function renderWaiting(): void {
  const panel = document.querySelector('#question-panel');
  if (panel) panel.innerHTML = `<div class="ready-illustration">${image('sun')}</div><div class="ready-copy"><h2>攒够 100 阳光，再种射手</h2><p>可以点顶部一次收齐。选豆豆射手，再点亮格。种下后听单词，答对补 1 发。</p></div>`;
}

function startPractice(makeUp = false): void {
  const words = makeUp ? currentWords : selectReviewWords(WORDS, progress);
  if (words.length < 3) { toast('先在同一主题认识三个词吧'); return; }
  leave(); view = 'practice';
  currentWords = words;
  deck = new QuestionDeck(words, WORDS, progress);
  if (makeUp) deck.prioritizeMissed(session.words);
  session = newSession();
  app.innerHTML = `<div class="site-wrap"><main class="practice-main">
    <header class="practice-heading"><h1>${image('leaf')} 轻松练</h1>
      <strong id="practice-count" aria-live="polite"></strong><button class="button subtle" data-action="home">返回花园</button></header>
    <section class="question-panel" id="question-panel"></section>
    <div class="practice-footer" id="practice-footer"></div>
    </main>${footer()}</div>`;
  advancePractice();
}

function advancePractice(): void {
  if (view !== 'practice' || !deck || battleSuspended || audioPlaying || document.hidden || question && !question.answered) return;
  if (session.questions === currentWords.length) {
    leave(); view = 'result';
    app.innerHTML = `<div class="site-wrap">${header(true)}<main class="result-main">
      <div class="result-badge">${image('sunflower')}</div><h1>今天又练了 ${session.words.size} 个词</h1>
      <p>点单词可以再听一次。明天来看看，还认得哪些？</p>
      ${sessionReport()}<button class="button primary" data-action="home">回到花园</button>
    </main>${footer()}</div>`;
    return;
  }
  question = deck.next();
  document.querySelector('#practice-count')!.textContent = `第 ${session.questions + 1} / ${currentWords.length} 题`;
  void playQuestion(question);
}

function renderQuestion(): void {
  const q = question; if (!q) return;
  const panel = document.querySelector('#question-panel'); if (!panel) return;
  const practice = view === 'practice';
  const prompt = q.answered ? q.correct ? practice ? '✓ 选对啦！' : '✓ 选对啦！共享弹药 +1' : '再听听这个词'
    : questionReady ? '看图片，听声音，只选一次' : '先听完单词，再作答';
  panel.className = `question-panel ${q.correct ? 'correct-panel' : ''}`;
  panel.innerHTML = `<div class="question-prompt">${wordImage(q.word, 'target-picture', '题目图片')}<button class="listen-circle" data-action="question-audio" aria-label="再听一次题目单词" ${q.answered || !questionReady ? 'disabled' : ''}>${soundIcon}</button></div>
    <div class="question-content"><div class="question-instruction"><span role="status">${prompt}</span><small>${q.answered ? q.word.chinese + (practice ? '' : ' · 可以捡阳光、布阵') : '美式发音 · 音标小帮手'}</small></div>
    <div class="answer-options">${q.options.map(w => `<button class="answer-option ${q.answered && w.id === q.selectedId && !q.correct ? 'wrong' : ''} ${q.answered && w.id === q.word.id ? 'right' : ''}" data-action="answer" data-id="${w.id}" ${q.answered || !questionReady ? 'disabled' : ''}><b lang="en">${w.english}</b><span class="ipa">${w.ipa}</span>${q.answered && w.id === q.word.id ? '<i>✓</i>' : ''}</button>`).join('')}</div></div>`;
  if (practice) document.querySelector('#practice-footer')!.innerHTML = q.correct ?
    `<button class="button primary" data-action="practice-next" ${audioPlaying ? 'disabled' : ''}>${session.questions === currentWords.length ? '看看收获' : '下一个词'}</button>`
    : '这里没有来客，想多久都可以。';
}

function nextQuestion(): void {
  if (!battle?.canAsk || !deck || battle.state.elapsed - lastQuestionAt < 8) return;
  question = deck.next(); lastQuestionAt = battle.state.elapsed;
  battle.beginQuestion();
  void playQuestion(question);
}

async function playQuestion(q: Question): Promise<void> {
  const currentToken = token;
  questionReady = false; audioPlaying = true; renderQuestion();
  try {
    const [, completed] = await Promise.all([preloadImages([picture(q.word)]), audio.say(q.word)]);
    if (!completed || token !== currentToken || question !== q) return;
    if (!q.answered) battle?.finishPrompt();
    audioPlaying = false; questionReady = !q.answered && !battleSuspended; renderQuestion();
  } catch { if (token === currentToken && question === q) audioFailure(); }
}

async function answer(id: string): Promise<void> {
  const q = question;
  if (!q || q.answered || !questionReady || battleSuspended || document.hidden || !q.options.some(w => w.id === id)) return;
  if (view !== 'practice' && battle?.state.phase !== 'playing') return;
  const correct = id === q.word.id;
  if (correct && battle && !battle.grantAmmo(q.id)) return;
  battle?.endQuestion();
  q.answered = true; q.correct = correct; q.selectedId = id; questionReady = false;
  const hadStar = progress.stats[q.word.id]?.starEarned;
  recordFirstChoice(progress, q.word.id, correct, Date.now(), id);
  if (!hadStar && progress.stats[q.word.id]?.starEarned) { session.stars.add(q.word.id); toast(`★ ${q.word.english} 获得练习星`); }
  session.questions++; session.words.add(q.word.id);
  if (correct) { session.first++; if (battle) feedbackRemaining = 1.4; }
  audio.effect(correct ? 'correct' : 'wrong'); persist(); drawBattle();
  if (correct) await playQuestion(q);
  else { renderQuestion(); pauseReasons.add('feedback'); syncPause(); await showMistake(q); }
}

function updateMistakeContinue(): void {
  const button = document.querySelector<HTMLButtonElement>('#mistake-continue');
  if (button) {
    button.disabled = audioPlaying || !mistakeDelayDone || !mistakeAudioDone;
    button.textContent = button.disabled ? '看一看，听完再继续…' : view === 'practice' ? '继续练习' : '继续守护';
  }
  document.querySelectorAll<HTMLButtonElement>('.compare-word').forEach(el => { el.disabled = audioPlaying || !mistakeAudioDone; });
}

async function replayMistake(id: string): Promise<void> {
  if (!mistakeAudioDone || audioPlaying || !pauseReasons.has('feedback') || pauseReasons.size > 1 || document.hidden) return;
  const q = question;
  if (!q || (id !== q.word.id && id !== q.selectedId)) return;
  const currentToken = token;
  audioPlaying = true; updateMistakeContinue();
  try {
    if (!await audio.say(byId.get(id)!) || token !== currentToken || question !== q) return;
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
  audio.stop(); audioPlaying = true;
  const compare = (word: Word, label: string) => `<button class="compare-word" data-action="compare" data-id="${word.id}" disabled>
    <small>${label} ${soundIcon}</small>${wordImage(word, '', word.chinese)}<b lang="en">${word.english}</b><span class="ipa">${word.ipa}</span><span>${word.chinese}</span></button>`;
  showOverlay(`<h2>听一听，哪里不一样？</h2><div class="compare-pair">
    ${compare(q.word, '题目里的词')}${compare(byId.get(q.selectedId)!, '刚才选的词')}</div>
    <p>${view === 'practice' ? '' : '这题没有补弹。'}点两张卡片，可以分开听。</p>
    <button id="mistake-continue" class="button primary" data-action="mistake-continue" disabled>看一看，听完再继续…</button>`);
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
  const stillCurrent = () => token === currentToken && (view === 'practice' || view === 'battle');
  try {
    await audio.unlock();
    if (!stillCurrent()) return;
    if (pauseReasons.has('resource') && question) {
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
  if (q) await playQuestion(q);
}

function audioFailure(): void {
  pauseReasons.add('resource'); syncPause(); clearMistakeTimer();
  token++; audio.stop(); audioPlaying = false; questionReady = false;
  showOverlay(`<h2>让我们先找回图片和声音</h2><p>资源暂时没有准备好，花园已经暂停。点下面的按钮重试。</p><button class="button primary" data-action="resume">重试声音并继续</button><button class="button subtle" data-action="home">返回花园</button>`);
}

function sessionReport(rescues?: number): string {
  return `<div class="result-stats">
      <div><strong>${session.words.size}</strong><span>练过的不同单词</span></div>
      <div><strong>${session.questions ? session.first + ' / ' + session.questions : '—'}</strong><span>答对题数 / 总题数</span></div>
      <div><strong>${session.stars.size}</strong><span>新获得的练习星</span></div>
      ${rescues === undefined ? '' : `<div><strong>${rescues}</strong><span>小推车救援次数</span></div>`}
    </div><div class="practiced-words">${[...session.words].map(id => {
      const w = byId.get(id)!;
      return `<button data-action="word-audio" data-id="${id}" class="word-chip">${wordImage(w)}<span>${w.english}<small class="ipa">${w.ipa}</small></span>${progress.stats[id]?.needsReview ? '<em>再练练</em>' : soundIcon}</button>`;
    }).join('')}</div>`;
}

function finish(): void {
  stopLoop();
  const state = battle!.state;
  const won = state.phase === 'won';
  const firstClear = won && !reviewMode && !progress.completed.includes(currentLevel.id);
  if (won && !reviewMode) completeLevel(progress, currentLevel.id);
  persist(); audio.stop(); if (won) audio.effect('win');
  renderer?.dispose(); renderer = null;
  view = 'result'; token++; question = null; audioPlaying = false;
  const rescues = state.rescues.filter(available => !available).length;
  const missed = currentWords.filter(w => !session.words.has(w.id)).length;
  const breached = state.zombies.reduce((first, z) => z.x < first.x ? z : first, { x: Infinity, row: -1 });
  const advice = !won && breached.row >= 0 ? `第 ${breached.row + 1} 路的小车用过了。下次看到预警，先保护没有小车的路。`
    : !session.questions ? '这次还没有答题。种下射手就能开始练单词。'
    : rescues ? `小车帮了 ${rescues} 次忙。下次看好预警，优先保护小车用过的那一路。`
    : '每条路的小车都还在！点下面的词，还能再听一遍。';
  const next = won && !reviewMode && currentLevel.id < LEVELS.length;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="result-main">
    <div class="result-badge">${image(won ? 'trophy' : 'leaf')}</div>
    <h1>${won ? '花园守住啦！' : '再试一次，会更熟悉'}</h1><p>${advice}</p>
    ${sessionReport(rescues)}
    ${firstClear && currentLevel.id === 2 ? `<div class="unlock-card">${image('wall')}<div><span>新的植物伙伴</span><h3>坚果守卫已加入花园</h3><p>站在前面保护射手，让你多一点思考时间。</p></div></div>` : ''}
    ${missed ? `<p>这组还有 ${missed} 个词没练到。想把这组练一遍吗？</p>` : ''}
    <div class="result-actions">
      ${missed ? `<button class="button yellow" data-action="practice-level">补练这组 ${currentWords.length} 词</button>` : ''}
      ${next ? `<button class="button primary" data-action="level" data-id="${currentLevel.id + 1}">去下一个花园</button>`
        : `<button class="button primary" data-action="retry">${won ? '再守护一次' : '重新挑战'}</button>`}
      ${!won ? '<button class="button yellow" data-action="slow-retry">慢一点再试</button>' : ''}
      <button class="button subtle" data-action="home">回到花园</button>
    </div></main>${footer()}</div>`;
}

function growth(id: string): string {
  const s = progress.stats[id];
  const stage = growthStage(s);
  const label = ['种子', '发芽', '长叶', '开花', '结果'][stage];
  return `<span class="growth">${image(['seed', 'leaf', 'sunflower', 'flower', 'words/apple'][stage])}${label}<i style="--stage:${stage}"></i></span>
    <span class="word-status ${s?.needsReview ? 'review' : ''}">${s?.starEarned ? '★ ' : ''}${s?.needsReview ? '再练练' : '点我听'}</span>`;
}

function collection(): void {
  leave(); view = 'collection';
  const words = WORDS.filter(w => collectionTheme === 'all' || w.theme === collectionTheme);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="library-main"><div class="section-heading"><div><span class="eyebrow">MY LITTLE WORD COLLECTION</span><h1>我的单词图鉴</h1><p>点单词听读音。隔天第一次选对，单词会开花，再有一天选对就能结果。</p></div><div class="collection-total"><strong>${progress.seen.length}</strong><span>/ ${WORDS.length} 个词</span></div></div><div class="filter-tabs">${[['all', '全部单词'], ...Object.entries(THEMES)].map(([id, label]) => `<button class="${collectionTheme === id ? 'active' : ''}" data-action="filter" data-id="${id}">${label}</button>`).join('')}</div><div class="dictionary-grid">${words.map(w => { const seen = progress.seen.includes(w.id); return `<button class="dictionary-card theme-${w.theme} ${seen ? '' : 'undiscovered'}" data-action="word-audio" data-id="${w.id}" ${seen ? '' : 'disabled'}>${seen ? wordImage(w) : '<span class="unknown-word">?</span>'}<h2>${seen ? w.english : '等待发现'}</h2><span class="ipa">${seen ? w.ipa : '···'}</span><p>${seen ? w.chinese : '去花园认识新词吧'}</p>${seen ? growth(w.id) : '<span class="word-status">未遇见</span>'}</button>`; }).join('')}</div></main>${footer()}</div>`;
}

function parent(): void {
  leave(); view = 'parent';
  const stats = Object.values(progress.stats);
  const total = stats.reduce((sum, s) => sum + s.attempts, 0);
  const correct = stats.reduce((sum, s) => sum + s.firstCorrect, 0);
  const today = studySummary(progress);
  const ready = eligibleReviewWords(WORDS, progress).length >= 3;
  const summary = (title: string, value: string | number, note: string) =>
    `<article><span>${title}</span><strong>${value}</strong><p>${note}</p></article>`;
  const pair = (id: string) => `<button class="word-chip" data-action="word-audio" data-id="${id}">${wordImage(byId.get(id)!)}${byId.get(id)!.english}${soundIcon}</button>`;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="parent-main">
    <div class="section-heading"><div><span class="eyebrow">A LITTLE WINDOW INTO THEIR GROWTH</span><h1>家长小站</h1>
    <p>先看今天练过哪些词，再看隔天第一次还能认出多少。</p></div>${image('sunflower', 'parent-mascot')}</div>
    <div class="parent-stats">
      ${summary('今天练过的不同单词', today.todayWords, today.todayAttempts ? `今天答对 ${today.todayCorrect} / ${today.todayAttempts} 题` : '今天还没有作答')}
      ${summary('隔天首答选对的词', today.delayedAttempts ? `${today.delayedCorrect} / ${today.delayedAttempts}` : '—', today.delayedAttempts ? '以前练过的词，今天仅计第一次作答' : '今天还没练到以前答过的词')}
      ${summary('建议复习的词', today.due, '包含答错和到期的词，重复只算一次')}
    </div>
    <section class="review-section"><div><h2>${today.due ? '先练几个需要回顾的词' : '再和认识的单词见个面'}</h2>
      <p>${!ready ? '先在一个主题里认识至少三个词。' : today.confusions.length ? '先听下面常选错的一对，指一指对应的图片，再让孩子自己选。' : '可以先轻松练一组，再请孩子在生活中找一个见过的词。'}</p></div>
      <div class="review-buttons"><button class="button primary" data-action="practice" ${ready ? '' : 'disabled'}>轻松练</button>
      <button class="button" data-action="review" ${ready ? '' : 'disabled'}>复习守护战</button></div></section>
    ${today.confusions.length ? `<section class="confusions"><h2>常混淆的词</h2>
      ${today.confusions.slice(0, 5).map(c => `<div>题目是 ${pair(c.target)} 选成 ${pair(c.selected)} 共 ${c.count} 次</div>`).join('')}</section>` : ''}
    <p class="totals">累计见过 ${progress.seen.length} / ${WORDS.length} 词 · ${total ? `答对 ${correct} / ${total} 题（${Math.round(correct / total * 100)}%）` : '还没有作答'} · 有效战斗 ${Math.floor(progress.seconds / 60)} 分 ${Math.floor(progress.seconds % 60)} 秒</p>
    <div class="progress-table-wrap"><table><thead><tr><th>单词</th><th>作答题次</th><th>首次选对</th><th>练习星 / 旧版提示</th><th>最近情况</th></tr></thead><tbody>${WORDS.filter(w => progress.seen.includes(w.id)).map(w => { const s = progress.stats[w.id]; return `<tr><td><button class="table-word" data-action="word-audio" data-id="${w.id}">${wordImage(w)}<span><b>${w.english}</b><small class="ipa">${w.ipa}</small></span></button></td><td>${s?.attempts ?? 0}</td><td>${s?.firstCorrect ?? 0}</td><td>${s?.starEarned ? '★' : '—'} / ${s?.assisted ?? 0}</td><td><span class="word-status ${s?.needsReview ? 'review' : ''}">${s ? s.needsReview ? '需复习' : '最近首次选对' : '已见过'}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty-state">还没有学习记录。从第一个花园开始吧。</td></tr>'}</tbody></table></div><div class="parent-notes"><p>每词连续两次间隔正确获得练习星。以后答错保留星星，重新列入复习。练习星不表示已经掌握。</p><p>种子代表见过，发芽代表答过，长叶代表获得练习星。有 1 天或至少 2 天隔天首答正确，分别显示开花或结果。保留到过的最高阶段。</p><p>今日统计从新版开始记录。想看看隔天还记得多少，可以在看学习卡或图鉴之前先做轻松练。常混淆列出累计同方向错选至少两次的前五对。</p><p>这里记录的是<strong>图片与声音辅助下的选词表现</strong>，不等同于独立认读、听力或音标掌握程度。</p><p>进度只保存在当前浏览器。清除网站数据或更换浏览器后，记录不会自动同步。</p><p>${saveMessage() || '本机记录可用。每次作答后自动保存，失败重试不清空学习记录。'}</p></div></main>${footer()}</div>`;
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
  const action = button.dataset.action; const id = button.dataset.id ?? '';
  if (storageStatus === 'conflict' && action !== 'reload') { toast(saveMessage()); return; }
  if ((view === 'battle' || view === 'practice') && document.querySelector('.overlay-backdrop') && !button.closest('.overlay-backdrop')) return;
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
  else if (action === 'learn-audio' && view === 'learn' && !document.hidden) { if (!learnReady) renderLearn(); else void audio.say(currentWords[learnIndex]).catch(() => toast('声音播放失败，请重试')); }
  else if (action === 'learn-next' && view === 'learn' && learnReady && !document.hidden) { if (++learnIndex >= currentWords.length) void prepareBattle(); else renderLearn(); }
  else if (action === 'retry-load') void prepareBattle();
  else if (action === 'begin') begin();
  else if (action === 'pause') pause();
  else if (action === 'resume') void resume();
  else if (action === 'answer') void answer(id);
  else if (action === 'mistake-continue') continueMistake();
  else if (action === 'compare') void replayMistake(id);
  else if (action === 'practice') startPractice();
  else if (action === 'practice-level' && view === 'result') startPractice(true);
  else if (action === 'practice-next' && question?.correct) advancePractice();
  else if ((action === 'collect-sun' || action === 'gather-all') && battle && !battleSuspended && !document.hidden && window.innerWidth >= window.innerHeight) {
    const ids = action === 'gather-all' ? battle.state.suns.map(sun => sun.id) : [id];
    for (const sunId of ids) battle.collectSun(sunId);
    drawBattle();
  }
  else if (action === 'shovel' && !battleSuspended) { selectedPlant = selectedPlant === 'shovel' ? null : 'shovel'; drawBattle(); }
  else if (action === 'question-audio' && question && questionReady && !audioPlaying && !battleSuspended && !document.hidden) {
    battle?.beginReplay();
    void playQuestion(question);
  }
  else if (action === 'select-plant' && !battleSuspended && window.innerWidth >= window.innerHeight && Object.hasOwn(PLANT_RULES, id) && plantUnlocked(id as PlantKind)) {
    selectedPlant = id as PlantKind; drawBattle();
  }
  else if (action === 'plant' && battle && !battleSuspended && !document.hidden && window.innerWidth >= window.innerHeight) {
    if (!selectedPlant) { toast('先点左边的植物卡片'); return; }
    const [row, col] = id.split(',').map(Number);
    if (selectedPlant === 'shovel') { if (battle.removePlant(row, col)) { selectedPlant = null; drawBattle(); } }
    else if (battle.plant(selectedPlant, row, col)) {
      if (selectedPlant === 'shooter' && !progress.tutorialDone) {
        progress.tutorialDone = true; persist();
        toast('射手准备好啦！听完单词，选对补 1 发');
      }
      audio.effect('plant'); drawBattle();
    }
    else toast(battle.state.plants.some(p => p.row === row && p.col === col) ? '这里已经有植物啦，选一块空地吧' : battle.state.cardCooldowns[selectedPlant] > 0 ? '植物卡片还在冷却，等一会儿再种' : '阳光还不够，点掉落的阳光来收集');
  }
  else if (action === 'review') void openLevel(1, true);
  else if (action === 'retry') void openLevel(currentLevel.id, reviewMode, slowMode);
  else if (action === 'slow-retry') void openLevel(currentLevel.id, reviewMode, true);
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
  if (view === 'battle' || view === 'practice') pause('background');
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
  if (view === 'battle' || view === 'practice') pause('storage');
  token++; stopLoop(); battleSuspended = true;
  audio.stop();
  const warning = document.querySelector('#save-warning');
  if (warning) warning.textContent = saveMessage();
  showOverlay(`<h2>另一页面更新了进度</h2><p>${saveMessage()}</p><button class="button primary" data-action="reload">刷新并载入记录</button>`);
});
home();
