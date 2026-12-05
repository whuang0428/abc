import './style.css';
import { WORDS, LEVELS } from './content.ts';
import type { Word, Level } from './content.ts';
import { Battle, PLANT_RULES } from './battle.ts';
import type { PlantKind } from './battle.ts';
import { AudioBus } from './audio.ts';
import { QuestionDeck, eligibleReviewWords } from './questions.ts';
import type { Question } from './questions.ts';
import { freshProgress, loadProgress, saveProgress, markSeen, recordFirstChoice, recordAssistedCompletion, completeLevel } from './progress.ts';
import type { Progress } from './progress.ts';

const app = document.querySelector<HTMLDivElement>('#app')!;
const base = import.meta.env.BASE_URL;
const byId = new Map(WORDS.map(w => [w.id, w]));
const audio = new AudioBus();
let progress: Progress = freshProgress();
let storageStatus: 'ok' | 'corrupt' | 'unavailable' = 'ok';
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
let selectedPlant: PlantKind | null = 'shooter';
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
let session = { first: 0, assisted: 0, questions: 0, words: new Set<string>() };
const entities = new Map<string, HTMLElement>();

const asset = (name: string) => `${base}assets/${name}.svg`;
const picture = (word: Word) => `${base}${word.image}`;
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const image = (name: string, cls = '', alt = '') => `<img class="pixel ${cls}" src="${asset(name)}" alt="${alt}" draggable="false">`;
const wordImage = (word: Word, cls = '', alt = '单词图片') => `<img class="pixel ${cls}" src="${picture(word)}" alt="${alt}" draggable="false">`;
const soundIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4zM17 8c3 2 3 6 0 8M19 4c6 4 6 12 0 16"/></svg>';
const plantNames: Record<PlantKind, string> = { shooter: '豆豆射手', sunflower: '阳光花', wall: '坚果守卫' };
const themeNames = { animals: '动物伙伴', fruit: '水果篮子', colors: '缤纷颜色' };

function persist(): void {
  if (storageStatus !== 'ok') return;
  try { if (!saveProgress(localStorage, progress)) storageStatus = 'unavailable'; }
  catch { storageStatus = 'unavailable'; }
  const warning = document.querySelector('#save-warning');
  if (warning) warning.textContent = saveMessage();
}

function saveMessage(): string {
  return storageStatus === 'corrupt' ? '原存档无法读取，已保留。本次为临时游玩，进度不会覆盖原记录。' :
    storageStatus === 'unavailable' ? '浏览器暂时无法保存，本次进度只在当前页面保留。' : '';
}

function header(back = false): string {
  return `<header class="site-header"><button class="brand" data-action="home" aria-label="返回花园首页">${image('sunflower')}<span><b>WORD GARDEN</b><small>单词花园保卫战</small></span></button>
    <nav>${back ? '<button class="nav-button" data-action="home">返回花园</button>' : ''}<button class="nav-button ${view === 'collection' ? 'active' : ''}" data-action="collection">${image('leaf')}单词图鉴 <span>${progress.seen.length}/30</span></button><button class="nav-button ${view === 'parent' ? 'active' : ''}" data-action="parent">家长小站</button><button class="icon-button" data-action="sound" aria-label="${progress.sfx ? '关闭' : '开启'}游戏音效" title="游戏音效；单词读音始终可播放">${soundIcon}${progress.sfx ? '' : '<i class="muted-mark"></i>'}</button></nav></header>`;
}

function footer(): string {
  return `<footer class="site-footer"><span>${image('seed')}一个单词，一点成长。</span><span>原创像素花园 <i>·</i> <a href="${base}ASSET-LICENSES.md" target="_blank" rel="noopener">声音来源</a></span></footer><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p>`;
}

function leave(): void {
  token++;
  audio.stop();
  if (battle?.state.phase === 'playing') battle.setPaused(true);
  persist();
  question = null;
  audioPlaying = false;
  entities.clear();
}

function home(): void {
  leave(); view = 'home'; battle = null; tutorStep = -1;
  const next = LEVELS.find(l => !progress.completed.includes(l.id)) ?? LEVELS[5];
  app.innerHTML = `<div class="site-wrap">${header()}<main class="home-main">
    <section class="hero"><div class="hero-copy"><span class="eyebrow"><i></i> LITTLE WORDS. BIG ADVENTURES.</span><h1>小小单词，<br><em>大大守护力。</em></h1><p>看图、听音、选单词。<br>和植物伙伴一起，守护你的像素花园。</p><div class="hero-actions"><button class="button primary large" data-action="level" data-id="${next.id}">${image('seed')} ${progress.completed.length ? '继续冒险' : '开始守护'}</button><span class="session-note">每局约 3–5 分钟<br><small>慢慢想，也没关系</small></span></div><div class="hero-facts"><span><b>30</b> 个生活单词</span><span><b>6</b> 个花园关卡</span><span><b>3</b> 位植物伙伴</span></div></div>
    <div class="hero-scene" aria-label="像素植物守护花园"><div class="scene-sky"><span class="cloud cloud-one"></span><span class="cloud cloud-two"></span><span class="scene-sun">${image('sun')}</span><span class="scene-label">YOUR LITTLE GARDEN</span></div><div class="scene-fence"></div><div class="scene-lawn"><span class="ground-flower f1">✦</span><span class="ground-flower f2">✦</span><span class="ground-flower f3">✦</span><div class="scene-character scene-shooter">${image('shooter')}</div><div class="scene-character scene-flower">${image('sunflower')}</div><div class="scene-character scene-wall">${image('wall')}</div><div class="scene-character scene-zombie">${image('zombie')}</div><i class="demo-pea"></i><div class="scene-answer">${wordImage(WORDS[0])}<span><b>${WORDS[0].english}</b><small>${WORDS[0].ipa}</small></span><i>✓</i></div><div class="garden-sign">答对啦！植物齐射！</div></div><div class="scene-bottom">${image('leaf')} 学会一个词，守护一片绿。</div></div></section>
    <section class="worlds"><div class="section-heading"><div><span class="eyebrow">CHOOSE YOUR ADVENTURE</span><h2>今天，去哪个花园？</h2></div><span class="progress-note">已完成 <b>${progress.completed.length}</b> / 6 关</span></div><div class="level-grid">${LEVELS.map(level => {
      const unlocked = level.id === 1 || progress.completed.includes(level.id - 1) || progress.completed.includes(level.id);
      const done = progress.completed.includes(level.id);
      const sample = byId.get(level.wordIds[0])!;
      return `<button class="level-card theme-${level.theme} ${unlocked ? '' : 'locked'} ${done ? 'completed' : ''}" data-action="level" data-id="${level.id}" ${unlocked ? '' : 'disabled'}><span class="level-top"><span>0${level.id}</span><span>${done ? '✓ 已守护' : unlocked ? '可以出发' : '待解锁'}</span></span><div class="level-art">${wordImage(sample)}${wordImage(byId.get(level.wordIds[1])!)}</div><h3>${level.title}</h3><p>${unlocked ? '5 个新词 · ' + level.waves + ' 波来客' : '完成上一关后开启'}</p><div class="level-track"><i style="width:${done ? 100 : level.wordIds.filter(id => progress.seen.includes(id)).length * 20}%"></i></div></button>`;
    }).join('')}</div></section></main>${footer()}</div>`;
}

async function openLevel(id: number, review = false, slow = false): Promise<void> {
  if (!review && id > 1 && !progress.completed.includes(id - 1) && !progress.completed.includes(id)) return;
  leave();
  currentLevel = LEVELS.find(l => l.id === id) ?? LEVELS[0];
  reviewMode = review; slowMode = slow;
  const reviewWords = eligibleReviewWords(WORDS, progress);
  currentWords = review ? reviewWords.filter(w => progress.stats[w.id]?.needsReview) : currentLevel.wordIds.map(id => byId.get(id)!);
  if (review && !currentWords.length) currentWords = reviewWords;
  if (!currentWords.length) { parent(); toast('先在一个主题里认识至少三个词，再来复习吧'); return; }
  session = { first: 0, assisted: 0, questions: 0, words: new Set() };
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
  void audio.say(word).then(completed => {
    if (!completed || token !== currentToken || view !== 'learn') return;
    learnReady = true;
    document.querySelector<HTMLButtonElement>('#learn-next')!.disabled = false;
    document.querySelector('#learn-status')!.textContent = '听到了吗？可以再听一次';
  }).catch(() => {
    if (token !== currentToken || view !== 'learn') return;
    document.querySelector('#learn-status')!.textContent = '声音没有准备好，请点击“再听一遍”重试';
  });
}

async function prepareBattle(): Promise<void> {
  leave(); view = 'battle';
  assetsReady = false; battleSuspended = false;
  battle = new Battle({ waves: reviewMode ? 4 : currentLevel.waves, slow: slowMode });
  deck = new QuestionDeck(currentWords, WORDS, progress);
  selectedPlant = 'shooter'; questionReady = false; feedbackRemaining = 0;
  renderBattle();
  const currentToken = token;
  showOverlay(`<span class="eyebrow">PACKING YOUR ADVENTURE</span><h2>植物伙伴正在集合</h2><p>准备图片和单词声音…</p><div class="loading-plants">${image('shooter')}${image('sunflower')}${image('wall')}</div>`);
  try {
    await audio.prepare(WORDS.filter(w => progress.seen.includes(w.id) || currentWords.includes(w)));
    if (token !== currentToken || view !== 'battle') return;
    assetsReady = true;
    hideOverlay();
    if (!progress.tutorialDone) { tutorStep = 0; renderTutorial(); }
  } catch {
    if (token !== currentToken || view !== 'battle') return;
    showOverlay(`<h2>声音还没准备好</h2><p>请检查网络，再试一次。准备好之前不会出现僵尸。</p><button class="button primary" data-action="retry-load">重新加载</button><button class="button subtle" data-action="home">返回花园</button>`);
  }
}

function plantUnlocked(kind: PlantKind): boolean {
  return kind === 'shooter' || progress.completed.includes(kind === 'sunflower' ? 1 : 2);
}

function renderBattle(): void {
  const b = battle!;
  app.innerHTML = `<main class="play-shell"><header class="play-header"><button class="play-logo" data-action="pause">${image('sunflower')}<span>${reviewMode ? '温习小花园' : currentLevel.title}<small>${slowMode ? '慢一点模式' : 'WORD GARDEN'}</small></span></button><div class="wave-meter"><span id="wave-label">准备防线</span><div><i id="wave-fill"></i></div></div><div class="sun-counter">${image('sun')}<strong id="sun-count">${b.state.sun}</strong></div><button class="icon-button pause-button" data-action="pause" aria-label="暂停游戏">Ⅱ</button></header>
    <div class="battle-layout"><aside class="plant-tray"><span class="tray-title">植物伙伴</span>${(['shooter', 'sunflower', 'wall'] as PlantKind[]).map(kind => `<button class="plant-card ${selectedPlant === kind ? 'selected' : ''} ${plantUnlocked(kind) ? '' : 'unavailable'}" data-action="select-plant" data-id="${kind}" ${plantUnlocked(kind) ? '' : 'disabled'}>${image(kind)}<strong>${plantNames[kind]}</strong><span>${plantUnlocked(kind) ? image('sun') + PLANT_RULES[kind].cost : '第 ' + (kind === 'sunflower' ? 1 : 2) + ' 关后解锁'}</span></button>`).join('')}<small>点植物，再点空格</small></aside>
    <section class="board-wrap"><div class="board-caption"><span id="battle-tip">每条路都有射手，再添一位伙伴吧</span><span>HOME <i>│</i> GARDEN</span></div><div class="battle-board" id="battle-board"><div class="board-tiles">${Array.from({ length: 18 }, (_, i) => { const row = Math.floor(i / 6), col = i % 6; return col < 5 ? `<button class="plant-slot" data-action="plant" data-id="${row},${col}" aria-label="第${row + 1}路第${col + 1}格种植"><span>＋</span></button>` : '<div class="entry-path"></div>'; }).join('')}</div><div class="battle-entities" id="battle-entities" aria-hidden="true"></div><div class="fence-edge"></div></div><div class="board-bottom"><span>${image('sun')} 每 15 秒自动获得阳光</span><span>答对一个词 · 全体射手齐射</span></div></section></div>
    <section class="question-panel" id="question-panel"><div class="ready-illustration">${image('seed')}</div><div class="ready-copy"><span class="eyebrow">READY, LITTLE GARDENER?</span><h2>你的植物准备好了！</h2><p>看图片，听声音，选对单词就能发射弹药。</p></div><button class="button primary large" data-action="begin">开始守护</button></section><div id="overlay-root"></div><div class="rotate-notice" id="rotate-notice">${image('leaf')}<h2>把平板横过来</h2><p>横屏才能看见完整花园。游戏已暂停。</p></div><p id="save-warning" class="save-warning" role="status">${saveMessage()}</p></main>`;
  entities.clear(); drawBattle(); checkOrientation();
}

function showOverlay(html: string): void {
  const root = document.querySelector('#overlay-root');
  if (root) root.innerHTML = `<div class="overlay-backdrop"><section class="modal" role="dialog" aria-modal="true">${html}</section></div>`;
}
function hideOverlay(): void { const root = document.querySelector('#overlay-root'); if (root) root.innerHTML = ''; }

function renderTutorial(): void {
  if (tutorStep === 0) {
    showOverlay(`<span class="eyebrow">小园丁的第一课 · 1 / 3</span><h2>先选一位植物伙伴</h2><p>点一下豆豆射手，它就准备种下啦。</p><button class="tutorial-plant" data-action="tutorial-select">${image('shooter')}<b>豆豆射手</b><span class="tap-indicator">点我</span></button>`);
  } else if (tutorStep === 1) {
    showOverlay(`<span class="eyebrow">小园丁的第一课 · 2 / 3</span><h2>把射手种在草坪上</h2><p>点亮起的格子。正式游戏里会花费阳光。</p><div class="tutorial-lane"><button class="tutorial-plot" data-action="tutorial-plant" aria-label="在练习格子种下射手">＋</button><i></i><i></i>${image('zombie')}</div>`);
  } else if (tutorStep === 2) {
    const cat = byId.get('cat')!;
    showOverlay(`<span class="eyebrow">小园丁的第一课 · 3 / 3</span><h2>选对单词，让植物开火</h2><div class="tutorial-question">${wordImage(cat, '', '猫')}<button class="icon-button" data-action="tutorial-audio" aria-label="听示范单词">${soundIcon}</button></div><div class="tutorial-options">${['cat', 'dog', 'fish'].map(id => { const w = byId.get(id)!; return `<button class="answer-option" data-action="tutorial-answer" data-id="${id}"><b>${w.english}</b><span class="ipa">${w.ipa}</span></button>`; }).join('')}</div><p id="tutorial-feedback">点选图片对应的单词。</p>`);
    void audio.say(cat).catch(() => toast('点小喇叭再听一次'));
  } else {
    showOverlay(`<span class="eyebrow">YOU ARE READY!</span><h2>答对啦！就是这样！</h2><div class="tutorial-lane success-lane">${image('shooter')}<i class="demo-pea"></i>${image('zombie')}</div><p>每次答对，花园里的射手都会一起开火。<br>没选对也没关系，可以再听再选。</p><button class="button primary" data-action="tutorial-done">开始我的冒险</button>`);
  }
}

function drawBattle(): void {
  if (!battle || view !== 'battle') return;
  const state = battle.state;
  const layer = document.querySelector<HTMLElement>('#battle-entities'); if (!layer) return;
  const alive = new Set<string>();
  const put = (id: string, kind: string, row: number, x: number, hp?: number, maxHp?: number, biting = false) => {
    alive.add(id);
    let element = entities.get(id);
    if (!element) {
      element = document.createElement('div'); element.className = `entity ${kind === 'zombie' ? 'zombie' : kind === 'pea' ? 'pea' : 'plant'}`;
      element.innerHTML = kind === 'pea' ? '' : `${image(kind)}<span class="health-bar"><i></i></span>`;
      layer.append(element); entities.set(id, element);
    }
    element.style.left = `${(x + 0.5) / 6 * 100}%`;
    element.style.top = `${(row + 0.5) / 3 * 100}%`;
    element.classList.toggle('biting', biting);
    const bar = element.querySelector<HTMLElement>('.health-bar i');
    if (bar && hp !== undefined && maxHp) bar.style.width = `${Math.max(0, hp) / maxHp * 100}%`;
    if (hp !== undefined) {
      if (element.dataset.hp && hp < Number(element.dataset.hp)) {
        element.classList.add('hit');
        const hitElement = element;
        setTimeout(() => hitElement.classList.remove('hit'), 250);
      }
      element.dataset.hp = String(hp);
    }
  };
  for (const p of state.plants) put(p.id, p.kind, p.row, p.col, p.hp, PLANT_RULES[p.kind].hp);
  for (const z of state.zombies) put(z.id, 'zombie', z.row, z.x, z.hp, 3, Boolean(z.targetId));
  for (const p of state.projectiles) put(p.id, 'pea', p.row, p.x);
  for (const [id, element] of entities) if (!alive.has(id)) {
    if (element.classList.contains('pea')) element.remove();
    else { element.classList.add('departed'); setTimeout(() => element.remove(), 300); }
    entities.delete(id);
  }
  document.querySelector('#sun-count')!.textContent = String(state.sun);
  document.querySelector('#wave-label')!.textContent = state.phase === 'ready' ? '准备防线' : `第 ${state.wave} / ${state.totalWaves} 波`;
  document.querySelector<HTMLElement>('#wave-fill')!.style.width = `${state.wave / state.totalWaves * 100}%`;
  document.querySelectorAll<HTMLButtonElement>('.plant-card').forEach(button => {
    const kind = button.dataset.id as PlantKind;
    button.classList.toggle('selected', selectedPlant === kind);
    button.classList.toggle('too-expensive', state.sun < PLANT_RULES[kind].cost);
  });
  document.querySelectorAll<HTMLElement>('.plant-slot').forEach(slot => {
    const [row, col] = slot.dataset.id!.split(',').map(Number);
    slot.classList.toggle('occupied', state.plants.some(p => p.row === row && p.col === col));
    slot.classList.toggle('can-plant', selectedPlant !== null && state.sun >= PLANT_RULES[selectedPlant].cost);
  });
  document.querySelector('#battle-board')?.classList.toggle('frozen', state.phase !== 'playing');
}

function begin(): void {
  if (!battle || !assetsReady || tutorStep >= 0 || document.querySelector('.overlay-backdrop')) return;
  battle.start();
  document.querySelector('#battle-tip')!.textContent = '慢慢听，选对单词就能保护花园';
  nextQuestion();
}

function renderQuestion(): void {
  const q = question; if (!q) return;
  const panel = document.querySelector('#question-panel'); if (!panel) return;
  panel.className = `question-panel ${q.answered ? 'correct-panel' : ''}`;
  const guided = q.wrongIds.length >= 2;
  panel.innerHTML = `<div class="question-prompt">${wordImage(q.word, 'target-picture', '题目图片')}<button class="listen-circle" data-action="question-audio" aria-label="再听一次题目单词" ${q.answered ? 'disabled' : ''}>${soundIcon}</button></div><div class="question-content"><div class="question-instruction"><span>${q.answered ? '✓ ' + (q.wrongIds.length ? '再试一次，也能做到！' : '选对啦！植物齐射！') : guided ? '找到亮起来的单词，再读一次' : q.wrongIds.length ? '没关系，听一听，再选一次' : '看图片，听声音，选单词'}</span><small>${q.answered ? q.word.chinese : '美式发音 · 音标小帮手'}</small></div><div class="answer-options">${q.options.map(w => `<button class="answer-option ${q.wrongIds.includes(w.id) ? 'wrong' : ''} ${(q.answered || guided) && w.id === q.word.id ? 'right' : ''}" data-action="answer" data-id="${w.id}" ${q.answered || !questionReady || q.wrongIds.includes(w.id) ? 'disabled' : ''}><b>${w.english}</b><span class="ipa">${w.ipa}</span>${q.answered && w.id === q.word.id ? '<i>✓</i>' : ''}</button>`).join('')}</div></div>`;
}

function nextQuestion(): void {
  if (!battle?.canAsk || !deck) return;
  question = deck.next(); questionReady = false; audioPlaying = true;
  renderQuestion();
  const qid = question.id; const currentToken = token;
  void audio.say(question.word).then(completed => {
    if (!completed || token !== currentToken || question?.id !== qid) return;
    questionReady = true; audioPlaying = false; renderQuestion();
  }).catch(() => { if (token === currentToken) audioFailure(); });
}

async function answer(id: string): Promise<void> {
  const q = question;
  if (!q || q.answered || !questionReady || q.wrongIds.includes(id) || battle?.state.phase !== 'playing' || !q.options.some(w => w.id === id)) return;
  const correct = id === q.word.id;
  if (correct && !battle.shoot(q.id)) return;
  if (!q.firstRecorded) {
    recordFirstChoice(progress, q.word.id, correct);
    q.firstRecorded = true; session.questions++; session.words.add(q.word.id);
    if (correct) session.first++;
  }
  questionReady = false; audioPlaying = true;
  if (correct) {
    q.answered = true; feedbackRemaining = 1.4;
    if (q.wrongIds.length) { recordAssistedCompletion(progress, q.word.id); session.assisted++; }
    audio.effect('correct');
    const board = document.querySelector('#battle-board'); board?.classList.add('volley');
    setTimeout(() => board?.classList.remove('volley'), 350);
  } else { q.wrongIds.push(id); audio.effect('wrong'); }
  persist(); renderQuestion();
  const currentToken = token;
  try {
    const completed = await audio.say(q.word);
    if (!completed || token !== currentToken || question !== q) return;
    audioPlaying = false; questionReady = !q.answered; renderQuestion();
  } catch { if (token === currentToken) audioFailure(); }
}

function pause(): void {
  if (view !== 'battle' || !battle || tutorStep >= 0 || battle.state.phase === 'lost') return;
  if (battle.state.phase === 'ready' && !assetsReady) return;
  battleSuspended = true;
  if (battle.state.phase === 'playing') battle.setPaused(true);
  token++;
  audio.stop(); audioPlaying = false;
  persist();
  showOverlay(`<span class="eyebrow">TAKE A LITTLE BREAK</span><h2>花园等你回来</h2><div class="pause-flower">${image('sunflower')}</div><p>僵尸、阳光和时间都暂停啦。</p><button class="button primary" data-action="resume">继续守护</button><button class="button subtle" data-action="home">结束本局，返回花园</button>`);
}

async function resume(): Promise<void> {
  if (window.innerHeight > window.innerWidth) return;
  if (!assetsReady) return prepareBattle();
  const resumingBattle = battle;
  const currentToken = ++token;
  const stillCurrent = () => token === currentToken && view === 'battle' && battle === resumingBattle;
  try { await audio.unlock(); } catch { if (stillCurrent()) audioFailure(); return; }
  if (!stillCurrent()) return;
  const q = question;
  questionReady = false; audioPlaying = !!q;
  hideOverlay(); battleSuspended = false; resumingBattle?.setPaused(false);
  if (q) {
    renderQuestion();
    let completed: boolean;
    try { completed = await audio.say(q.word); } catch { if (stillCurrent()) audioFailure(); return; }
    if (completed && stillCurrent() && q === question) { audioPlaying = false; questionReady = !q.answered; renderQuestion(); }
  }
}

function audioFailure(): void {
  battleSuspended = true;
  audioPlaying = false; questionReady = false;
  if (battle?.state.phase === 'playing') battle.setPaused(true);
  showOverlay(`<h2>让我们先找回声音</h2><p>声音暂时没有播放，花园已经暂停。点下面的按钮重试。</p><button class="button primary" data-action="resume">重试声音并继续</button><button class="button subtle" data-action="home">返回花园</button>`);
}

function finish(): void {
  const won = battle?.state.phase === 'won';
  const firstClear = won && !reviewMode && !progress.completed.includes(currentLevel.id);
  if (won && !reviewMode) completeLevel(progress, currentLevel.id);
  persist(); audio.stop(); if (won) audio.effect('win');
  view = 'result'; token++; question = null;
  const reward = firstClear && currentLevel.id <= 2 ? currentLevel.id === 1 ? 'sunflower' : 'wall' : null;
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="result-main"><div class="result-badge">${image(won ? 'trophy' : 'leaf')}</div><span class="eyebrow">${won ? 'GARDEN PROTECTED!' : 'A LITTLE PRACTICE, A LITTLE GROWTH'}</span><h1>${won ? '花园守住啦！' : '再试一次，会更熟悉'}</h1><p>${won ? '每一个选对的单词，都让花园更有力量。' : '单词已经记进图鉴，植物伙伴陪你重新出发。'}</p><div class="result-stats"><div><strong>${session.words.size}</strong><span>练习过的单词</span></div><div><strong>${session.first}</strong><span>首次选对</span></div><div><strong>${session.assisted}</strong><span>提示后完成</span></div></div>${reward ? `<div class="unlock-card">${image(reward)}<div><span>新的植物伙伴</span><h3>${plantNames[reward as PlantKind]}已加入花园</h3><p>${reward === 'sunflower' ? '自动生产阳光，帮你种下更多植物。' : '站在前面保护射手，让你多一点思考时间。'}</p></div></div>` : ''}<div class="practiced-words">${[...session.words].map(id => { const w = byId.get(id)!; return `<button data-action="word-audio" data-id="${id}" class="word-chip">${wordImage(w)}<span>${w.english}<small>${w.ipa}</small></span>${progress.stats[id]?.needsReview ? '<em>再练练</em>' : soundIcon}</button>`; }).join('')}</div><div class="result-actions">${won && !reviewMode && currentLevel.id < 6 ? `<button class="button primary" data-action="level" data-id="${currentLevel.id + 1}">去下一个花园</button>` : `<button class="button primary" data-action="retry">${won ? '再守护一次' : '重新挑战'}</button>`}${!won ? '<button class="button yellow" data-action="slow-retry">慢一点再试</button>' : ''}<button class="button subtle" data-action="home">回到花园</button></div></main>${footer()}</div>`;
}

function collection(): void {
  leave(); view = 'collection';
  const words = WORDS.filter(w => collectionTheme === 'all' || w.theme === collectionTheme);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="library-main"><div class="section-heading"><div><span class="eyebrow">MY LITTLE WORD COLLECTION</span><h1>我的单词图鉴</h1><p>听一听，认一认。每个单词都藏着一次小冒险。</p></div><div class="collection-total"><strong>${progress.seen.length}</strong><span>/ 30 个词</span></div></div><div class="filter-tabs">${[['all', '全部单词'], ['animals', '动物伙伴'], ['fruit', '水果篮子'], ['colors', '缤纷颜色']].map(([id, label]) => `<button class="${collectionTheme === id ? 'active' : ''}" data-action="filter" data-id="${id}">${label}</button>`).join('')}</div><div class="dictionary-grid">${words.map(w => { const seen = progress.seen.includes(w.id); return `<button class="dictionary-card theme-${w.theme} ${seen ? '' : 'undiscovered'}" data-action="word-audio" data-id="${w.id}" ${seen ? '' : 'disabled'}>${seen ? wordImage(w) : '<span class="unknown-word">?</span>'}<h2>${seen ? w.english : '等待发现'}</h2><span class="ipa">${seen ? w.ipa : '···'}</span><p>${seen ? w.chinese : '去花园认识新词吧'}</p><span class="word-status ${progress.stats[w.id]?.needsReview ? 'review' : ''}">${seen ? progress.stats[w.id]?.needsReview ? '需复习' : '已见过 · 点我听' : '未遇见'}</span></button>`; }).join('')}</div></main>${footer()}</div>`;
}

function parent(): void {
  leave(); view = 'parent';
  const stats = Object.values(progress.stats);
  const total = stats.reduce((sum, s) => sum + s.attempts, 0);
  const correct = stats.reduce((sum, s) => sum + s.firstCorrect, 0);
  const weak = WORDS.filter(w => progress.stats[w.id]?.needsReview);
  app.innerHTML = `<div class="site-wrap">${header(true)}<main class="parent-main"><div class="section-heading"><div><span class="eyebrow">A LITTLE WINDOW INTO THEIR GROWTH</span><h1>家长小站</h1><p>看见练习的过程，陪孩子慢慢积累。</p></div>${image('sunflower', 'parent-mascot')}</div><div class="parent-stats"><article><span>见过的单词</span><strong>${progress.seen.length}<small> / 30</small></strong><p>包括战前学习与图鉴记录</p></article><article><span>首次选词正确</span><strong>${total ? Math.round(correct / total * 100) + '%' : '—'}</strong><p>${correct} / ${total} 道作答题目</p></article><article><span>实际战斗练习</span><strong>${Math.floor(progress.seconds / 60)}<small> 分 ${Math.floor(progress.seconds % 60)} 秒</small></strong><p>不包含暂停和后台时间</p></article></div><section class="review-section"><div><span class="eyebrow">A LITTLE MORE PRACTICE</span><h2>${weak.length ? '这些单词，再陪它们玩一次' : '再和认识的单词见个面'}</h2><p>${weak.length ? `${weak.length} 个词最近需要提示，下一关也会适量复现。` : eligibleReviewWords(WORDS, progress).length ? '没有待复习记录。已认识的单词也可以再练一次。' : '先在一个主题里认识至少三个词，再来一起复习。'}</p></div><button class="button primary" data-action="review" ${eligibleReviewWords(WORDS, progress).length ? '' : 'disabled'}>开始${weak.length ? '薄弱词' : '单词'}复习</button></section><div class="progress-table-wrap"><table><thead><tr><th>单词</th><th>作答题次</th><th>首次选对</th><th>提示后完成</th><th>最近情况</th></tr></thead><tbody>${WORDS.filter(w => progress.seen.includes(w.id)).map(w => { const s = progress.stats[w.id]; return `<tr><td><button class="table-word" data-action="word-audio" data-id="${w.id}">${wordImage(w)}<span><b>${w.english}</b><small class="ipa">${w.ipa}</small></span></button></td><td>${s?.attempts ?? 0}</td><td>${s?.firstCorrect ?? 0}</td><td>${s?.assisted ?? 0}</td><td><span class="word-status ${s?.needsReview ? 'review' : ''}">${s ? s.needsReview ? '需复习' : '最近首次选对' : '已见过'}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty-state">还没有学习记录。从第一个花园开始吧。</td></tr>'}</tbody></table></div><div class="parent-notes"><p>这里记录的是<strong>图片与声音辅助下的选词表现</strong>，不等同于独立认读、听力或音标掌握程度。</p><p>进度只保存在当前浏览器。清除网站数据或更换浏览器后，记录不会自动同步。</p><p>${saveMessage() || '本机记录可用。每次作答后自动保存，失败重试不清空学习记录。'}</p></div></main>${footer()}</div>`;
}

function toast(message: string): void {
  document.querySelector('.toast')?.remove();
  const element = document.createElement('div'); element.className = 'toast'; element.setAttribute('role', 'status'); element.textContent = message;
  app.append(element); setTimeout(() => element.remove(), 2700);
}

function checkOrientation(): void {
  const portrait = window.innerHeight > window.innerWidth;
  if (view === 'battle' && portrait && !battleSuspended && battle && ['playing', 'won'].includes(battle.state.phase)) pause();
  document.querySelector('#rotate-notice')?.classList.toggle('visible', portrait);
}

app.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLElement>('[data-action]');
  if (!button || button instanceof HTMLButtonElement && button.disabled) return;
  const action = button.dataset.action; const id = button.dataset.id ?? '';
  if (action === 'home') home();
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
  else if (action === 'question-audio' && question && !question.answered && !audioPlaying && battle?.state.phase === 'playing') {
    const q = question; const currentToken = token; audioPlaying = true; questionReady = false; renderQuestion();
    void audio.say(q.word).then(completed => { if (completed && token === currentToken && question === q) { audioPlaying = false; questionReady = true; renderQuestion(); } }).catch(() => { if (token === currentToken) audioFailure(); });
  }
  else if (action === 'select-plant' && plantUnlocked(id as PlantKind)) { selectedPlant = selectedPlant === id ? null : id as PlantKind; drawBattle(); }
  else if (action === 'plant' && battle && selectedPlant) {
    const [row, col] = id.split(',').map(Number);
    if (battle.plant(selectedPlant, row, col)) { audio.effect('plant'); drawBattle(); }
    else toast(battle.state.plants.some(p => p.row === row && p.col === col) ? '这里已经有植物啦，选一块空地吧' : '阳光还不够，稍等一会儿就会自动收集');
  }
  else if (action === 'review') void openLevel(1, true);
  else if (action === 'retry') void openLevel(currentLevel.id, reviewMode, slowMode);
  else if (action === 'slow-retry') void openLevel(currentLevel.id, reviewMode, true);
  else if (action === 'tutorial-select') { tutorStep = 1; renderTutorial(); }
  else if (action === 'tutorial-plant') { tutorStep = 2; audio.effect('plant'); renderTutorial(); }
  else if (action === 'tutorial-audio') void audio.say(byId.get('cat')!).catch(() => toast('请检查声音后重试'));
  else if (action === 'tutorial-answer') {
    if (id === 'cat') { tutorStep = 3; audio.effect('correct'); renderTutorial(); }
    else document.querySelector('#tutorial-feedback')!.textContent = '这是小猫，听听 cat，再找找看。';
  }
  else if (action === 'tutorial-done') { progress.tutorialDone = true; tutorStep = -1; persist(); audio.stop(); hideOverlay(); }
});

let previousTime = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - previousTime) / 1000)); previousTime = now;
  if (view === 'battle' && battle && !battleSuspended) {
    if (battle.state.phase === 'playing') {
      progress.seconds += dt; savedSeconds += dt;
      battle.update(dt);
      if (savedSeconds >= 5) { savedSeconds = 0; persist(); }
    }
    if (battle.state.phase === 'playing' || battle.state.phase === 'won') feedbackRemaining = Math.max(0, feedbackRemaining - dt);
    if (battle.state.phase === 'lost' || battle.state.phase === 'won' && feedbackRemaining === 0 && !audioPlaying) finish();
    else if ((!question || question.answered && feedbackRemaining === 0 && !audioPlaying) && battle.canAsk) nextQuestion();
    if (view === 'battle') drawBattle();
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (view === 'battle') pause();
  if (view === 'learn' && !learnReady) {
    token++;
    document.querySelector('#learn-status')!.textContent = '声音已暂停，回来后点“再听一遍”继续';
  }
  audio.stop(); persist();
});
window.addEventListener('pagehide', persist);
window.addEventListener('resize', checkOrientation);
home(); requestAnimationFrame(frame);
