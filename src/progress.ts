export const STORAGE_KEY = 'word-garden:progress:v2';
export const LEGACY_STORAGE_KEY = 'word-garden:progress:v1';

const INTERVALS = [1, 3, 7, 14, 30];

/** Keep one daily snapshot per word, without storing a history of play times. */
interface DailyStudy {
  day: number;
  attempts: number;
  correct: number;
  delayed: boolean | null;
  recalls: number;
  step: number;
  dueDay: number;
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
  confusions?: Record<string, number>;
}

export interface Progress {
  version: 2;
  completed: number[];
  seen: string[];
  stats: Record<string, WordStat>;
  seconds: number;
  tutorialDone: boolean;
  sfx: boolean;
  recentAnswered: string[];
}

export function freshProgress(): Progress {
  return { version: 2, completed: [], seen: [], stats: {}, seconds: 0, tutorialDone: false, sfx: true, recentAnswered: [] };
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

type LegacyStat = Omit<WordStat, 'reviewStreak' | 'starEarned' | 'daily' | 'confusions'>;
type LegacyProgress = Omit<Progress, 'version' | 'stats' | 'recentAnswered'> & { version: 1; stats: Record<string, LegacyStat> };

function validBase(value: unknown, ids: Set<string>, version: 1 | 2): value is LegacyProgress | Progress {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<LegacyProgress | Progress>;
  const lastLevel = version === 1 ? 6 : 24;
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

export function validProgress(value: unknown, ids: Set<string>): value is Progress {
  if (!validBase(value, ids, 2)) return false;
  const p = value as Progress;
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
      ...legacy,
      version: 2,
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

function recordDay(stat: WordStat, correct: boolean, day: number): void {
  let daily = stat.daily;
  if (daily && day < daily.day) return; // A clock rollback cannot earn another recall.
  if (!daily || day > daily.day) {
    const practicedBefore = !!daily || (stat.attempts > 0 && localDay(stat.lastPracticed) < day);
    const delayed = practicedBefore ? correct : null;
    const due = day >= (daily?.dueDay ?? day);
    daily = {
      day, attempts: 0, correct: 0, delayed,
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

export function recordFirstChoice(progress: Progress, id: string, correct: boolean, now = Date.now(), selectedId?: string): void {
  const stat = progress.stats[id] ?? {
    attempts: 0, firstCorrect: 0, assisted: 0, lastPracticed: 0,
    needsReview: false, reviewStreak: 0, starEarned: false,
  };
  if (stat.attempts === Number.MAX_SAFE_INTEGER) return;
  if (!nonNegative(now) || !Number.isFinite(new Date(now).getTime())) now = Date.now();
  recordDay(stat, correct, localDay(now));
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
  if (Number.isInteger(id) && id >= 1 && id <= 24 &&
    (id === 1 || progress.completed.includes(id - 1)) && !progress.completed.includes(id)) progress.completed.push(id);
}
