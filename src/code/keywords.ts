/** Ranks pieces by the words they share with a question. It needs no model and no index on disk. */
import type { Piece } from './pieces.js';

/** Words that say nothing about the subject of a question. */
const stop = new Set(
  (
    'a an and are as at be by can do does for from has have how if in into is it its not of on or ' +
    'our that the their then there they this to was we what when where which who why will with you your'
  ).split(' '),
);

/** Splits names as well as prose: `resultState`, `RESULT_STATE` and "result state" are the same two words. */
export function wordsIn(text: string): string[] {
  return (
    text
      .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** The words that count for ranking, with their endings cut so that `indexing` meets `indexes`. */
export function terms(text: string): string[] {
  return wordsIn(text).flatMap((word) => {
    if (word.length < 2 || stop.has(word)) return [];
    return [word.length > 5 ? word.replace(/(?:ing|ed|es|s)$/, '') : word];
  });
}

/** Ranks pieces for a question by the words they share, the rare ones first (Okapi BM25). */
export class KeywordIndex {
  private readonly counted: { piece: Piece; length: number; times: Map<string, number> }[];
  /** How many pieces have each word. */
  private readonly having = new Map<string, number>();
  private readonly average: number;

  constructor(pieces: readonly Piece[]) {
    this.counted = pieces.map((piece) => {
      // > What a piece is called says more about it than a word somewhere inside.
      const words = terms(`${piece.text}\n${piece.file}\n${`${piece.name} `.repeat(3)}`);
      const times = new Map<string, number>();
      for (const word of words) times.set(word, (times.get(word) ?? 0) + 1);
      for (const word of times.keys()) this.having.set(word, (this.having.get(word) ?? 0) + 1);
      return { piece, length: words.length, times };
    });
    const total = this.counted.reduce((sum, { length }) => sum + length, 0);
    this.average = total / (this.counted.length || 1);
  }

  /** The pieces that share words with the question, the best first. */
  rank(question: string): Piece[] {
    return this.scored(question).map(({ piece }) => piece);
  }

  /** The same, without the pieces that share only everyday words with the text. */
  alike(text: string): Piece[] {
    const most = Math.max(3, this.counted.length / 50);
    const isRare = (word: string) => (this.having.get(word) ?? 0) <= most;
    // > `rank` cuts the endings itself. Cut twice, `settings` would become `sett`.
    const rare = wordsIn(text).filter((word) => terms(word).some(isRare));
    return rare.length === 0 ? [] : this.rank(rare.join(' '));
  }

  /** The same, with how well each of them fits. */
  scored(question: string): { piece: Piece; score: number }[] {
    const wanted = [...new Set(terms(question))].map((word) => [word, this.rarity(word)] as const);
    return this.counted
      .map(({ piece, length, times }) => {
        const damping = 1.2 * (0.25 + (0.75 * length) / this.average);
        const score = wanted.reduce((sum, [word, rarity]) => {
          const count = times.get(word) ?? 0;
          return sum + (rarity * count * 2.2) / (count + damping);
        }, 0);
        return { piece, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * The lines that tell most about a piece, by their position in it: the first that says
   * something, those that share words with the question, and then those with the rarest words.
   */
  telling(piece: Piece, question: string, most: number): number[] {
    const wanted = new Set(terms(question));
    const lines = piece.text
      .split('\n')
      .map((text) => ({ text, words: [...new Set(terms(text))] }));
    // > A frame such as `/**` or `// =====` says nothing.
    const first = Math.max(
      0,
      lines.findIndex(({ text }) => /\p{L}{2}/u.test(text)),
    );
    const scored = lines.map(({ words }, at) => ({
      at,
      shared: words.filter((word) => wanted.has(word)).length,
      rarity: words.reduce((sum, word) => sum + this.rarity(word), 0),
    }));
    const best = scored
      .filter(({ at, rarity }) => at > first && rarity > 0)
      .sort((a, b) => b.shared - a.shared || b.rarity - a.rarity);
    return [first, ...best.slice(0, most - 1).map(({ at }) => at)].sort((a, b) => a - b);
  }

  private rarity(word: string): number {
    const having = this.having.get(word) ?? 0;
    return Math.log(1 + (this.counted.length - having + 0.5) / (having + 0.5));
  }
}
