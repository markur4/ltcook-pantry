/** Finds places by what they do: a ranking by shared words, joined with ColGREP's by meaning. */
import type { Code } from '../code/code.js';
import { isExample, isTest, isWritten, type Source } from '../code/repository.js';
import type { Place } from '../place/run.js';
import type { Colgrep, Similar as ByMeaning } from './colgrep.js';
import { KeywordIndex } from './keywords.js';
import { isDocument, piecesOf, piecesOfCode, type Piece } from './pieces.js';

/** ColGREP's answer starts with places that have the name, so this asks for many more. */
const ASKED = 1_000;
/** How many lines of each place say what it is about. */
const LINES = 4;
/** How far down a ranking a place still counts when both are joined (reciprocal rank fusion). */
const DAMPING = 30;
/** How much the ranking by meaning counts, against 1 for the one by words. */
const MEANING = 0.5;

/** The places that fit a question without a name, the best first in each list. */
export interface Fitting {
  code: Piece[];
  documents: Piece[];
  /** Also examples, evals and benchmarks. Like tests, they repeat the words of the code. */
  tests: Piece[];
  /** How they were ranked. */
  how: string;
}

export interface Similar {
  /** The best place of each file, the best file first, with the lines that tell most about it. */
  best: { piece: Piece; lines: number[] }[];
  /** How they were ranked. */
  how: string;
}

/** Tests, examples, evals and benchmarks. */
export const isTrial = (file: string, text?: string) => isTest(file, text) || isExample(file, text);

interface Where {
  place: Place;
  repository: string;
  sources: readonly Source[];
}

/** The pieces of all files, and the index that ranks them by words. */
export interface Ranked {
  pieces: Piece[];
  words: KeywordIndex;
}

/** Keeps the ranking of words while the files stay the same, because counting them takes time. */
export class SimilarPlaces {
  /** `blocks` are cut by the lines of a file alone, and `functions` by what it declares. */
  private last?: { sources: readonly Source[]; blocks?: Ranked; functions?: Ranked };

  constructor(private readonly colgrep: Colgrep) {}

  /**
   * Finds what a question without a name is about.
   * @param holds Tells whether the filters of the question let a piece through.
   * @param codeOf The structure of a file, so that each function is ranked on its own.
   */
  async fitting(
    { place, repository, sources }: Where,
    question: string,
    {
      holds,
      codeOf,
      signal,
    }: {
      holds: (piece: Piece) => boolean;
      codeOf: (file: string) => Code | undefined;
      signal: AbortSignal;
    },
  ): Promise<Fitting> {
    const { pieces, words } = this.read(sources, 'functions', codeOf);
    const asked = [place, repository, pieces, question, Math.min(pieces.length, ASKED)] as const;
    const byMeaning = await this.colgrep.similar(...asked, signal);
    const all = joined([
      { pieces: words.rank(question).filter(holds), weight: 1 },
      { pieces: 'pieces' in byMeaning ? byMeaning.pieces.filter(holds) : [], weight: MEANING },
    ]);
    const texts = new Map(sources.map(({ file, text }) => [file, text]));
    const isAside = ({ file }: Piece) => isTrial(file, texts.get(file));
    const written = all.filter(({ file }) => !isDocument(file));
    return {
      code: written.filter((piece) => !isAside(piece)),
      documents: all.filter(({ file }) => isDocument(file)),
      tests: written.filter(isAside),
      how: howFound(byMeaning),
    };
  }

  /**
   * Finds what belongs to a name that is known. It ranks blocks that are cut by their lines, because
   * a ranking of functions found fewer of the files that past renames had changed.
   * @param named Tells whether a text has the name. Such places are left out, and files without
   * the name come first, because the others are found anyway.
   * @param holds Tells whether the filters of the question let a piece through.
   */
  async find(
    { place, repository, sources }: Where,
    question: string,
    {
      named,
      holds,
      most,
      signal,
    }: {
      named: (text: string) => boolean;
      holds: (piece: Piece) => boolean;
      most: number;
      signal: AbortSignal;
    },
  ): Promise<Similar> {
    const { pieces, words } = this.read(sources, 'blocks');
    const asked = [place, repository, pieces, question, Math.min(pieces.length, ASKED)] as const;
    const byMeaning = await this.colgrep.similar(...asked, signal);
    const open = (piece: Piece) => holds(piece) && !named(piece.text);
    const ranked = alternate(
      'pieces' in byMeaning ? byMeaning.pieces.filter(open) : [],
      words.rank(question).filter(open),
    );
    const withName = new Set(sources.filter(({ text }) => named(text)).map(({ file }) => file));
    const best = onePerFile(ranked);
    const news = best.filter(({ file }) => !withName.has(file));
    const found = [...news, ...best.filter(({ file }) => withName.has(file))].slice(0, most);
    return {
      best: found.map((piece) => ({ piece, lines: words.telling(piece, question, LINES) })),
      how: howFound(byMeaning),
    };
  }

  /** The places that share most words with a text, without any program. */
  byWords(sources: readonly Source[], text: string, most: number): Piece[] {
    return onePerFile(this.read(sources, 'blocks').words.rank(text)).slice(0, most);
  }

  /** Every function and section, to be ranked by words alone. */
  functions(sources: readonly Source[], codeOf: (file: string) => Code | undefined): Ranked {
    return this.read(sources, 'functions', codeOf);
  }

  private read(
    sources: readonly Source[],
    by: 'blocks' | 'functions',
    codeOf: (file: string) => Code | undefined = () => undefined,
  ): Ranked {
    const { last } = this;
    const unchanged =
      last?.sources.length === sources.length &&
      last.sources.every(
        ({ file, text }, at) => file === sources[at]!.file && text === sources[at]!.text,
      );
    const kept = last && unchanged ? last : (this.last = { sources });
    if (kept[by]) return kept[by];
    const pieces = sources.filter(isWritten).flatMap(({ file, text }) => {
      const lines = text.split('\n');
      if (by === 'blocks') return piecesOf(file, lines);
      const code = codeOf(file);
      return code?.read === 'parsed'
        ? piecesOfCode(file, lines, code)
        : piecesOf(file, lines, isDocument(file));
    });
    return (kept[by] = { pieces, words: new KeywordIndex(pieces) });
  }
}

const howFound = (byMeaning: ByMeaning) =>
  'pieces' in byMeaning
    ? `by meaning and by words${byMeaning.partly ? ', while the index still lacks the newest changes' : ''}`
    : `by words only, because ${byMeaning.problem}`;

/** Joins rankings, the best first. A function that was split counts once, with its best piece. */
function joined(rankings: readonly { pieces: readonly Piece[]; weight: number }[]): Piece[] {
  const all = new Map<string, { piece: Piece; score: number; most: number }>();
  for (const { pieces, weight } of rankings) {
    const places = new Map<string, Piece>();
    for (const piece of pieces) {
      // > Sections of one document often share a heading, such as `Fixed`.
      const key = `${piece.file}\0${isDocument(piece.file) ? piece.line : piece.name || piece.line}`;
      if (!places.has(key)) places.set(key, piece);
    }
    [...places].forEach(([key, piece], at) => {
      const part = weight / (DAMPING + at);
      const { score, most, piece: own } = all.get(key) ?? { score: 0, most: 0, piece };
      const better = part > most;
      all.set(key, {
        piece: better ? piece : own,
        score: score + part,
        most: better ? part : most,
      });
    });
  }
  return [...all.values()].sort((a, b) => b.score - a.score).map(({ piece }) => piece);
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
