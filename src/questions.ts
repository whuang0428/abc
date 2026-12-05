import type { Word } from './content.ts';
import type { Progress } from './progress.ts';

export interface Question {
  id: string;
  word: Word;
  options: Word[];
  answered: boolean;
  correct: boolean | null;
  selectedId: string | null;
}

/** A three-choice exercise needs at least three introduced words in its theme. */
export function eligibleReviewWords(all: Word[], progress: Progress): Word[] {
  const ids = new Set(progress.seen);
  const seen = all.filter(w => ids.has(w.id));
  const counts = new Map<string, number>();
  for (const word of seen) counts.set(word.theme, (counts.get(word.theme) ?? 0) + 1);
  return seen.filter(w => (counts.get(w.theme) ?? 0) >= 3);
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
  readonly targetWords: Word[];
  private current: Word[];
  private previous: Word[];
  private available: Word[];
  private coverage: Word[];
  private progress: Progress;
  private count = 0;
  private afterCoverage = 0;
  private lastAsked = new Map<string, number>();
  private random: () => number;

  constructor(current: Word[], all: Word[], progress: Progress, random: () => number = Math.random) {
    const requested = [...new Map(current.map(word => [word.id, word])).values()];
    if (requested.length === 0 || requested.length > 5) throw new Error('每局需要 1 至 5 个学习词');
    this.progress = progress;
    this.random = random;
    const currentIds = new Set(requested.map(w => w.id));
    const seenIds = new Set(progress.seen);
    this.available = all.filter(w => currentIds.has(w.id) || seenIds.has(w.id));
    const eligible = this.available.filter(w => this.available.filter(other => other.theme === w.theme).length >= 3);
    if (requested.some(w => !eligible.some(other => other.id === w.id))) throw new Error('请先学习同一主题的至少三个词');
    this.current = [...requested];
    const oldWords = eligible.filter(w => !currentIds.has(w.id)).sort((a, b) => this.priority(a, b));
    // A small review selection still needs three distinct targets to space repeats.
    while (this.current.length < 3 && oldWords.length) this.current.push(oldWords.shift()!);
    if (this.current.length < 3) throw new Error('间隔复习需要至少三个已学单词');
    this.previous = oldWords.slice(0, 3);
    this.coverage = shuffle(requested, random);
    this.targetWords = [...this.current, ...this.previous];
  }

  private priority(a: Word, b: Word): number {
    const sa = this.progress.stats[a.id], sb = this.progress.stats[b.id];
    return Number(sb?.needsReview ?? false) - Number(sa?.needsReview ?? false) ||
      (sa?.lastPracticed ?? 0) - (sb?.lastPracticed ?? 0);
  }

  private choose(words: Word[]): Word | undefined {
    return shuffle(words.filter(word => !this.progress.recentAnswered.includes(word.id)), this.random)
      .sort((a, b) => Number(this.progress.stats[b.id]?.needsReview ?? false) - Number(this.progress.stats[a.id]?.needsReview ?? false) ||
        (this.lastAsked.get(a.id) ?? 0) - (this.lastAsked.get(b.id) ?? 0))[0];
  }

  next(): Question {
    let word: Word | undefined;
    if (this.coverage.length) {
      const index = this.coverage.findIndex(w => !this.progress.recentAnswered.includes(w.id));
      if (index >= 0) word = this.coverage.splice(index, 1)[0];
    } else {
      this.afterCoverage++;
      if (this.afterCoverage % 4 === 0) word = this.choose(this.previous);
    }
    word ??= this.choose(this.current);
    if (!word) throw new Error('没有满足间隔要求的学习词');
    this.count++;
    this.lastAsked.set(word.id, this.count);
    const distractors = shuffle(this.available.filter(w => w.theme === word.theme && w.id !== word.id), this.random).slice(0, 2);
    if (distractors.length !== 2) throw new Error('请先学习同一主题的至少三个词');
    return {
      id: `question-${this.count}`, word, options: shuffle([word, ...distractors], this.random),
      answered: false, correct: null, selectedId: null,
    };
  }
}
