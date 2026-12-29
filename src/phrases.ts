import type { Word } from './content.ts';
import { shuffle } from './questions.ts';
import type { Question } from './questions.ts';

// Six independent prompts, in atlas order. Never mix these IDs into the word deck.
export const PHRASES: Word[] = [
  ['eat an apple', '吃一个苹果'], ['eat a banana', '吃一根香蕉'], ['eat cake', '吃蛋糕'],
  ['drink milk', '喝牛奶'], ['drink water', '喝水'], ['drink juice', '喝果汁'],
].map(([english, chinese]) => {
  const noun = english.split(' ').at(-1)!;
  return {
    id: 'phrase-' + noun, english, chinese, theme: 'actions', ipa: '',
    image: 'resources/phrases/scenes.webp', audio: 'resources/phrases/' + noun + '.mp3',
  };
});

export class PhraseDeck {
  private queue = shuffle(PHRASES);

  next(): Question {
    const word = this.queue.pop()!;
    // Matching the verb alone cannot identify the correct picture.
    const options = shuffle(PHRASES.filter(w => w.english.split(' ')[0] === word.english.split(' ')[0]));
    return { id: word.id, word, options, answered: false, correct: null, selectedId: null };
  }
}
