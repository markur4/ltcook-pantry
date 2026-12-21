/** Searches files for a pattern or a question, and shows whole functions and sections in place of lines. */
import { RE2JS, RE2JSSyntaxException } from 're2js';
import { KeywordIndex } from '../code/keywords.js';
import { isDocument, piecesOf, piecesOfCode, type Piece } from '../code/pieces.js';
import { blockAt, type Code } from '../code/code.js';
import { lengthOf, linesIn, numbered, spanOf } from '../code/outline.js';
import { plural } from '../tools/words.js';

export interface Searched {
  file: string;
  text: string;
  code?: Code | undefined;
  /** For a document whose name does not tell. */
  isDocument?: boolean;
  /** Each line is complete, so a match needs no lines around it. */
  isRows?: boolean;
}

/** A longer function or section is shown only near the lines that match. */
const LONGEST = 60;
/** So many lines around a match then come with it. */
const NEAR = 4;
/** A longer line is cut around its match. */
const WIDEST = 240;

const isProse = (source: Omit<Searched, 'text'>) => source.isDocument || isDocument(source.file);

/** What stands together: a function, a section of a document, or lines of one indentation. */
export interface Region {
  start: number;
  end: number;
  title: string;
}

/** A file with the lines that match, counted from 1. */
interface Found {
  source: Searched;
  lines: readonly string[];
  hits: readonly number[];
}

interface Group extends Region {
  from: Found;
  hits: number[];
  /** The different texts that matched. A part with more of them fits a search for several words better. */
  found: Set<string>;
}

/** The lines of a text. One that Windows wrote has its `\r` left out, so that `end$` finds its lines. */
function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (text.endsWith('\n')) lines.pop(); // < Nothing stands after the last line.
  return lines;
}

/**
 * `\|` is how `grep` writes `|`. Two of them in a row look for the operator `||`, because an empty
 * alternative would match every line.
 */
export const withAlternatives = (text: string) =>
  text.replace(/(?:\\\|){2,}|\\[^]/g, (each) => (each === '\\|' ? '|' : each));

/**
 * The expression that an agent means, without regard to case. One capital letter in `TTL|expire` would
 * otherwise hide `ttl`, and the answer could not say so. A text that is no expression, such as `save(`,
 * is searched as it stands.
 */
function searchPattern(text: string): { pattern: RE2JS; isPlain: boolean } {
  const flags = RE2JS.CASE_INSENSITIVE;
  try {
    return { pattern: RE2JS.compile(withAlternatives(text), flags), isPlain: false };
  } catch (error) {
    if (!(error instanceof RE2JSSyntaxException)) throw error;
    return { pattern: RE2JS.compile(RE2JS.quote(text), flags), isPlain: true };
  }
}

/** The shortest line of an answer, such as `7 > `, with its end. */
const SHORTEST_HIT = 5;

/**
 * Every line that matches. While there is room, the function or section around it comes whole, those
 * with the most different matches first. So the answer has at least what `grep -n` would give.
 */
export function matchesIn(
  sources: readonly Searched[],
  match: string,
  most: number,
  /** So many lines that match, the first ones. */
  limit = Infinity,
): string {
  const { pattern, isPlain } = searchPattern(match);
  const all = sources.flatMap((source): Found[] => {
    const lines = splitLines(source.text);
    const hits = lines.flatMap((line, at) => (pattern.test(line) ? [at + 1] : []));
    return hits.length > 0 ? [{ source, lines, hits }] : [];
  });
  const total = all.reduce((sum, file) => sum + file.hits.length, 0);
  const hits = Math.min(total, limit);
  const files = firstHits(all, hits);
  const only = sources.length === 1 ? sources[0] : undefined;
  const size = only
    ? `${only.file}: ${plural(linesIn(only.text), 'line')}`
    : plural(sources.length, 'file');
  const note = isPlain ? ' It is no RE2 expression, so it was searched as plain text.' : '';
  if (total === 0) return `${size}. No line matches "${match}".${note}`;
  const where = only ? '' : ` in ${plural(all.length, 'file')}`;
  const verb = total === 1 ? 'matches' : 'match';
  const some = hits < total ? `, and \`limit\` keeps the first ${hits}` : '';
  const title = `${size}. ${plural(total, 'line')}${where} ${verb}${some}`;
  const numbers = () => numbersOnly(`${title}.${note}`, files, only !== undefined, most);
  // > Looking for the function around each of a million matches would take minutes.
  if (hits * SHORTEST_HIT > most) return numbers();
  const groups = files.flatMap((file) => groupsOf(file, pattern));
  const short = new Map(groups.map((group) => [group, shortText(group, pattern)]));
  const textOf = (shown: ReadonlyMap<Group, string>) =>
    [
      `${title}, marked with >.${note}`,
      ...groups.map((group) => headOf(group, only !== undefined) + shown.get(group)!),
    ].join('\n');
  let length = textOf(short).length;
  if (length > most) return numbers();
  const best = [...groups].sort(
    (a, b) => b.found.size - a.found.size || b.hits.length - a.hits.length,
  );
  const shown = new Map(short);
  // > In a search for several words, a part with only one of them is mostly beside the point.
  const enough = new Map<Found, number>();
  for (const { from, found } of groups)
    enough.set(from, Math.max(enough.get(from) ?? 0, found.size / 2));
  for (const group of best) {
    if (group.found.size < enough.get(group.from)!) continue;
    const whole = longText(group);
    const more = whole.length - short.get(group)!.length;
    if (length + more > most) continue;
    shown.set(group, whole);
    length += more;
  }
  return textOf(shown);
}

/** The first lines that match, in the order of the files. */
function firstHits(files: readonly Found[], most: number): Found[] {
  let left = most;
  return files.flatMap((file) => {
    const hits = file.hits.slice(0, left);
    left -= hits.length;
    return hits.length > 0 ? [{ ...file, hits }] : [];
  });
}

/** So many matches of one line are enough to rank it. A minified line can hold a million. */
const MOST_IN_LINE = 100;

function groupsOf(from: Found, pattern: RE2JS): Group[] {
  const regionOf = regionsOf(from.source, from.lines);
  const groups: Group[] = [];
  for (const number of from.hits) {
    const region = regionOf(number);
    // > A function inside of one that is shown whole anyway needs no part of its own. The matches come
    // > in order, so only the last groups can hold this one.
    const own =
      groups.slice(-20).find(({ start, end }) => start === region.start && end === region.end) ??
      groups
        .slice(-5)
        .find(({ start, end }) => start <= number && end >= number && end - start < LONGEST);
    const group = own ?? { ...region, from, hits: [], found: new Set<string>() };
    if (!own) groups.push(group);
    group.hits.push(number);
    const matcher = pattern.matcher(from.lines[number - 1]!);
    for (let count = 0; count < MOST_IN_LINE && matcher.find(); count++)
      group.found.add((matcher.group() ?? '').toLowerCase());
  }
  return groups;
}

/** In one file, a paragraph without a name needs no head, because each line has its number. */
const headOf = ({ from, title, ...span }: Group, isOnly: boolean) => {
  if (isOnly && !title) return '';
  return `${isOnly ? '' : `${from.source.file}:`}${spanOf(span)}${title && ` ${title}`}\n`;
};

/** Only the lines that match, as `grep -n` shows them. */
function shortText({ from, hits }: Group, pattern: RE2JS): string {
  const near = (line: string) => {
    if (line.length <= WIDEST) return line;
    const matcher = pattern.matcher(line);
    const start = matcher.find() ? Math.max(0, matcher.start() - WIDEST / 2) : 0;
    const end = start + WIDEST;
    return `${start > 0 ? '[cut] ' : ''}${line.slice(start, end)}${end < line.length ? ' [cut]' : ''}`;
  };
  return hits.map((line) => `${line} > ${near(from.lines[line - 1]!)}`).join('\n');
}

/** The whole function or section. Of a long one its first line, and what is near the matches. */
function longText({ from, start, end, hits }: Group): string {
  const wanted = new Set([start]);
  if (end - start < LONGEST) for (let line = start; line <= end; line++) wanted.add(line);
  else
    for (const hit of hits)
      for (let line = Math.max(start, hit - NEAR); line <= Math.min(end, hit + NEAR); line++)
        wanted.add(line);
  const marked = new Set(hits);
  const lines: string[] = [];
  let last = start - 1;
  for (const line of wanted) {
    if (line > last + 1) lines.push('...');
    lines.push(`${line} ${marked.has(line) ? '>' : '|'} ${from.lines[line - 1]!}`);
    last = line;
  }
  if (last < end) lines.push('...');
  return lines.join('\n');
}

/** So many line numbers of each of several files. */
const MOST_NUMBERS = 20;
/** Kept free for the line that says how many files are left out. */
const MORE_FILES = 80;

/** Too many matches for their text: the numbers of their lines for each file. */
function numbersOnly(
  title: string,
  files: readonly Found[],
  isOnly: boolean,
  most: number,
): string {
  const hint = 'Too many to show their text. Search for something rarer, or in fewer files.';
  const room = most - title.length - hint.length - MORE_FILES;
  const rowOf = ({ source, hits }: Found) => {
    let row = `${source.file}: ${hits[0]}`;
    let at = 1;
    for (; at < hits.length && (isOnly ? row.length < room - 30 : at < MOST_NUMBERS); at++)
      row += `, ${hits[at]}`;
    return at < hits.length ? `${row} and ${hits.length - at} more` : row;
  };
  const kept: string[] = [];
  let length = 0;
  for (const file of files) {
    const row = rowOf(file);
    if ((length += row.length + 1) > room && kept.length > 0) break;
    kept.push(row);
  }
  const left = files.length - kept.length;
  return [
    title,
    hint,
    ...kept,
    ...(left > 0 ? [`${plural(left, 'more file')} not shown.`] : []),
  ].join('\n');
}

/** Finds what stands around a line. */
export function regionsOf(
  source: Omit<Searched, 'text'>,
  lines: readonly string[],
): (line: number) => Region {
  const { code } = source;
  if (source.isRows) return (line) => ({ start: line, end: line, title: '' });
  if (code) {
    const around = byIndent(lines);
    return (line) => {
      const block = blockAt(
        code,
        line,
        ({ kind, start, end }) => kind !== 'field' && (kind !== 'value' || end > start),
      );
      if (!block) return around(line);
      const { start, end, path } = block;
      return { start, end: Math.min(end, lines.length), title: path };
    };
  }
  if (!isProse(source)) return byIndent(lines);
  const regionOf = bySection(lines);
  if (!source.isDocument) return regionOf;
  const withPage = pagesIn(lines);
  return (line) => {
    const region = regionOf(line);
    return { ...region, title: withPage(region.start, region.title) };
  };
}

/** A PDF file or a presentation is named by its pages, so `Page 5` comes before a smaller heading. */
function pagesIn(lines: readonly string[]): (line: number, title: string) => string {
  const pages = lines.flatMap((text, at) =>
    text.startsWith('# ') ? [{ line: at + 1, title: text.slice(2) }] : [],
  );
  return (line, title) => {
    const page = pages.findLast((each) => each.line <= line)?.title;
    if (!page || page === title) return title;
    return title ? `${page} > ${title}` : page;
  };
}

/** The section of a document around a line, and in a long one its paragraph. */
function bySection(lines: readonly string[]): (line: number) => Region {
  const starts: { line: number; title: string }[] = [{ line: 1, title: '' }];
  let fence: string | undefined;
  lines.forEach((line, at) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && fence && mark.startsWith(fence)) fence = undefined;
    const title = fence ? undefined : /^#{1,6}\s+(.*)/.exec(line)?.[1]?.trim();
    if (title) starts.push({ line: at + 1, title });
  });
  return (line) => {
    const at = starts.findLastIndex((start) => start.line <= line);
    const { line: start, title } = starts[at]!;
    let end = (starts[at + 1]?.line ?? lines.length + 1) - 1;
    while (end > start && !lines[end - 1]?.trim()) end--;
    if (line > end) return { start: line, end: line, title }; // < An empty line at the end.
    if (end - start < LONGEST) return { start, end, title };
    const paragraph = between(lines, line, (text) => !text.trim());
    return { ...paragraph, title };
  };
}

/** A recipe, a rule or a key with all that is indented below it, or else a paragraph. */
function byIndent(lines: readonly string[]): (line: number) => Region {
  const isInside = (text: string | undefined) =>
    text !== undefined && (!text.trim() || /^\s/.test(text));
  // > No walk goes beyond `LONGEST`, because a longer block is shown only near the line anyway.
  return (line) => {
    let start = line;
    while (start > 1 && line - start < LONGEST && isInside(lines[start - 1])) start--;
    let end = line;
    while (end < lines.length && end - line < LONGEST && isInside(lines[end])) end++;
    while (end > start && !lines[end - 1]!.trim()) end--;
    if (end < line) end = line;
    const isBlock = end > start;
    if (!isBlock) return { ...between(lines, line, (text) => !text.trim()), title: '' };
    if (end - start < LONGEST) return { start, end, title: '' };
    return { start: Math.max(start, line - NEAR), end: Math.min(end, line + NEAR), title: '' };
  };
}

/** The lines around one, up to those that end it. */
function between(
  lines: readonly string[],
  line: number,
  ends: (text: string) => boolean,
): { start: number; end: number } {
  let start = line;
  let end = line;
  while (start > 1 && !ends(lines[start - 2]!) && line - start < LONGEST / 4) start--;
  while (end < lines.length && !ends(lines[end]!) && end - line < LONGEST / 4) end++;
  return { start, end };
}

/** So many parts at most answer a question with their text, and so many more are named. */
const MOST_PARTS = 8;
const MOST_NAMED = 12;
/** Kept free for the words around the names. */
const AROUND_NAMES = 100;
/** A part that fits much worse than the best one is only named. */
const WORST = 0.5;
/** So many lines of one part. */
const MOST_LINES = 80;

function withPages({ isDocument }: Searched, lines: readonly string[], pieces: Piece[]): Piece[] {
  if (!isDocument) return pieces;
  const withPage = pagesIn(lines);
  return pieces.map((piece) => ({ ...piece, name: withPage(piece.line, piece.name ?? '') }));
}

/** The functions and sections that share the most words with a question. */
export function partsFor(sources: readonly Searched[], question: string, most: number): string {
  const pieces = sources.flatMap((source): Piece[] => {
    const { file, text, code } = source;
    const lines = splitLines(text);
    return code?.read === 'parsed'
      ? piecesOfCode(file, lines, code)
      : withPages(source, lines, piecesOf(file, lines, isProse(source)));
  });
  const ranked = new KeywordIndex(pieces).scored(question);
  // > One question often holds a topic for each file, so each of a few files gives its best part first.
  const best = new Map<string, (typeof ranked)[number]>();
  if (sources.length <= MOST_PARTS)
    for (const each of ranked) if (!best.has(each.piece.file)) best.set(each.piece.file, each);
  const leads = [...best.values()];
  const ordered = [...leads, ...ranked.filter((each) => !leads.includes(each))];
  const what = sources.length === 1 ? sources[0]!.file : plural(sources.length, 'file');
  if (ranked.length === 0)
    return `${what}: no function or section shares a word with the question.`;
  const numberedOf = new Map(
    sources.map(({ file, text }) => [file, numbered(text, 1, linesIn(text))]),
  );
  /** The lines that an answer holds already, so that a class does not repeat its functions. */
  const taken = new Set<string>();
  const spotOf = ({ file, line, end, name }: Piece) =>
    `${file}:${line}-${end}${name && ` ${name}`}`;
  const shown: string[] = [];
  const named: string[] = [];
  const forNames = Math.min(400 + MOST_NAMED * 90, Math.floor(most / 3));
  let left = most - forNames;
  for (const { piece, score } of ordered.slice(0, MOST_PARTS + MOST_NAMED)) {
    const own: number[] = [];
    for (let line = piece.line; line <= piece.end; line++)
      if (!taken.has(`${piece.file}:${line}`)) own.push(line);
    if (own.length === 0) continue;
    const text = [spotOf(piece)];
    own.slice(0, MOST_LINES).forEach((line, at) => {
      if (line !== (at === 0 ? piece.line : own[at - 1]! + 1)) text.push('...');
      text.push(numberedOf.get(piece.file)![line - 1] ?? '');
    });
    if (own.length > MOST_LINES)
      text.push(`The rest, lines ${own[MOST_LINES]}-${piece.end}, is not shown.`);
    const length = lengthOf(text) + 2;
    const isGood = score >= ranked[0]!.score * WORST || leads.some((lead) => lead.piece === piece);
    const fits = shown.length < MOST_PARTS && isGood && length <= left;
    if (!fits) {
      if (named.length < MOST_NAMED) named.push(spotOf(piece));
      continue;
    }
    for (const line of own.slice(0, MOST_LINES)) taken.add(`${piece.file}:${line}`);
    shown.push(text.join('\n'));
    left -= length;
  }
  const head =
    shown.length > 0
      ? `${what}: the ${plural(shown.length, 'part')} that fit${shown.length === 1 ? 's' : ''} the question best, by shared words.`
      : `${what}: the parts that fit the question are too long for this answer.`;
  let room = left + forNames - head.length - AROUND_NAMES;
  const kept: string[] = [];
  for (const name of named) {
    room -= name.length + 2;
    if (room < 0) break;
    kept.push(name);
  }
  const more = named.length - kept.length;
  const others = [...kept, ...(more > 0 ? [`${more} more`] : [])];
  const rest =
    others.length > 0
      ? [`Only named, as they fit less or are too long: ${others.join('; ')}.`]
      : [];
  return [head, ...shown, ...rest].join('\n\n');
}
