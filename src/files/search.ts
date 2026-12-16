/** Searches files for a pattern or a question, and shows whole functions and sections in place of lines. */
import { RE2JS, RE2JSSyntaxException } from 're2js';
import { KeywordIndex } from '../code-trace/keywords.js';
import { isDocument, piecesOf, piecesOfCode, type Piece } from '../code-trace/pieces.js';
import { blockAt, type Code } from '../code/code.js';
import { lengthOf, linesIn, numbered, plural, spanOf } from '../code/outline.js';

export interface Searched {
  file: string;
  text: string;
  code?: Code | undefined;
}

/** A longer function or section is shown only near the lines that match. */
const LONGEST = 60;
/** So many lines around a match then come with it. */
const NEAR = 4;
/** A longer line is cut around its match. */
const WIDEST = 240;

/** What stands together: a function, a section of a document, or lines of one indentation. */
interface Region {
  start: number;
  end: number;
  title: string;
}

interface Group extends Region {
  source: Searched;
  hits: number[];
  /** The different texts that matched. A part with more of them fits a search for several words better. */
  found: Set<string>;
}

/**
 * The expression that an agent means, without regard to case. One capital letter in `TTL|expire` would
 * otherwise hide `ttl`, and the answer could not say so. `\\|` is how `grep` writes `|`. A text that is
 * no expression, such as `save(`, is searched as it stands.
 */
function searchPattern(text: string): { pattern: RE2JS; isPlain: boolean } {
  const flags = RE2JS.CASE_INSENSITIVE;
  try {
    return { pattern: RE2JS.compile(text.replaceAll('\\|', '|'), flags), isPlain: false };
  } catch (error) {
    if (!(error instanceof RE2JSSyntaxException)) throw error;
    return { pattern: RE2JS.compile(RE2JS.quote(text), flags), isPlain: true };
  }
}

/**
 * Every line that matches. While there is room, the function or section around it comes whole, those
 * with the most different matches first. So the answer has at least what `grep -n` would give.
 */
export function matchesIn(sources: readonly Searched[], match: string, most: number): string {
  const { pattern, isPlain } = searchPattern(match);
  const groups = sources.flatMap((source) => groupsOf(source, pattern));
  const hits = groups.reduce((sum, group) => sum + group.hits.length, 0);
  const files = [...new Set(groups.map(({ source }) => source))];
  const only = sources.length === 1 ? sources[0] : undefined;
  const size = only
    ? `${only.file}: ${plural(linesIn(only.text), 'line')}`
    : plural(sources.length, 'file');
  const note = isPlain ? ' It is no RE2 expression, so it was searched as plain text.' : '';
  if (hits === 0) return `${size}. No line matches "${match}".${note}`;
  const where = only ? '' : ` in ${plural(files.length, 'file')}`;
  const verb = hits === 1 ? 'matches' : 'match';
  const title = `${size}. ${plural(hits, 'line')}${where} ${verb}, marked with >.${note}`;
  const short = new Map(groups.map((group) => [group, shortText(group, pattern)]));
  const textOf = (shown: ReadonlyMap<Group, string>) =>
    [title, ...groups.map((group) => headOf(group, only !== undefined) + shown.get(group)!)].join(
      '\n',
    );
  let length = textOf(short).length;
  if (length > most) return numbersOnly(title, files, groups, only !== undefined, most);
  const best = [...groups].sort(
    (a, b) => b.found.size - a.found.size || b.hits.length - a.hits.length,
  );
  const shown = new Map(short);
  // > In a search for several words, a part with only one of them is mostly beside the point.
  const enough = new Map(
    files.map((source) => {
      const own = groups.filter((group) => group.source === source);
      return [source, Math.max(...own.map(({ found }) => found.size)) / 2];
    }),
  );
  for (const group of best) {
    if (group.found.size < enough.get(group.source)!) continue;
    const whole = longText(group);
    const more = whole.length - short.get(group)!.length;
    if (length + more > most) continue;
    shown.set(group, whole);
    length += more;
  }
  return textOf(shown);
}

function groupsOf(source: Searched, pattern: RE2JS): Group[] {
  const lines = source.text.split('\n');
  const regionOf = regions(source, lines);
  const groups: Group[] = [];
  lines.forEach((line, at) => {
    const matcher = pattern.matcher(line);
    if (!matcher.find()) return;
    const number = at + 1;
    const region = regionOf(number);
    // > A function inside of one that is shown whole anyway needs no part of its own. The matches come
    // > in order, so only the last groups can hold this one.
    const own =
      groups.slice(-20).find(({ start, end }) => start === region.start && end === region.end) ??
      groups
        .slice(-5)
        .find(({ start, end }) => start <= number && end >= number && end - start < LONGEST);
    const group = own ?? { ...region, source, hits: [], found: new Set<string>() };
    if (!own) groups.push(group);
    group.hits.push(number);
    do group.found.add((matcher.group() ?? '').toLowerCase());
    while (matcher.find());
  });
  return groups;
}

/** In one file, a paragraph without a name needs no head, because each line has its number. */
const headOf = ({ source, title, ...span }: Group, isOnly: boolean) => {
  if (isOnly && !title) return '';
  return `${isOnly ? '' : `${source.file}:`}${spanOf(span)}${title && ` ${title}`}\n`;
};

/** Only the lines that match, as `grep -n` shows them. */
function shortText(group: Group, pattern: RE2JS): string {
  const lines = group.source.text.split('\n');
  const near = (line: string) => {
    if (line.length <= WIDEST) return line;
    const matcher = pattern.matcher(line);
    const from = matcher.find() ? Math.max(0, matcher.start() - WIDEST / 2) : 0;
    return `${from > 0 ? '[cut] ' : ''}${line.slice(from, from + WIDEST)} [cut]`;
  };
  return group.hits.map((line) => `${line} > ${near(lines[line - 1]!)}`).join('\n');
}

/** The whole function or section. Of a long one its first line, and what is near the matches. */
function longText(group: Group): string {
  const { source, start, end, hits } = group;
  const isLong = end - start >= LONGEST;
  const wanted = (line: number) =>
    !isLong || line === start || hits.some((hit) => Math.abs(hit - line) <= NEAR);
  const marked = new Set(hits);
  const lines: string[] = [];
  let last = start - 1;
  numbered(source.text, start, end).forEach((text, at) => {
    const line = start + at;
    if (!wanted(line)) return;
    if (line > last + 1) lines.push('...');
    lines.push(marked.has(line) ? text.replace(' | ', ' > ') : text);
    last = line;
  });
  if (last < end) lines.push('...');
  return lines.join('\n');
}

/** Too many matches for their text: the numbers of their lines for each file. */
function numbersOnly(
  title: string,
  files: readonly Searched[],
  groups: readonly Group[],
  isOnly: boolean,
  most: number,
): string {
  const hint = 'Too many to show their text. Search for something rarer, or in fewer files.';
  const rows = files.map((source) => {
    const hits = groups.filter((group) => group.source === source).flatMap((group) => group.hits);
    const shown = hits.slice(0, isOnly ? Infinity : 20).join(', ');
    return `${source.file}: ${shown}${hits.length > 20 && !isOnly ? ` and ${hits.length - 20} more` : ''}`;
  });
  const kept: string[] = [];
  let length = title.length + hint.length + 80;
  for (const row of rows) {
    if ((length += row.length + 1) > most) break;
    kept.push(row);
  }
  const left = rows.length - kept.length;
  if (kept.length === 0 && rows[0])
    kept.push(`${rows[0].slice(0, Math.max(200, most - length + rows[0].length))}...`);
  return [
    title.replace(', marked with >', ''),
    hint,
    ...kept,
    ...(left > 0 && rows.length > 1 ? [`${left} more files are not shown.`] : []),
  ].join('\n');
}

/** Finds what stands around a line. */
function regions({ file, code }: Searched, lines: readonly string[]): (line: number) => Region {
  if (code) {
    const around = byIndent(lines);
    return (line) => {
      const block = blockAt(
        code,
        line,
        ({ kind, start, end }) => kind !== 'field' && (kind !== 'value' || end > start),
      );
      return block ? { start: block.start, end: block.end, title: block.path } : around(line);
    };
  }
  return isDocument(file) ? bySection(lines) : byIndent(lines);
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
    if (end - start < LONGEST) return { start, end, title };
    const paragraph = between(lines, line, (text) => !text.trim());
    return { ...paragraph, title };
  };
}

/** A recipe, a rule or a key with all that is indented below it, or else a paragraph. */
function byIndent(lines: readonly string[]): (line: number) => Region {
  const isInside = (text: string | undefined) =>
    text !== undefined && (!text.trim() || /^\s/.test(text));
  return (line) => {
    let start = line;
    while (start > 1 && isInside(lines[start - 1])) start--;
    let end = line;
    while (end < lines.length && isInside(lines[end])) end++;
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
/** A part that fits much worse than the best one is only named. */
const WORST = 0.5;
/** So many lines of one part. */
const MOST_LINES = 80;

/** The functions and sections that share the most words with a question. */
export function partsFor(sources: readonly Searched[], question: string, most: number): string {
  const pieces = sources.flatMap(({ file, text, code }): Piece[] => {
    const lines = text.split('\n');
    return code?.read === 'parsed'
      ? piecesOfCode(file, lines, code)
      : piecesOf(file, lines, isDocument(file));
  });
  const ranked = new KeywordIndex(pieces).scored(question);
  // > One question often holds a topic for each file, so each of a few files gives its best part first.
  const first = new Set<string>();
  const leads = ranked.filter(
    ({ piece: { file } }) => sources.length <= MOST_PARTS && !first.has(file) && first.add(file),
  );
  const ordered = [...leads, ...ranked.filter((each) => !leads.includes(each))];
  const what = sources.length === 1 ? sources[0]!.file : plural(sources.length, 'file');
  if (ranked.length === 0)
    return `${what}: no function or section shares a word with the question.`;
  const linesOf = new Map(
    sources.map(({ file, text }) => [file, numbered(text, 1, linesIn(text))]),
  );
  /** The lines that an answer holds already, so that a class does not repeat its functions. */
  const taken = new Set<string>();
  const placeOf = ({ file, line, end, name }: Piece) =>
    `${file}:${line}-${end}${name && ` ${name}`}`;
  const shown: string[] = [];
  const named: string[] = [];
  let left = most - 400 - MOST_NAMED * 90;
  for (const { piece, score } of ordered.slice(0, MOST_PARTS + MOST_NAMED)) {
    const own: number[] = [];
    for (let line = piece.line; line <= piece.end; line++)
      if (!taken.has(`${piece.file}:${line}`)) own.push(line);
    if (own.length === 0) continue;
    const text = [placeOf(piece)];
    own.slice(0, MOST_LINES).forEach((line, at) => {
      if (line !== (at === 0 ? piece.line : own[at - 1]! + 1)) text.push('...');
      text.push(linesOf.get(piece.file)![line - 1] ?? '');
    });
    if (own.length > MOST_LINES)
      text.push(`The rest, lines ${own[MOST_LINES]}-${piece.end}, is not shown.`);
    const length = lengthOf(text) + 2;
    const isGood = score >= ranked[0]!.score * WORST || leads.some((lead) => lead.piece === piece);
    const fits = shown.length < MOST_PARTS && isGood && length <= left;
    if (!fits) {
      if (named.length < MOST_NAMED) named.push(placeOf(piece));
      continue;
    }
    for (const line of own.slice(0, MOST_LINES)) taken.add(`${piece.file}:${line}`);
    shown.push(text.join('\n'));
    left -= length;
  }
  const head = `${what}: the ${plural(shown.length, 'part')} that fit${shown.length === 1 ? 's' : ''} the question best, by shared words.`;
  const rest = named.length > 0 ? [`These fit less: ${named.join('; ')}.`] : [];
  return [head, ...shown, ...rest].join('\n\n');
}
