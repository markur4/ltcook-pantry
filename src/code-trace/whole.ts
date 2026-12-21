/**
 * Writes the answer to `code: "whole"`: the uncut code of the parts that an agent chose, and with
 * a question also a short list of the functions around them, from which it chooses the next ones.
 */
import type { Block } from '../code/code.js';
import { shareRoom, lengthOf, linesIn, numbered, spanOf } from '../code/outline.js';
import { plural } from '../tools/words.js';
import { isGenerated } from '../code/sources.js';
import { KeywordIndex } from '../code/keywords.js';
import { isDocument, type Piece } from '../code/pieces.js';
import type { Definition, Link, Places } from './places.js';
import { isTrial, type Ranked } from './similar.js';
import { patternOf } from './spelling.js';

/** How many names one call may choose. */
export const MOST_CHOSEN = 20;

/** How long the code of all parts may be together. */
const CODE = 30_000;
/** A longer part is shown in passages, because agents read the code of shorter ones whole. */
const HUGE = 16_000;
const PASSAGES = 7_000;
/** How long the list may be. Whoever asks for more parts than `FEW` has mostly chosen already. */
const LIST = { few: 4_500, many: 2_000 };
const FEW = 4;
/** So many declarations of one name are shown, and one more when functions only contain it. */
const PER_NAME = 2;
/** So many callers and calls are named below the code of each part. */
const LINKS = 6;
/** The passages of a long function have this many lines. */
const PASSAGE = 12;
/** So many lines at its start say what it takes. */
const HEAD = 8;
/** A shorter class stands for a field of it, because a field alone says little. */
const SMALL_CLASS = 60;
/** A method is not repeated when its class is shown and not longer than this. */
const SHOWN_CLASS = 120;
/** How many steps apart two parts may be, and for how many names this is looked up. */
const FARTHEST = 8;
const JOINED = 5;

interface Chosen {
  names: readonly string[];
  question?: string | undefined;
  /** How many callers and calls of each part, and functions around them, are named at most. */
  limit: number;
  /** Whether the filter of the question lets a file through. */
  inPaths: (file: string) => boolean;
}

interface Part extends Definition {
  /** The name that was asked for. */
  name: string;
  /** Whether the block declares the name, or only contains it. */
  declared: boolean;
}

interface NamedParts {
  name: string;
  parts: Part[];
  /** What has the name too, and is not shown. */
  more: Part[];
}

export function wholeText(chosen: Chosen, places: Places, ranked: Ranked): string {
  return new Whole(chosen, places, ranked).text();
}

class Whole {
  /** How well each piece fits the question and the names, by file. */
  private readonly fitting = new Map<string, { piece: Piece; score: number }[]>();
  private readonly links = new Map<string, { calls: Link[]; users: Link[] }>();
  private readonly words: string;

  constructor(
    private readonly chosen: Chosen,
    private readonly places: Places,
    { pieces, words }: Ranked,
  ) {
    this.words = [chosen.question ?? '', ...chosen.names].join(' ');
    for (const file of new Set(pieces.map((piece) => piece.file)))
      if (chosen.inPaths(file) && !isDocument(file) && places.code(file))
        this.fitting.set(file, []);
    for (const each of words.scored(this.words)) this.fitting.get(each.piece.file)?.push(each);
  }

  text(): string {
    const { names, question } = this.chosen;
    const found = names.map((name) => this.partsOf(name));
    const once = [
      ...new Map(found.flatMap((each) => each.parts).map((part) => [keyOf(part), part])).values(),
    ];
    const sizeOf = (part: Part) => lengthOf(this.codeLines(part));
    // > A method comes with its class, but not when the class itself does not fit.
    const tooLong = new Set<Part>();
    let parts = once;
    let sizes: number[] = [];
    let most: number[] = [];
    for (let before = -1; before < tooLong.size;) {
      before = tooLong.size;
      parts = once.filter(
        (part) => !once.some((outer) => !tooLong.has(outer) && isInside(part, outer)),
      );
      sizes = parts.map(sizeOf);
      most = shares(sizes);
      parts.forEach((part, at) => sizes[at]! > most[at]! && tooLong.add(part));
    }
    const whole = parts.filter((_, at) => sizes[at]! <= most[at]!);
    const cut = parts.length - whole.length;
    const code = parts.map((part, at) => {
      const own =
        sizes[at]! <= most[at]!
          ? [this.titleOf(part), ...this.codeLines(part)]
          : [this.passagesOf(part, most[at]!)];
      return [...own, ...this.linkLines(part)].join('\n');
    });
    const said =
      cut === 0
        ? 'All code above is whole, so no Read is needed for it.'
        : `${plural(cut, 'part')} above ${cut === 1 ? 'is' : 'are'} too long and shown in passages.${whole.length > 0 ? ' The others are whole.' : ''}`;
    return [
      ...code,
      ...found.flatMap((each) => this.notShown(each)),
      ...(question === undefined ? [] : [...this.joins(parts), ...this.around(parts, whole)]),
      ...(parts.length > 0 ? [said] : []),
      ...(question === undefined
        ? []
        : [
            'If you need more code, choose all names for it from the list, the callers and the calls, ' +
              `and give them in one call with the same question and code: "whole", up to ${MOST_CHOSEN} names.`,
          ]),
    ].join('\n\n');
  }

  // -- Which parts a name means

  private partsOf(name: string): NamedParts {
    const { places, chosen } = this;
    const all = places.find(name).definitions;
    const written = all.filter(({ file }) => !places.isTest(file));
    const usable = written.length > 0 ? written : all;
    const inPaths = usable.filter(({ file }) => chosen.inPaths(file));
    const declared = (inPaths.length > 0 ? inPaths : usable).map((each): Part => {
      return { ...this.classOfField(each), name, declared: true };
    });
    if (declared.length > 0)
      return { name, parts: declared.slice(0, PER_NAME), more: declared.slice(PER_NAME) };
    const file = places.fileNamed(name);
    if (file !== undefined && this.isRead(file))
      return {
        name,
        parts: [{ name, declared: true, file, block: this.wholeFile(file) }],
        more: [],
      };
    const holders = this.holdersOf(name);
    return { name, parts: holders.slice(0, PER_NAME + 1), more: holders.slice(PER_NAME + 1) };
  }

  /** Whether the code of a file is read. It is not for a file that a program made, or one that is too long. */
  private isRead(file: string): boolean {
    return (
      !isGenerated({ file, text: this.places.textOf(file) }) && this.places.code(file) !== undefined
    );
  }

  private wholeFile(file: string): Block {
    const end = linesIn(this.places.textOf(file));
    const path = '(the whole file)';
    return { name: file, path, kind: 'value', start: 1, end, signature: '', bases: [] };
  }

  private classOfField({ file, block }: Definition): Definition {
    if (block.kind !== 'field') return { file, block };
    const outer = this.places
      .code(file)
      ?.blocks.filter((each) => each.kind !== 'field' && contains(each, block))
      .at(-1);
    return { file, block: outer && outer.end - outer.start < SMALL_CLASS ? outer : block };
  }

  /** The functions that contain a name which nothing declares, such as a setting. */
  private holdersOf(name: string): Part[] {
    const pattern = patternOf(name);
    const has = (text: string) => text.includes(name) || text.search(pattern) >= 0;
    const holders = new Map<string, Part>();
    for (const file of this.fitting.keys()) {
      const text = this.places.textOf(file);
      if (!has(text)) continue;
      const blocks = this.places.code(file)!.blocks.filter(({ kind }) => kind !== 'field');
      text.split('\n').forEach((line, at) => {
        if (!has(line)) return;
        const block = blocks.filter(({ start, end }) => start <= at + 1 && end >= at + 1).at(-1);
        if (block) holders.set(keyOf({ file, block }), { name, declared: false, file, block });
      });
    }
    const trialsLast = ({ file }: Part) => Number(isTrial(file, this.places.textOf(file)));
    return [...holders.values()].sort(
      (a, b) => trialsLast(a) - trialsLast(b) || this.fitOf(b) - this.fitOf(a),
    );
  }

  /** What to ask for in place of a name that was not found, or that several places have. */
  private notShown({ name, parts, more }: NamedParts): string[] {
    if (more.length > 0) {
      const shown = more.slice(0, 5).map((each) => `${each.block.path} ${placeOf(each)}`);
      const rest = more.length > 5 ? `, and ${more.length - 5} more` : '';
      return [
        `${name} is in ${plural(more.length, 'other place')} too: ${shown.join(', ')}${rest}. Choose one with paths.`,
      ];
    }
    if (parts.length > 0) return [];
    const file = this.places.fileNamed(name);
    if (file !== undefined)
      return [
        `${name}: its text is not shown, because ${file} has no code that is read (no parser, too long, or made by a program). ` +
          'Read the file itself, or call code_trace with this name alone to see what imports it.',
      ];
    const dot = name.lastIndexOf('.');
    const [owner] = dot > 0 ? this.places.definitionsOf(name.slice(0, dot)) : [];
    if (owner) {
      const own = this.methodsOf(owner).map((each) => each.name);
      const has = own.length > 0 ? `It has ${own.join(', ')}.` : 'It has no functions.';
      return [`${name}: ${owner.block.path} ${placeOf(owner)} has no such part. ${has}`];
    }
    return [
      `${name}: nothing declares it, and no function contains it. Call code_trace with this name alone to search every file and spelling.`,
    ];
  }

  // -- Their code

  private titleOf({ file, block, name, declared }: Part): string {
    return `${file}:${spanOf(block)} ${block.path}${declared ? '' : `, which contains ${name}`}`;
  }

  private codeLines({ file, block }: Definition): string[] {
    return numbered(this.places.textOf(file), block.start, block.end);
  }

  /** The passages of a long part that fit the question best, and which lines are left out. */
  private passagesOf(part: Part, most: number): string {
    const { file, block } = part;
    const lines = this.codeLines(part);
    const title = `${this.titleOf(part)} (too long, so these are the passages that fit best)`;
    const kept = new Set<number>();
    let left = most - title.length;
    const keep = (from: number, to: number): boolean => {
      // > Only the lines of the range are looked at, because a long block has very many lines.
      const fresh: number[] = [];
      for (let at = Math.max(0, from); at <= Math.min(to, lines.length - 1); at++)
        if (!kept.has(at)) fresh.push(at);
      const length = lengthOf(fresh.map((at) => lines[at]!));
      if (length > left) return false;
      for (const at of fresh) kept.add(at);
      left -= length;
      return true;
    };
    const methods = block.kind === 'class' ? this.methodsOf(part) : [];
    let others: Block[] = [];
    if (methods.length > 0) {
      // > The names of the methods that are left out need some room too.
      left -= Math.min(left / 3, lengthOf(methods.map(({ name }) => `${name}:1000-1000, `)));
      keep(0, methods[0]!.start - block.start - 1);
      const fit = (method: Block) => this.fitOf({ file, block: method });
      const best = methods.toSorted((a, b) => fit(b) - fit(a));
      const range = ({ start, end }: Block) => [start - block.start, end - block.start] as const;
      const [first] = best;
      others = best.filter((each) => !keep(...range(each)));
      // > Another method in place of the one that fits best would mislead.
      if (others[0] === first) {
        others = best.slice(1);
        kept.clear();
        left = most - title.length - lengthOf(others.map(({ name }) => `${name}:1000-1000, `));
        keep(0, methods[0]!.start - block.start - 1);
        this.keepPassages(part, lines, range(first!), keep);
      }
    } else this.keepPassages(part, lines, [0, lines.length - 1], keep);
    const shown: string[] = [];
    for (let at = 0; at < lines.length; at++) {
      if (kept.has(at)) {
        shown.push(lines[at]!);
        continue;
      }
      const from = at;
      while (at + 1 < lines.length && !kept.has(at + 1)) at++;
      const gap = { start: block.start + from, end: block.start + at };
      shown.push(`  … ${spanOf(gap)} not shown`);
    }
    const named = others
      .toSorted((a, b) => a.start - b.start)
      .map(({ name, start, end }) => `${name}:${start}-${end}`);
    const list = named.length > 0 ? [`  Its other methods: ${named.join(', ')}`] : [];
    return [title, ...shown, ...list].join('\n');
  }

  /** The outermost functions of a class. */
  private methodsOf({ file, block }: Definition): Block[] {
    const inside = (this.places.code(file)?.blocks ?? []).filter(
      (each) => each !== block && each.kind !== 'field' && contains(block, each),
    );
    return inside.filter(
      (each) => !inside.some((outer) => outer !== each && contains(outer, each)),
    );
  }

  /**
   * Keeps the first lines of a range, and then its passages until the room is full: those first
   * that have the name, and then those that fit best.
   */
  private keepPassages(
    { name, declared }: Part,
    lines: readonly string[],
    [first, last]: readonly [first: number, last: number],
    keep: (from: number, to: number) => boolean,
  ): void {
    keep(first, Math.min(first + HEAD - 1, last));
    const all: Piece[] = [];
    for (let line = first; line <= last; line += PASSAGE) {
      const end = Math.min(line + PASSAGE - 1, last);
      all.push({ file: '', line, end, name: '', text: lines.slice(line, end + 1).join('\n') });
    }
    const asked = declared ? [] : all.filter(({ text }) => text.includes(name));
    for (const { line, end } of [...asked, ...new KeywordIndex(all).rank(this.words)])
      if (!keep(line, end)) break;
  }

  // -- What is around them

  private linksOf(each: Definition): { calls: Link[]; users: Link[] } {
    const key = keyOf(each);
    const known = this.links.get(key);
    if (known) return known;
    const links =
      each.block.kind === 'test' || isFile(each)
        ? { calls: [], users: [] }
        : {
            calls: this.places.callsOf(each),
            // > Callers outside of the paths of the question are left out, as `callers` leaves them out.
            users: this.places.usersOf(each).filter(({ file }) => this.chosen.inPaths(file)),
          };
    this.links.set(key, links);
    return links;
  }

  private linkLines(part: Part): string[] {
    const { calls, users } = this.linksOf(part);
    const most = Math.min(LINKS, this.chosen.limit);
    const named = (all: readonly Link[]) => {
      const shown = all
        .toSorted((a, b) => Number(b.sure) - Number(a.sure) || this.fitOf(b) - this.fitOf(a))
        .slice(0, most);
      const rest = all.length > shown.length ? `, and ${all.length - shown.length} more` : '';
      // > A link that the code does not confirm carries a `?`, as in the other answers.
      const names = shown.map(({ file, block, sure }) =>
        block
          ? `${block.path}${sure ? '' : '?'} ${placeOf({ file, block })}`
          : `the top level${sure ? '' : '?'} of ${file}`,
      );
      return names.join(', ') + rest;
    };
    return [
      ...(users.length > 0 ? [`  called or used by ${named(users)}`] : []),
      ...(calls.length > 0 ? [`  calls ${named(calls)}`] : []),
    ];
  }

  /** The calls that lead from one part to another. */
  private joins(parts: readonly Part[]): string[] {
    const groups = new Map<string, Part[]>();
    // > A text joins through the functions that contain it, as a name does through its declaration.
    for (const part of parts)
      if (!isFile(part)) groups.set(part.name, [...(groups.get(part.name) ?? []), part]);
    if (groups.size > JOINED) return [];
    const all = [...groups.values()];
    const ways = all.flatMap((from, at) =>
      all.slice(at + 1).flatMap((to) => {
        const forth = this.places.way(from, to, FARTHEST);
        const way = Array.isArray(forth) ? forth : this.places.way(to, from, FARTHEST);
        // > A direct call is in the code already.
        return Array.isArray(way) && way.length > 2
          ? [`  ${way.map(({ block }) => block?.path).join(' > ')}`]
          : [];
      }),
    );
    return ways.length > 0 ? [['Calls that join them:', ...new Set(ways)].join('\n')] : [];
  }

  /** The functions that fit the question, above all those that the parts call or that call them. */
  private around(parts: readonly Part[], whole: readonly Part[]): string[] {
    const ranked = this.rankedAround(parts, whole);
    const files = new Map<string, Map<string, Block>>();
    let left = parts.length > FEW ? LIST.many : LIST.few;
    let listed = 0;
    let rest = 0;
    for (const { file, name, line, end } of ranked) {
      const own = files.get(file);
      if (own?.has(name)) continue;
      const block = this.places
        .code(file)
        ?.blocks.find((each) => each.path === name && each.start <= end && each.end >= line);
      // > Constants and types would crowd out the functions that use them.
      if (!block || !['function', 'class', 'test'].includes(block.kind)) continue;
      const length = name.length + 16 + (own ? 0 : file.length + 2);
      if (length > left || listed >= this.chosen.limit) {
        rest++;
        continue;
      }
      listed++;
      left -= length;
      files.set(file, (own ?? new Map<string, Block>()).set(name, block));
    }
    if (files.size === 0) return [];
    const less = rest > 0 ? `, without ${rest} that fit less` : '';
    const lines = [...files].flatMap(([file, own]) => [
      file,
      ...[...own]
        .sort(([, a], [, b]) => a.start - b.start)
        .map(([name, block]) => `  ${spanOf(block)} ${name}`),
    ]);
    return [
      [`Functions around them that fit the question, the best file first${less}:`, ...lines].join(
        '\n',
      ),
    ];
  }

  private rankedAround(parts: readonly Part[], whole: readonly Part[]): Piece[] {
    const near = (each: Definition): Definition[] => {
      const { calls, users } = this.linksOf(each);
      return [...calls, ...users].flatMap(({ file, block }) => (block ? [{ file, block }] : []));
    };
    const first = [...new Map(parts.flatMap(near).map((each) => [keyOf(each), each])).values()];
    // > One step further from all of them would take long, and add little that fits.
    const best = first.toSorted((a, b) => this.fitOf(b) - this.fitOf(a)).slice(0, 25);
    const named = (all: readonly Definition[]) =>
      new Set(all.map(({ file, block }) => `${file}\0${block.path}`));
    const [oneStep, twoSteps] = [named(first), named(best.flatMap(near))];
    const ownFiles = new Set(parts.map(({ file }) => file));
    const nearFiles = new Set(first.map(({ file }) => file));
    const isAboutTrials = /\b(?:tests?|fixtures?|evals?|benchmarks?)\b/i.test(this.words);
    const closeness = ({ file, name }: Piece) => {
      const key = `${file}\0${name}`;
      if (ownFiles.has(file) || oneStep.has(key)) return 3;
      return nearFiles.has(file) ? 2 : twoSteps.has(key) ? 1.5 : 1;
    };
    const isShown = ({ file, line, end }: Piece) =>
      whole.some((part) => part.file === file && part.block.start <= line && part.block.end >= end);
    return [...this.fitting.values()]
      .flat()
      .filter(({ piece }) => piece.name && !isShown(piece))
      .map(({ piece, score }) => {
        const { file } = piece;
        const less = isTrial(file, this.places.textOf(file)) && !isAboutTrials ? 0.2 : 1;
        return { piece, value: score * closeness(piece) * less };
      })
      .sort((a, b) => b.value - a.value)
      .map(({ piece }) => piece);
  }

  /** How well a function fits the question, with what it declares inside. */
  private fitOf({ file, block }: { file: string; block?: Block | undefined }): number {
    if (!block) return 0;
    const own = (this.fitting.get(file) ?? []).filter(
      ({ piece: { name } }) => name === block.path || name.startsWith(`${block.path}.`),
    );
    return Math.max(0, ...own.map(({ score }) => score));
  }
}

const keyOf = ({ file, block }: Definition) => `${file}:${block.start}-${block.end}`;
const placeOf = ({ file, block }: Definition) => `${file}:${block.start}`;
const isFile = ({ file, block }: Definition) => block.name === file;
const contains = (outer: Block, inner: Block) =>
  outer.start <= inner.start && outer.end >= inner.end;

/** Whether a part is shown with another one, such as a method with its class. */
const isInside = ({ file, block }: Part, outer: Part) =>
  outer.file === file &&
  outer.block !== block &&
  contains(outer.block, block) &&
  outer.block.end - outer.block.start < SHOWN_CLASS;

/** Short code stays whole, and only long code gives way. */
function shares(sizes: readonly number[]): number[] {
  const given = sizes.map((size) => (size > HUGE ? PASSAGES : size));
  for (const share of shareRoom(given, CODE))
    given[share.at] = share.used = Math.min(share.used, share.room);
  return given;
}
