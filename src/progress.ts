export const STORAGE_KEY = 'word-garden:progress:v1';

export interface WordStat {
  attempts: number;
  firstCorrect: number;
  assisted: number;
  lastPracticed: number;
  needsReview: boolean;
}

export interface Progress {
  version: 1;
  completed: number[];
  seen: string[];
  stats: Record<string, WordStat>;
  seconds: number;
  tutorialDone: boolean;
  sfx: boolean;
}

export function freshProgress(): Progress {
  return { version: 1, completed: [], seen: [], stats: {}, seconds: 0, tutorialDone: false, sfx: true };
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

export function validProgress(value: unknown, ids: Set<string>): value is Progress {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Progress>;
  if (p.version !== 1 || !Array.isArray(p.completed) || !p.completed.every(n => Number.isInteger(n) && n >= 1 && n <= 6)) return false;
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

export type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
const snapshots = new WeakMap<Progress, { storage: StoragePort; raw: string | null }>();

export function loadProgress(storage: StoragePort, ids: Set<string>): { progress: Progress; status: 'ok' | 'corrupt' | 'unavailable' } {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { progress: freshProgress(), status: 'unavailable' }; }
  const loaded = (progress: Progress, status: 'ok' | 'corrupt') => {
    snapshots.set(progress, { storage, raw });
    return { progress, status };
  };
  if (raw === null) return loaded(freshProgress(), 'ok');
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
  const stat = progress.stats[id] ?? { attempts: 0, firstCorrect: 0, assisted: 0, lastPracticed: 0, needsReview: false };
  if (stat.attempts === Number.MAX_SAFE_INTEGER) return;
  stat.attempts++;
  if (correct) stat.firstCorrect++;
  stat.needsReview = !correct;
  stat.lastPracticed = now;
  progress.stats[id] = stat;
}

export function recordAssistedCompletion(progress: Progress, id: string): void {
  const stat = progress.stats[id];
  if (stat && stat.assisted + stat.firstCorrect < stat.attempts) stat.assisted++;
}

export function completeLevel(progress: Progress, id: number): void {
  if (!progress.completed.includes(id)) progress.completed.push(id);
}
