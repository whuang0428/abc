import { LEGACY_COURSE, LESSON_SIZE, LEVELS, WORDS } from './content.ts';
import type { Level, Word } from './content.ts';

export const STORAGE_KEY = 'word-garden:progress:v2';
export const LEGACY_STORAGE_KEY = 'word-garden:progress:v1';

const INTERVALS = [1, 3, 7, 14, 30];
const PERIOD = 14;

export type PracticeMode = 'mixed' | 'listen' | 'read';
interface Choice {
  mode: PracticeMode;
  startDay: number;
  helped: boolean;
  reserved?: boolean;
}

/** Keep one daily snapshot per word, without storing a history of play times. */
interface DailyStudy {
  day: number;
  attempts: number;
  correct: number;
  delayed: boolean | null;
  recalls: number;
  step: number;
  dueDay: number;
  // The first result and date are already in delayed and day. Null excludes unknown evidence.
  sample?: { days: number; mode: PracticeMode; helped: boolean | null };
}

export interface WordStat {
  attempts: number;
  firstCorrect: number;
  assisted: number;
  lastPracticed: number;
  needsReview: boolean;
  reviewStreak: number;
  starEarned: boolean;
  daily?: DailyStudy;
  exposedDay?: number;
  confusions?: Record<string, number>;
}

export interface Progress {
  version: 2;
  completed: number[];
  mixedLessons?: true;
  /** Older five-word lessons have no snapshot. */
  pendingLesson?: { level: number; words: string[]; targets?: string[] };
  /** Only the last finished comprehensive review, shared by all replay entry points. */
  lastFinale?: string[];
  /** Total completed reviews and distinct words from the most recent cycle. */
  finale?: { rounds: number; words: string[] };
  /** Extra answers count on the meter, leaving the 15-round plan independent. */
  focusWords?: string[];
  seen: string[];
  stats: Record<string, WordStat>;
  seconds: number;
  tutorialDone: boolean;
  sfx: boolean;
  recentAnswered: string[];
  leaves?: number[];
  phrases?: { attempts: number; correct: number };
  suggestions?: boolean;
  history?: [day: number, listen: number, listenCorrect: number, read: number, readCorrect: number][];
}

export function freshProgress(): Progress {
  return { version: 2, mixedLessons: true, completed: [], seen: [], stats: {}, seconds: 0, tutorialDone: false, sfx: true, recentAnswered: [] };
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

type LegacyStat = Omit<WordStat, 'reviewStreak' | 'starEarned' | 'daily' | 'confusions' | 'exposedDay'>;
type LegacyProgress = Omit<Progress, 'version' | 'stats' | 'recentAnswered'> & { version: 1; stats: Record<string, LegacyStat> };

function validBase(value: unknown, ids: Set<string>, version: 1 | 2): value is LegacyProgress | Progress {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<LegacyProgress | Progress>;
  const lastLevel = version === 1 ? 6 : (p.mixedLessons ? LEVELS : LEGACY_COURSE).length;
  if (p.version !== version || !Array.isArray(p.completed) || !p.completed.every(n => Number.isInteger(n) && n >= 1 && n <= lastLevel)) return false;
  if (new Set(p.completed).size !== p.completed.length || p.completed.some(n => n > 1 && !p.completed!.includes(n - 1))) return false;
  if (!Array.isArray(p.seen) || !p.seen.every(id => typeof id === 'string' && ids.has(id))) return false;
  const seen = new Set(p.seen);
  if (seen.size !== p.seen.length) return false;
  if (!nonNegative(p.seconds) || typeof p.tutorialDone !== 'boolean' || typeof p.sfx !== 'boolean') return false;
  if (!p.stats || typeof p.stats !== 'object' || Array.isArray(p.stats)) return false;
  return Object.entries(p.stats).every(([id, s]) => {
    if (!seen.has(id) || !s || typeof s !== 'object' || Array.isArray(s)) return false;
    return [s.attempts, s.firstCorrect, s.assisted].every(n => nonNegative(n) && Number.isInteger(n)) &&
      nonNegative(s.lastPracticed) && typeof s.needsReview === 'boolean' &&
      s.firstCorrect + s.assisted <= s.attempts;
  });
}

function validStudy(s: WordStat, id: string, ids: Set<string>): boolean {
  if (s.exposedDay !== undefined && (!Number.isSafeInteger(s.exposedDay) ||
    s.exposedDay < -1 || s.exposedDay > 100_000_000 || !s.attempts)) return false;
  const d = s.daily;
  if (d !== undefined) {
    if (!d || typeof d !== 'object' || Array.isArray(d) ||
      ![d.day, d.attempts, d.correct, d.recalls, d.step, d.dueDay].every(Number.isSafeInteger) ||
      d.day < -1 || d.day > 100_000_000 || d.attempts < 1 || d.attempts > s.attempts ||
      d.correct < 0 || d.correct > Math.min(s.firstCorrect, d.attempts) ||
      d.attempts - d.correct > s.attempts - s.firstCorrect ||
      d.recalls < 0 || d.recalls > Math.min(2, s.firstCorrect, s.attempts - 1) ||
      (d.step > 0 && !d.recalls) ||
      d.step < 0 || d.step >= INTERVALS.length || d.dueDay <= d.day || d.dueDay > d.day + INTERVALS[d.step] ||
      (d.delayed !== null && (typeof d.delayed !== 'boolean' || d.attempts >= s.attempts ||
        (d.delayed ? !d.correct || !d.recalls : d.correct === d.attempts)))) return false;
    const sample = d.sample;
    if (sample !== undefined && (!sample || !Number.isInteger(sample.days) ||
      sample.days < 1 || sample.days > Math.min(3, s.attempts - d.attempts + 1) ||
      (sample.days > 1 && d.delayed === null) ||
      !['mixed', 'listen', 'read'].includes(sample.mode) ||
      (sample.helped !== null && (typeof sample.helped !== 'boolean' || sample.mode === 'mixed' || sample.days < 2)))) return false;
  }
  if (s.confusions === undefined) return true;
  if (!s.confusions || typeof s.confusions !== 'object' || Array.isArray(s.confusions)) return false;
  let remaining = s.attempts - s.firstCorrect;
  for (const [selected, count] of Object.entries(s.confusions)) {
    if (!ids.has(selected) || selected === id || !Number.isSafeInteger(count) || count < 1 || count > remaining) return false;
    remaining -= count;
  }
  return true;
}

function validHistory({ history, stats }: Progress): boolean {
  if (history === undefined) return true;
  if (!Array.isArray(history) || history.length > 2 * PERIOD) return false;
  // A first-ever answer cannot be a recall. Stored daily totals must fit the lifetime record.
  let words = 0, remaining = 0, hits = 0, misses = 0;
  for (const s of Object.values(stats)) {
    if (s.attempts > 1) {
      words++;
      remaining += s.attempts - 1;
      hits += s.firstCorrect;
      misses += s.attempts - s.firstCorrect;
    }
  }
  let previous = -2;
  for (const row of history) {
    if (!Array.isArray(row) || row.length !== 5 || !row.every(Number.isSafeInteger)) return false;
    const [day, listen, heard, read, recognized] = row;
    const count = listen + read, correct = heard + recognized;
    if (day <= previous || day > 100_000_000 || day - history[0][0] >= 2 * PERIOD ||
      heard < 0 || heard > listen || recognized < 0 || recognized > read || count < 1 || count > words) return false;
    previous = day;
    remaining -= count;
    hits -= correct;
    misses -= count - correct;
  }
  return remaining >= 0 && hits >= 0 && misses >= 0;
}

/** A three-choice exercise needs at least three introduced words in its theme. */
export function eligibleReviewWords(all: Word[], progress: Progress): Word[] {
  const ids = new Set(progress.seen);
  const seen = all.filter(w => ids.has(w.id));
  const counts = new Map<string, number>();
  for (const word of seen) counts.set(word.theme, (counts.get(word.theme) ?? 0) + 1);
  return seen.filter(w => (counts.get(w.theme) ?? 0) >= 3);
}

// After the old animal-only second lesson, the last five new words stay
// in lesson 24. Even after all words are seen, this course ends at 25.
export function levelsFor(p: Progress): Level[] {
  return p.mixedLessons || p.completed.length < 2 ? LEVELS : LEGACY_COURSE;
}

// Read the original snapshot without rewriting it or marking any fruit seen.
export function carriedReviews(p: Progress): string[] {
  return !p.mixedLessons && p.pendingLesson?.level === 2
    ? p.pendingLesson.words.slice(0, LESSON_SIZE - LEVELS[1].wordIds.length) : [];
}

export function lessonTargets(pending: NonNullable<Progress['pendingLesson']>): string[] {
  return pending.targets ?? LEGACY_COURSE[pending.level - 1].wordIds;
}

export const COVERAGE_SLOTS = 8;
export const CYCLE_LENGTH = WORDS.length / COVERAGE_SLOTS;

// Leave the completed cycle visible on the results screen until the next run.
export function reviewCycle(p: Progress, next = false) {
  const total = p.finale?.rounds ?? 0;
  const rounds = total % CYCLE_LENGTH || (total && !next ? CYCLE_LENGTH : 0);
  return { number: (total - rounds) / CYCLE_LENGTH + 1, rounds,
    covered: new Set(rounds ? p.finale!.words : []) };
}

// Count only answers already submitted, even when the round has not finished.
export function currentCycle(p: Progress, start = false) {
  const pending = p.pendingLesson;
  const resuming = pending?.level === levelsFor(p).length;
  const cycle = reviewCycle(p, start || resuming);
  // At a cycle boundary, a preview of the next round starts at zero.
  if (start && !resuming && p.finale && !cycle.rounds) return cycle;
  p.focusWords?.forEach(id => cycle.covered.add(id));
  if (resuming) pending.words.forEach(id => cycle.covered.add(id));
  return cycle;
}

export function remainingByTheme(covered: Set<string>) {
  const counts = new Map<Word['theme'], number>();
  for (const w of WORDS) if (!covered.has(w.id)) counts.set(w.theme, (counts.get(w.theme) ?? 0) + 1);
  return counts;
}

// One word per theme and eight guaranteed places per remaining round.
function feasible(covered: Set<string>, rounds: number): boolean {
  const left = CYCLE_LENGTH - rounds;
  return WORDS.length - covered.size <= COVERAGE_SLOTS * left &&
    [...remainingByTheme(covered).values()].every(n => n <= left);
}

// Once the course is complete, only its finale keeps a resumable replay.
function lessonForAnswers(course: Level[], completed: number): Level {
  return course[completed] ?? course.at(-1)!;
}

function validTargets(progress: Progress, lesson: Level, targets: string[]): boolean {
  if (!Array.isArray(targets) || targets.length !== LESSON_SIZE || new Set(targets).size !== LESSON_SIZE ||
    !lesson.wordIds.every(id => targets.includes(id))) return false;
  const eligible = eligibleReviewWords(WORDS, progress);
  const words = eligible.filter(w => targets.includes(w.id));
  if (words.length !== LESSON_SIZE) return false;
  if (!lesson.wordIds.length) return new Set(words.map(w => w.theme)).size === LESSON_SIZE;
  return lesson.id > 2 || words.every(w => w.theme === 'animals' || lesson.wordIds.includes(w.id));
}

function validLessonPlan(p: Progress, lesson: Level, targets?: string[]): boolean {
  if (targets === undefined) return lesson.wordIds.length > 0;
  if (!validTargets(p, lesson, targets) || targets.some(id => p.lastFinale?.includes(id))) return false;
  if (lesson.wordIds.length) return true;
  const { covered, rounds } = reviewCycle(p, true);
  return feasible(new Set([...covered, ...targets]), rounds + 1);
}

export function validProgress(value: unknown, ids: Set<string>): value is Progress {
  if (!validBase(value, ids, 2)) return false;
  const p = value as Progress;
  if (p.mixedLessons !== undefined && p.mixedLessons !== true) return false;
  // Validate the saved course before projecting a different lesson for play.
  const course = p.mixedLessons ? LEVELS : LEGACY_COURSE;
  if (p.lastFinale !== undefined && (p.completed.length !== course.length ||
    !validTargets(p, course.at(-1)!, p.lastFinale) || !p.lastFinale.every(id => p.stats[id]?.attempts > 0))) return false;
  if (p.focusWords !== undefined && (!Array.isArray(p.focusWords) ||
    new Set(p.focusWords).size !== p.focusWords.length ||
    !p.focusWords.every(id => ids.has(id) && p.stats[id]?.attempts > 0))) return false;
  const cycle = p.finale;
  if (cycle !== undefined) {
    if (!cycle || !p.lastFinale || !Number.isSafeInteger(cycle.rounds) || cycle.rounds < 1 ||
      !Array.isArray(cycle.words) || !cycle.words.every(id => ids.has(id) && p.stats[id]?.attempts > 0)) return false;
    const { covered, rounds } = reviewCycle(p);
    if (covered.size !== cycle.words.length || covered.size > rounds * LESSON_SIZE ||
      !p.lastFinale.every(id => covered.has(id)) || !feasible(covered, rounds)) return false;
  }
  const pending = p.pendingLesson;
  if (pending !== undefined) {
    const lesson = lessonForAnswers(course, p.completed.length);
    if (!pending || pending.level !== lesson.id || !validLessonPlan(p, lesson, pending.targets)) return false;
    const targets = lessonTargets(pending);
    if (!Array.isArray(pending.words) || !pending.words.length || pending.words.length >= targets.length ||
      new Set(pending.words).size !== pending.words.length ||
      !pending.words.every(id => targets.includes(id) && p.stats[id]?.attempts > 0)) return false;
  }
  if (!validHistory(p) || (p.suggestions !== undefined && typeof p.suggestions !== 'boolean')) return false;
  if (p.leaves !== undefined && (!Array.isArray(p.leaves) || new Set(p.leaves).size !== p.leaves.length ||
    !p.leaves.every(n => Number.isInteger(n) && n >= 1 && n <= 12))) return false;
  const scores = p.phrases;
  if (scores !== undefined && (!scores || !Number.isSafeInteger(scores.attempts) ||
    !Number.isSafeInteger(scores.correct) || scores.correct < 0 || scores.correct > scores.attempts)) return false;
  if (!Array.isArray(p.recentAnswered) || p.recentAnswered.length > 2 ||
    new Set(p.recentAnswered).size !== p.recentAnswered.length ||
    !p.recentAnswered.every(id => typeof id === 'string' && p.seen.includes(id) && p.stats[id]?.attempts > 0)) return false;
  return Object.entries(p.stats).every(([id, s]) => Number.isInteger(s.reviewStreak) && s.reviewStreak >= 0 &&
    s.reviewStreak <= 2 && s.reviewStreak <= s.firstCorrect && typeof s.starEarned === 'boolean' &&
    (s.reviewStreak !== 2 || (s.starEarned && !s.needsReview)) &&
    (!s.starEarned || s.firstCorrect >= 2) && validStudy(s, id, ids));
}

export type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
const snapshots = new WeakMap<Progress, { storage: StoragePort; raw: string | null }>();

export function loadProgress(storage: StoragePort, ids: Set<string>): { progress: Progress; status: 'ok' | 'corrupt' | 'unavailable' } {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { progress: freshProgress(), status: 'unavailable' }; }
  const loaded = (progress: Progress, status: 'ok' | 'corrupt' | 'unavailable') => {
    snapshots.set(progress, { storage, raw });
    return { progress, status };
  };
  if (raw === null) {
    let legacyRaw: string | null;
    try { legacyRaw = storage.getItem(LEGACY_STORAGE_KEY); } catch { return loaded(freshProgress(), 'unavailable'); }
    if (legacyRaw === null) return loaded(freshProgress(), 'ok');
    let legacy: unknown;
    try { legacy = JSON.parse(legacyRaw); } catch { return loaded(freshProgress(), 'corrupt'); }
    if (!validBase(legacy, ids, 1)) return loaded(freshProgress(), 'corrupt');
    const progress: Progress = {
      version: 2, completed: legacy.completed, seen: legacy.seen, seconds: legacy.seconds, sfx: legacy.sfx,
      stats: Object.fromEntries(Object.entries(legacy.stats).map(([id, { attempts, firstCorrect, assisted, lastPracticed, needsReview }]) =>
        [id, { attempts, firstCorrect, assisted, lastPracticed, needsReview, reviewStreak: 0, starEarned: false }])),
      recentAnswered: [],
      tutorialDone: false,
    };
    try {
      // Keep v1 byte-for-byte. Do not replace a v2 save created by another tab.
      if (storage.getItem(STORAGE_KEY) !== null) return loadProgress(storage, ids);
      const migrated = JSON.stringify(progress);
      storage.setItem(STORAGE_KEY, migrated);
      raw = migrated;
      return loaded(progress, 'ok');
    } catch { return loaded(progress, 'unavailable'); }
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (validProgress(parsed, ids)) return loaded(parsed, 'ok');
  } catch { /* Preserve the original storage entry when it cannot be decoded. */ }
  return loaded(freshProgress(), 'corrupt');
}

export function saveProgress(storage: StoragePort, progress: Progress): boolean {
  try {
    const raw = storage.getItem(STORAGE_KEY), snapshot = snapshots.get(progress);
    if (snapshot?.storage === storage && snapshot.raw !== raw) return false;
    const next = JSON.stringify(progress);
    if (next !== raw) storage.setItem(STORAGE_KEY, next);
    snapshots.set(progress, { storage, raw: next });
    return true;
  } catch { return false; }
}

export function markSeen(progress: Progress, id: string): void {
  if (!progress.seen.includes(id)) progress.seen.push(id);
}

/** Apply the offset at each instant, including on daylight-saving transitions. */
export function localDay(time: number): number {
  return Math.floor((time - new Date(time).getTimezoneOffset() * 60_000) / 86_400_000);
}

export function reviewDue(stat: WordStat | undefined, day: number): boolean {
  return !!stat?.attempts && (stat.needsReview || (stat.daily?.dueDay ?? localDay(stat.lastPracticed) + 1) <= day);
}

/** Only previously answered words can contribute an independent recall. */
export function markExposure(progress: Progress, ids: string[], now = Date.now()): boolean {
  const day = localDay(now);
  if (!Number.isFinite(day) || day < -1) return false;
  let changed = false;
  for (const id of ids) {
    const stat = progress.stats[id];
    if (!stat?.attempts || (stat.exposedDay ?? -2) >= day) continue;
    stat.exposedDay = day;
    changed = true;
  }
  return changed;
}

/** Persist this reservation before revealing the prompt. Only this live attempt
 * may ignore its own exposure. Reopening an abandoned question is a replay. */
export function beginChoice(progress: Progress, id: string, mode: PracticeMode, now = Date.now()): Choice {
  const startDay = localDay(now);
  const reserved = markExposure(progress, [id], now);
  return { mode, startDay, helped: !reserved && progress.stats[id]?.exposedDay === startDay, reserved };
}

function recordDay(progress: Progress, stat: WordStat, correct: boolean, day: number, choice?: Choice): void {
  let daily = stat.daily;
  if (daily && day < daily.day) return; // A clock rollback cannot earn another recall.
  if (!daily || day > daily.day) {
    const practicedBefore = !!daily || (stat.attempts > 0 && localDay(stat.lastPracticed) < day);
    const delayed = practicedBefore ? correct : null;
    const due = day >= (daily?.dueDay ?? day);
    // Old writers may replace daily, or update only lastPracticed. Restart the
    // known count rather than inferring unobserved dates or first choices.
    const known = daily?.sample && daily.day === localDay(stat.lastPracticed) ? daily.sample.days : 0;
    const days = Math.min(3, known + 1);
    const helped = days < 2 || choice?.startDay !== day || choice.mode === 'mixed' ||
      (stat.exposedDay ?? -2) > day ? null : choice.helped || (!choice.reserved && stat.exposedDay === day);
    // Count only new, unaided first submissions. Never reconstruct older days from totals.
    const history = progress.history;
    while (history?.length && day - history[0][0] >= 2 * PERIOD) history.shift();
    if (helped === false) {
      let row = history?.at(-1);
      if (!row || row[0] < day) {
        row = [day, 0, 0, 0, 0];
        (progress.history ??= []).push(row);
      }
      if (row[0] === day) {
        const index = choice?.mode === 'listen' ? 1 : 3;
        row[index]++;
        if (correct) row[index + 1]++;
      }
    }
    daily = {
      day, attempts: 0, correct: 0, delayed,
      sample: { days, mode: choice?.mode ?? 'mixed', helped },
      recalls: Math.min(2, (daily?.recalls ?? 0) + Number(delayed)),
      step: daily?.step ?? 0, dueDay: daily?.dueDay ?? day + 1,
    };
    // Early practice counts today but must not keep postponing a scheduled review.
    if (delayed && due) {
      daily.step = Math.min(daily.step + 1, INTERVALS.length - 1);
      daily.dueDay = day + INTERVALS[daily.step];
    }
    stat.daily = daily;
  }
  daily.attempts++;
  if (correct) daily.correct++;
  else { daily.step = 0; daily.dueDay = day + 1; }
}

export function growthStage(stat?: WordStat): number {
  const recalls = stat?.daily?.recalls;
  if (recalls) return 2 + recalls;
  return stat?.starEarned ? 2 : stat?.attempts ? 1 : 0;
}

export function studySummary(progress: Progress, now = Date.now()) {
  const day = localDay(now);
  let todayAttempts = 0, todayCorrect = 0, todayWords = 0, delayedAttempts = 0, delayedCorrect = 0, due = 0;
  const confusions: { target: string; selected: string; count: number }[] = [];
  for (const [target, stat] of Object.entries(progress.stats)) {
    const d = stat.daily;
    if (d?.day === day) {
      todayWords++;
      todayAttempts += d.attempts;
      todayCorrect += d.correct;
      if (d.delayed !== null) {
        delayedAttempts++;
        if (d.delayed) delayedCorrect++;
      }
    }
    if (reviewDue(stat, day)) due++;
    for (const [selected, count] of Object.entries(stat.confusions ?? {})) {
      if (count >= 2) confusions.push({ target, selected, count });
    }
  }
  confusions.sort((a, b) => b.count - a.count);
  return { todayAttempts, todayCorrect, todayWords, delayedAttempts, delayedCorrect, confusions, due };
}

export function firstChoiceSummary(progress: Progress, now = Date.now()) {
  const empty = () => ({ attempts: 0, correct: 0 });
  const counts = { listen: empty(), read: empty(), helped: empty() };
  const day = localDay(now);
  for (const { daily } of Object.values(progress.stats)) {
    const s = daily?.sample;
    if (daily?.day !== day || !s || s.helped === null || s.mode === 'mixed') continue;
    const group = counts[s.helped ? 'helped' : s.mode];
    group.attempts++;
    if (daily.delayed) group.correct++;
  }
  return counts;
}

/** Two adjacent calendar periods. Missing days never count as failed answers. */
export function trendSummary(progress: Progress, now = Date.now()) {
  const today = localDay(now);
  const compare = (index: number) => {
    const pair = [PERIOD, 0].map(start => {
      let days = 0, attempts = 0, correct = 0;
      for (const row of progress.history ?? []) {
        const age = today - row[0];
        if (age >= start && age < start + PERIOD && row[index]) {
          days++;
          attempts += row[index];
          correct += row[index + 1];
        }
      }
      return { days, attempts, correct };
    });
    if (pair.every(period => period.days >= 3 && period.attempts >= 6)) return pair;
  };
  const listen = compare(1), read = compare(3);
  const slow = !!progress.suggestions && [listen, read].some(pair => pair && pair[1].correct / pair[1].attempts < 0.6);
  return { listen, read, slow };
}

export function recordFirstChoice(progress: Progress, id: string, correct: boolean, now = Date.now(), selectedId?: string, choice?: Choice): void {
  const stat = progress.stats[id] ?? {
    attempts: 0, firstCorrect: 0, assisted: 0, lastPracticed: 0,
    needsReview: false, reviewStreak: 0, starEarned: false,
  };
  if (stat.attempts === Number.MAX_SAFE_INTEGER) return;
  if (!nonNegative(now) || !Number.isFinite(new Date(now).getTime())) now = Date.now();
  recordDay(progress, stat, correct, localDay(now), choice);
  stat.attempts++;
  if (correct) {
    stat.firstCorrect++;
    if (!progress.recentAnswered.includes(id)) {
      stat.reviewStreak = Math.min(2, stat.reviewStreak + 1);
      if (stat.reviewStreak === 2) {
        stat.starEarned = true;
        stat.needsReview = false;
      }
    }
  } else {
    stat.reviewStreak = 0;
    stat.needsReview = true;
    if (selectedId && selectedId !== id && progress.seen.includes(selectedId)) {
      const pairs = stat.confusions ??= {};
      pairs[selectedId] = (pairs[selectedId] ?? 0) + 1;
    }
  }
  stat.lastPracticed = now;
  progress.stats[id] = stat;
  markSeen(progress, id);
  progress.recentAnswered = [...progress.recentAnswered.filter(wordId => wordId !== id), id].slice(-2);
}

/** Kept for callers importing the v1 API; V2 never permits a second answer. */
export function recordAssistedCompletion(_progress: Progress, _id: string): void {
}

export function completeLevel(progress: Progress, id: number): void {
  if (Number.isInteger(id) && id >= 1 && id <= levelsFor(progress).length &&
    (id === 1 || progress.completed.includes(id - 1)) && !progress.completed.includes(id)) {
    progress.completed.push(id);
    if (progress.pendingLesson?.level === id) delete progress.pendingLesson;
  }
}

/** Called after a submitted answer in the current campaign lesson or its makeup. */
export function recordLessonWord(progress: Progress, level: number, id: string, targets?: string[]): void {
  const levels = levelsFor(progress);
  const lesson = lessonForAnswers(levels, progress.completed.length);
  if (lesson.id !== level || !progress.stats[id]?.attempts) return;
  let pending = progress.pendingLesson;
  const carried = level === 2 ? carriedReviews(progress) : [];
  if (!pending || carried.length) {
    // Switch only on a real answer to the new lesson, after its cards have
    // played. Keep all statistics, even for answers beyond the five credits.
    if (carried.length && !carried.every(word => targets?.includes(word))) return;
    if (!validLessonPlan(progress, lesson, targets)) return;
    pending = { level, words: carried };
    if (targets) pending.targets = [...targets];
  }
  const required = lessonTargets(pending);
  if (pending.level !== level || !required.includes(id) || pending.words.includes(id)) return;
  if (levels === LEVELS && pending.targets) progress.mixedLessons = true;
  // Opening the next preview alone must not erase the completed cycle.
  if (!lesson.wordIds.length && !pending.words.length && progress.finale &&
    progress.finale.rounds % CYCLE_LENGTH === 0) delete progress.focusWords;
  pending.words.push(id);
  if (pending.words.length < required.length) {
    progress.pendingLesson = pending;
    return;
  }
  if (!lesson.wordIds.length) {
    const { covered } = reviewCycle(progress, true);
    progress.finale = { rounds: (progress.finale?.rounds ?? 0) + 1, words: [...new Set([...covered, ...required])] };
    progress.lastFinale = [...required];
  }
  if (progress.completed.includes(level)) delete progress.pendingLesson;
  else completeLevel(progress, level);
}
