import { LESSON_SIZE, type Level, type Word } from './content.ts';
import type { Progress } from './progress.ts';
import { carriedReviews, eligibleReviewWords, localDay, reviewDue, reviewCycle, currentCycle, remainingByTheme, COVERAGE_SLOTS, CYCLE_LENGTH } from './progress.ts';
export { eligibleReviewWords };

export interface Question {
  id: string;
  word: Word;
  options: Word[];
  answered: boolean;
  correct: boolean | null;
  selectedId: string | null;
}

function byPracticeAge({ stats }: Progress) {
  return (a: Word, b: Word) =>
    (stats[a.id]?.lastPracticed ?? 0) - (stats[b.id]?.lastPracticed ?? 0) ||
    (stats[a.id]?.attempts ?? 0) - (stats[b.id]?.attempts ?? 0);
}

/** Reserve one place for an unpractised or long-neglected word even during a run of errors. */
function reviewPool(words: Word[], progress: Progress, limit: number, now: number): Word[] {
  if (!(limit >= 1)) return [];
  const stats = progress.stats, day = localDay(now), oldest = byPracticeAge(progress);
  const priority = (w: Word) => stats[w.id]?.needsReview ? 2 : Number(reviewDue(stats[w.id], day));
  const ranked = words.sort((a, b) => priority(b) - priority(a) || oldest(a, b));
  if (ranked.length <= limit || limit === 1) return ranked.slice(0, limit);
  const rest = ranked.slice(limit - 1);
  return [...ranked.slice(0, limit - 1), rest.reduce((a, b) => oldest(a, b) <= 0 ? a : b)];
}

/** Protect the eight coverage places before filling the two reinforcement places. */
function finaleWords(all: Word[], progress: Progress, now: number): Word[] {
  // In a new cycle the previous set excludes at most one word per theme.
  const pool = all.filter(w => !progress.lastFinale?.includes(w.id));
  const day = localDay(now), oldest = byPracticeAge(progress);
  const priority = (w: Word) => {
    const s = progress.stats[w.id];
    if (s?.needsReview) return 3;
    if (!s || !reviewDue(s, day)) return 0;
    return s.firstCorrect < s.attempts ? 2 : 1;
  };
  const { covered, rounds } = reviewCycle(progress, true);
  const remaining = remainingByTheme(covered);
  const misses = (w: Word) => {
    const s = progress.stats[w.id];
    return s?.needsReview ? mistakes(progress, w) : 0;
  };
  const ranked = pool.sort((a, b) => priority(b) - priority(a) || misses(b) - misses(a) || oldest(a, b));
  const onePerTheme = (words: Word[]) => words.filter((w, i) => words.findIndex(v => v.theme === w.theme) === i);
  const focus = onePerTheme(ranked);
  const bonus = LESSON_SIZE - COVERAGE_SLOTS;
  const required = (w: Word) => remaining.get(w.theme) === CYCLE_LENGTH - rounds;
  const preferred = focus.filter(w => !required(w)).slice(0, bonus);
  // A theme with as many words left as rounds must appear in every remaining
  // round. Otherwise leave the highest-priority themes free for reinforcement.
  const order = (w: Word) => required(w) ? 0
    : preferred.some(v => v.theme === w.theme) ? 2 : 1;
  const unseen = pool.filter(w => !covered.has(w.id));
  const core = onePerTheme(unseen.sort((a, b) => order(a) - order(b) ||
    remaining.get(b.theme)! - remaining.get(a.theme)! || oldest(a, b))).slice(0, COVERAGE_SLOTS);
  const extra = focus.filter(w => !core.some(v => v.theme === w.theme)).slice(0, bonus);
  // Near the end some themes have no unseen words. Fill spare slots by age.
  return onePerTheme([...extra, ...core, ...pool.sort(oldest)]).slice(0, LESSON_SIZE);
}

export function selectLessonWords(level: Level, all: Word[], progress: Progress, now = Date.now()): Word[] {
  const core = all.filter(w => level.wordIds.includes(w.id));
  const count = LESSON_SIZE - core.length;
  if (!count) return core;
  if (!level.wordIds.length) return finaleWords(all, progress, now);
  const eligible = eligibleReviewWords(all, progress);
  // A replay of the first two lessons must also fit the offline pack.
  const pool = all.filter(w => !level.wordIds.includes(w.id) &&
    (level.id <= 2 ? w.theme === 'animals' : w.theme === level.theme));
  const previous = eligible.filter(w => !level.wordIds.includes(w.id) && (level.id > 2 || w.theme === 'animals'));
  const answered = level.id === 2 ? carriedReviews(progress) : [];
  const credited = pool.filter(w => answered.includes(w.id));
  // In the earliest five-word course some animals were never introduced.
  // Include those missing words here so that advancing to fruit cannot skip them.
  const untried = level.id === 2 && !progress.mixedLessons && progress.completed.length === 1
    ? pool.filter(w => !progress.stats[w.id]?.attempts) : [];
  const fixed = [...credited, ...untried].slice(0, count);
  const review = [...fixed, ...reviewPool(previous.filter(w => !fixed.includes(w)), progress, count - fixed.length, now)];
  // Older profiles may have unlocked levels with a sparse word history.
  return [...core, ...review, ...pool.filter(w => !review.includes(w)).slice(0, count - review.length)];
}

export function selectReviewWords(all: Word[], progress: Progress, limit = 5, now = Date.now()): Word[] {
  return reviewPool(eligibleReviewWords(all, progress), progress, Math.min(5, Math.floor(limit)), now);
}

/** Home practice only. Keep the error prefix, then rotate due words which
 * have not yet had a second day of practice. Battle decks keep reviewPool. */
export function selectDailyWords(all: Word[], progress: Progress, now = Date.now()): Word[] {
  const eligible = eligibleReviewWords(all, progress);
  const { stats } = progress, day = localDay(now);
  const queue = selectReviewWords(all, progress, 5, now);
  const reserved = Math.min(4, Math.max(1, eligible.filter(w => stats[w.id]?.needsReview).length));
  const once = eligible.filter(w => stats[w.id]?.daily?.sample?.days === 1 && reviewDue(stats[w.id], day))
    .sort((a, b) => stats[a.id].lastPracticed - stats[b.id].lastPracticed);
  return [...new Set([...queue.slice(0, reserved), ...once, ...queue])].slice(0, 5);
}

export function mistakes(p: Progress, word: Word): number {
  const stat = p.stats[word.id];
  return stat ? stat.attempts - stat.firstCorrect : 0;
}

export function focusLists(all: Word[], p: Progress) {
  const eligible = eligibleReviewWords(all, p);
  const { covered } = currentCycle(p);
  const oldest = byPracticeAge(p);
  const missing = eligible.filter(w => !covered.has(w.id)).sort(oldest);
  // History also covers words that no longer need review or lack distractors.
  const mistakeHistory = all.filter(w => mistakes(p, w) > 0).sort((a, b) =>
    mistakes(p, b) - mistakes(p, a) || oldest(a, b));
  const errors = mistakeHistory.filter(w => p.stats[w.id].needsReview && mistakes(p, w) >= 2 && eligible.includes(w));
  return { missing, errors, mistakeHistory };
}

export function selectErrorWords(all: Word[], progress: Progress): Word[] {
  return eligibleReviewWords(all, progress).filter(w => progress.stats[w.id]?.needsReview)
    .sort((a, b) => progress.stats[a.id].lastPracticed - progress.stats[b.id].lastPracticed).slice(0, 3);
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

  constructor(current: Word[], all: Word[], progress: Progress, random: () => number = Math.random, now = Date.now()) {
    const requested = [...new Map(current.map(word => [word.id, word])).values()];
    if (requested.length === 0 || requested.length > LESSON_SIZE) throw new Error(`每局需要 1 至 ${LESSON_SIZE} 个学习词`);
    this.progress = progress;
    this.random = random;
    const currentIds = new Set(requested.map(w => w.id));
    const seenIds = new Set(progress.seen);
    this.available = all.filter(w => currentIds.has(w.id) || seenIds.has(w.id));
    const eligible = this.available.filter(w => this.available.filter(other => other.theme === w.theme).length >= 3);
    if (requested.some(w => !eligible.some(other => other.id === w.id))) throw new Error('请先学习同一主题的至少三个词');
    this.current = [...requested];
    const oldWords = requested.length > 5 ? [] : reviewPool(eligible.filter(w => !currentIds.has(w.id)), progress,
      3 + Math.max(0, 3 - this.current.length), now);
    // A small review selection still needs three distinct targets to space repeats.
    while (this.current.length < 3 && oldWords.length) this.current.push(oldWords.shift()!);
    if (this.current.length < 3) throw new Error('间隔复习需要至少三个已学单词');
    this.previous = oldWords.slice(0, 3);
    if (requested.length === LESSON_SIZE) {
      const half = LESSON_SIZE / 2;
      const review = shuffle(requested.slice(half), random);
      this.coverage = shuffle(requested.slice(0, half), random).flatMap((w, i) => [w, review[i]]);
    } else this.coverage = shuffle(requested, random);
    this.targetWords = [...this.current, ...this.previous];
  }

  /** Keep the shuffled order within each group. Spacing still wins in next(). */
  prioritizeMissed(answered: ReadonlySet<string>): void {
    this.coverage.sort((a, b) => Number(answered.has(a.id)) - Number(answered.has(b.id)));
  }

  /** Plan one finite error group before the first prompt. Only real answers
   * update progress. A miss never extends this group. */
  planErrors(): number {
    const { stats, recentAnswered } = this.progress;
    const pending = this.coverage.filter(w => !stats[w.id].reviewStreak).concat(this.coverage);
    const fillers = this.targetWords.filter(w => !this.coverage.includes(w));
    const recent = [...recentAnswered];
    const ready = (w: Word) => !recent.includes(w.id);
    this.coverage = [];
    while (pending.length) {
      const index = pending.findIndex(ready);
      // At least three distinct words are available. Each filler frees a
      // blocked target within two steps, even with only three known words.
      const word = index >= 0 ? pending.splice(index, 1)[0] : fillers.find(ready) ?? this.current.find(ready)!;
      this.coverage.push(word);
      recent.push(word.id);
      if (recent.length > 2) recent.shift();
    }
    return this.coverage.length;
  }

  private chooseCurrent(): Word | undefined {
    // Give errors a head start, but never let three difficult words crowd out the rest.
    const priority = (w: Word) => (this.lastAsked.get(w.id) ?? 0) - (this.progress.stats[w.id]?.needsReview ? 3 : 0);
    return shuffle(this.current.filter(w => !this.progress.recentAnswered.includes(w.id)), this.random)
      .sort((a, b) => priority(a) - priority(b))[0];
  }

  /** Campaign coverage is finite, even when the only missing word was just reviewed. */
  nextMissing(): Question {
    const next = this.coverage.findIndex(w => !this.progress.recentAnswered.includes(w.id));
    const [word] = this.coverage.splice(Math.max(0, next), 1);
    if (!word) throw new Error('本关的学习词已全部出题');
    return this.makeQuestion(word);
  }

  next(): Question {
    let word: Word | undefined;
    if (this.coverage.length) {
      const index = this.coverage.findIndex(w => !this.progress.recentAnswered.includes(w.id));
      if (index >= 0) word = this.coverage.splice(index, 1)[0];
    } else {
      this.afterCoverage++;
      if (this.afterCoverage % 4 === 0) {
        const index = this.previous.findIndex(w => !this.progress.recentAnswered.includes(w.id));
        if (index >= 0) {
          word = this.previous.splice(index, 1)[0];
          this.previous.push(word);
        }
      }
    }
    word ??= this.chooseCurrent();
    if (!word) throw new Error('没有满足间隔要求的学习词');
    return this.makeQuestion(word);
  }

  private makeQuestion(word: Word): Question {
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
