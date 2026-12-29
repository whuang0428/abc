import * as lessons from './lessons.ts';
import type { Theme } from './lessons.ts';
export type { Theme } from './lessons.ts';

// Build embeds the same static lesson data in the HTML. No second fetch on
// startup, and Node tools and development use the typed source directly.
const { THEMES, ENTRIES, LEVEL_TITLES }: typeof lessons = import.meta.env?.PROD
  ? JSON.parse(document.getElementById('lessons')!.textContent!) : lessons;
export { THEMES };

export interface Word {
  id: string;
  english: string;
  chinese: string;
  ipa: string;
  theme: Theme;
  image: string;
  audio: string;
  accent?: 'en-US';
  ipaSource?: string;
}

export interface Level {
  id: number;
  title: string;
  theme: Theme;
  wordIds: string[];
  rows: 3 | 5;
  totalZombies: number;
  spawnInterval: number;
}

const WAV_WORDS = new Set(['lemon', 'pink', 'orange']);

export const WORDS: Word[] = ENTRIES.map(([id, chinese, ipa, theme]) => ({
  id,
  english: id,
  chinese,
  ipa,
  theme,
  image: `assets/words/${id}.svg`,
  audio: `audio/${id}.${WAV_WORDS.has(id) ? 'wav' : 'ogg'}`,
  accent: 'en-US',
  ipaSource: `https://en.wiktionary.org/wiki/${id}#Pronunciation`,
}));

export const PRESSURE_LEVELS: Pick<Level, 'rows' | 'totalZombies' | 'spawnInterval'>[] = [
  { rows: 3, totalZombies: 8, spawnInterval: 20 },
  { rows: 5, totalZombies: 10, spawnInterval: 19 },
  { rows: 5, totalZombies: 11, spawnInterval: 18 },
  { rows: 5, totalZombies: 12, spawnInterval: 17 },
  { rows: 5, totalZombies: 13, spawnInterval: 16 },
  { rows: 5, totalZombies: 14, spawnInterval: 15 },
];

export const LESSON_SIZE = 10;

/** Keep the original five-word units for saves that have already completed the old second lesson. */
export const LEGACY_LEVELS: Level[] = LEVEL_TITLES.map((title, index) => ({
  id: index + 1,
  title,
  theme: WORDS[index * 5].theme,
  wordIds: WORDS.slice(index * 5, index * 5 + 5).map(word => word.id),
  ...PRESSURE_LEVELS[Math.min(index, PRESSURE_LEVELS.length - 1)],
}));

// Retain the difficulty at each position while moving the vocabulary forward one unit.
export const LEVELS: Level[] = LEGACY_LEVELS.map((level, index) => {
  if (!index) return { ...level, wordIds: WORDS.slice(0, LESSON_SIZE).map(w => w.id) };
  const unit = LEGACY_LEVELS[index + 1];
  return unit ? { ...level, title: unit.title, theme: unit.theme, wordIds: unit.wordIds }
    : { ...level, title: '综合复习', wordIds: [] };
});

// Keep the original 24 units intact and share the same review finale.
export const LEGACY_COURSE: Level[] = [
  ...LEGACY_LEVELS,
  { ...LEVELS[LEVELS.length - 1], id: LEGACY_LEVELS.length + 1 },
];

export const OFFLINE_WORDS = WORDS.filter(w => LEVELS[0].wordIds.includes(w.id) || LEVELS[1].wordIds.includes(w.id));

/** Optional runs share the lesson and never change the campaign's level data. */
export function adventure(level: Level, mode: 'full' | 'short' | 'special'): Level & { firstRow?: number } {
  if (mode === 'short' && level.id >= 6) return { ...level, totalZombies: 8 };
  if (mode === 'special' && level.id === 6) return { ...level, firstRow: 2 };
  return level;
}
