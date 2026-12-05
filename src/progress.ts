export const STORAGE_KEY = 'word-garden:progress:v2';
export const LEGACY_STORAGE_KEY = 'word-garden:progress:v1';

export interface WordStat {
  attempts: number;
  firstCorrect: number;
  assisted: number;
  lastPracticed: number;
  needsReview: boolean;
  reviewStreak: number;
  starEarned: boolean;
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

type LegacyStat = Omit<WordStat, 'reviewStreak' | 'starEarned'>;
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

export function validProgress(value: unknown, ids: Set<string>): value is Progress {
  if (!validBase(value, ids, 2)) return false;
  const p = value as Progress;
  if (!Array.isArray(p.recentAnswered) || p.recentAnswered.length > 2 ||
    new Set(p.recentAnswered).size !== p.recentAnswered.length ||
    !p.recentAnswered.every(id => typeof id === 'string' && p.seen.includes(id) && p.stats[id]?.attempts > 0)) return false;
  return Object.values(p.stats).every(s => Number.isInteger(s.reviewStreak) && s.reviewStreak >= 0 &&
    s.reviewStreak <= 2 && s.reviewStreak <= s.firstCorrect && typeof s.starEarned === 'boolean' &&
    (s.reviewStreak !== 2 || (s.starEarned && !s.needsReview)) &&
    (!s.starEarned || s.firstCorrect >= 2));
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
      stats: Object.fromEntries(Object.entries(legacy.stats).map(([id, stat]) =>
        [id, { ...stat, reviewStreak: 0, starEarned: false }])),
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

export function recordFirstChoice(progress: Progress, id: string, correct: boolean, now = Date.now()): void {
  const stat = progress.stats[id] ?? {
    attempts: 0, firstCorrect: 0, assisted: 0, lastPracticed: 0,
    needsReview: false, reviewStreak: 0, starEarned: false,
  };
  if (stat.attempts === Number.MAX_SAFE_INTEGER) return;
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
  }
  stat.lastPracticed = nonNegative(now) ? now : Date.now();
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
