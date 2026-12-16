/** Finds places by what they do: a ranking by shared words, joined with ColGREP's by meaning. */
import { isTest, isWritten, type Source } from '../code/repository.js';
import type { Place } from '../place/run.js';
import type { Colgrep } from './colgrep.js';
import { KeywordIndex } from './keywords.js';
import { piecesOf, type Piece } from './pieces.js';

/** ColGREP's answer starts with places that have the name, so this asks for many more. */
const ASKED = 1_000;
/** How many lines of each place say what it is about. */
const LINES = 4;

export interface Similar {
  /** The best place of each file, the best file first, with the lines that tell most about it. */
  best: { piece: Piece; lines: number[] }[];
  /** How they were ranked. */
  how: string;
}

/** Keeps the ranking of words while the files stay the same, because counting them takes time. */
export class SimilarPlaces {
  private last?: { sources: readonly Source[]; pieces: Piece[]; words: KeywordIndex };

  constructor(private readonly colgrep: Colgrep) {}

  /**
   * @param named Tells whether a text has the name that is already known. Such places are left
   * out, and files without the name come first, because the others are found anyway.
   * @param holds Tells whether the filters of the question let a piece through.
   */
  async find(
    {
      place,
      repository,
      sources,
    }: { place: Place; repository: string; sources: readonly Source[] },
    question: string,
    {
      named,
      holds,
      most,
      signal,
    }: {
      named?: (text: string) => boolean;
      holds: (piece: Piece) => boolean;
      most: number;
      signal: AbortSignal;
    },
  ): Promise<Similar> {
    const { pieces, words } = this.read(sources);
    const asked = [place, repository, pieces, question, Math.min(pieces.length, ASKED)] as const;
    const byMeaning = await this.colgrep.similar(...asked, signal);
    const open = (piece: Piece) => holds(piece) && !named?.(piece.text);
    const ranked = alternate(
      'pieces' in byMeaning ? byMeaning.pieces.filter(open) : [],
      words.rank(question).filter(open),
    );
    const withName = new Set(
      named ? sources.filter(({ text }) => named(text)).map(({ file }) => file) : [],
    );
    const best = onePerFile(ranked);
    const news = best.filter(({ file }) => !withName.has(file));
    const all = [...news, ...best.filter(({ file }) => withName.has(file))];
    // > A test repeats the words of what it tests, and would stand before it.
    const late = ({ file }: Piece) => !named && !/\btests?\b/i.test(question) && isTest(file);
    const found = [...all.filter((each) => !late(each)), ...all.filter(late)].slice(0, most);
    return {
      best: found.map((piece) => ({ piece, lines: words.telling(piece, question, LINES) })),
      how:
        'pieces' in byMeaning
          ? `by meaning and by words${byMeaning.partly ? ', while the index still lacks the newest changes' : ''}`
          : `by words only, because ${byMeaning.problem}`,
    };
  }

  /** The places that share most words with a text, without any program. */
  byWords(sources: readonly Source[], text: string, most: number): Piece[] {
    return onePerFile(this.read(sources).words.rank(text)).slice(0, most);
  }

  private read(sources: readonly Source[]): { pieces: Piece[]; words: KeywordIndex } {
    const { last } = this;
    const unchanged =
      last?.sources.length === sources.length &&
      last.sources.every(
        ({ file, text }, at) => file === sources[at]!.file && text === sources[at]!.text,
      );
    if (last && unchanged) return last;
    const pieces = sources
      .filter(isWritten)
      .flatMap(({ file, text }) => piecesOf(file, text.split('\n')));
    this.last = { sources, pieces, words: new KeywordIndex(pieces) };
    return this.last;
  }
}

/** Takes from both lists in turn, so that neither ranking crowds out the other. */
function alternate<T>(first: readonly T[], second: readonly T[]): T[] {
  const turns = Math.max(first.length, second.length);
  const both = Array.from({ length: turns }, (_, at) => [first[at], second[at]]).flat();
  return [...new Set(both.filter((each): each is T => each !== undefined))];
}

function onePerFile(pieces: readonly Piece[]): Piece[] {
  const seen = new Set<string>();
  return pieces.filter(({ file }) => !seen.has(file) && seen.add(file));
}
