import type { Word } from './content.ts';
import type { Progress } from './progress.ts';

export interface Question {
  id: string;
  word: Word;
  options: Word[];
  wrongIds: string[];
  answered: boolean;
  firstRecorded: boolean;
}

/** A three-choice exercise needs at least three introduced words in its theme. */
export function eligibleReviewWords(all: Word[], progress: Progress): Word[] {
  const seen = all.filter(w => progress.seen.includes(w.id));
  return seen.filter(w => seen.filter(other => other.theme === w.theme).length >= 3);
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export class QuestionDeck {
  private current: Word[];
  private previous: Word[];
  private available: Word[];
  private count = 0;
  private lastId = '';
  private cycle: Word[] = [];
  private random: () => number;

  constructor(current: Word[], all: Word[], progress: Progress, random: () => number = Math.random) {
    if (current.length === 0) throw new Error('需要至少一个已经学过的单词');
    this.current = shuffle(current, random);
    this.random = random;
    const currentIds = new Set(current.map(w => w.id));
    this.available = all.filter(w => currentIds.has(w.id) || progress.seen.includes(w.id));
    this.previous = this.available.filter(w => !currentIds.has(w.id) &&
      this.available.filter(other => other.theme === w.theme).length >= 3).sort((a, b) => {
      const sa = progress.stats[a.id]; const sb = progress.stats[b.id];
      return Number(sb?.needsReview ?? false) - Number(sa?.needsReview ?? false) ||
        (sa?.lastPracticed ?? 0) - (sb?.lastPracticed ?? 0);
    });
  }

  next(): Question {
    let word: Word;
    if (this.count < this.current.length) {
      word = this.current[this.count];
    } else if (this.previous.length && (this.count - this.current.length + 1) % 4 === 0) {
      word = this.previous.shift()!;
      this.previous.push(word);
    } else {
      if (!this.cycle.length) {
        this.cycle = shuffle(this.current, this.random);
        if (this.cycle.length > 1 && this.cycle[0].id === this.lastId) this.cycle.push(this.cycle.shift()!);
      }
      word = this.cycle.shift()!;
    }
    this.lastId = word.id;
    this.count++;
    const distractors = shuffle(this.available.filter(w => w.theme === word.theme && w.id !== word.id), this.random).slice(0, 2);
    if (distractors.length !== 2) throw new Error('请先学习同一主题的至少三个词');
    return {
      id: `question-${this.count}`, word, options: shuffle([word, ...distractors], this.random),
      wrongIds: [], answered: false, firstRecorded: false,
    };
  }
}
