import { STORAGE_KEY, validProgress } from './progress.ts';
import type { Progress, StoragePort } from './progress.ts';

export const BACKUP_LIMIT = 1_000_000;

/** One port per open profile. Keep the original v1 and v2 keys for the first child. */
export function profileStorage(base: StoragePort, slot: 1 | 2) {
  const suffix = slot === 2 ? ':2' : '';
  let snapshot: string | null | undefined;
  return {
    key: STORAGE_KEY + suffix,
    get snapshot() { return snapshot; },
    getItem(key: string) {
      const raw = base.getItem(key + suffix);
      if (key === STORAGE_KEY && snapshot === undefined) snapshot = raw;
      return raw;
    },
    setItem(key: string, raw: string) {
      base.setItem(key + suffix, raw);
      if (key === STORAGE_KEY) snapshot = raw;
    },
  };
}

export function exportBackup(progress: Progress, slot: 1 | 2): string {
  const backup = { format: 'word-garden:backup:1', slot, progress };
  const data = JSON.stringify(backup);
  // FNV-1a over the serialized fields detects accidental edits, not authorship.
  let checksum = 2166136261;
  for (let i = 0; i < data.length; i++) checksum = Math.imul(checksum ^ data.charCodeAt(i), 16777619);
  return JSON.stringify({ ...backup, checksum: checksum >>> 0 });
}

export function previewBackup(text: string, ids: Set<string>, target: ReturnType<typeof profileStorage>) {
  const before = target.snapshot;
  if (before === undefined || text.length > BACKUP_LIMIT) return null;
  try {
    const { slot, progress }: { slot: unknown; progress: unknown } = JSON.parse(text);
    if ((slot !== 1 && slot !== 2) || !validProgress(progress, ids) || exportBackup(progress, slot) !== text) return null;
    // Capture the exact validated value, independent of any edits to the preview.
    const raw = JSON.stringify(progress);
    return {
      slot, progress,
      commit(): boolean {
        try {
          if (target.snapshot !== before || target.getItem(STORAGE_KEY) !== before) return false;
          target.setItem(STORAGE_KEY, raw);
          return true;
        } catch { return false; }
      },
    };
  } catch { return null; }
}
