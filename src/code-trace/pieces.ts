/** Splits files into functions, sections and blocks, so that each can be ranked on its own. */

export interface Piece {
  file: string;
  /** First and last line, counted from 1. */
  line: number;
  end: number;
  /** What the piece declares, or the heading of a section. Empty when nothing names it. */
  name: string;
  text: string;
}

/** Longer blocks are split again, because one hit should not stand for a whole class. */
const LONGEST = 60;
/** Shorter blocks join the next one, so that a list of constants stays together. */
const SHORTEST = 6;

type Range = readonly [start: number, end: number];

/**
 * The pieces of one file. It goes by indentation and blank lines and knows no language, so
 * every language works a little and none needs a parser.
 */
export function piecesOf(file: string, lines: readonly string[]): Piece[] {
  const prose = /\.(?:md|mdx|markdown|rst|adoc|txt)$/i.test(file);
  const ranges = prose ? sections(lines) : blocks(lines, 0, lines.length, -1);
  return ranges.flatMap(([from, to]) => {
    let [start, end] = [from, to];
    while (start < end && blank(lines[start])) start++;
    while (end > start && blank(lines[end - 1])) end--;
    if (start === end) return [];
    const own = lines.slice(start, end);
    const name = prose ? heading(own[0]!) : declared(own);
    return [{ file, line: start + 1, end, name, text: own.join('\n') }];
  });
}

const blank = (line: string | undefined) => !line?.trim();
const indentOf = (line: string) => line.length - line.trimStart().length;
const heading = (line: string) => /^#{1,6}\s+(.*)/.exec(line)?.[1]?.trim() ?? '';

/** Splits a range at the lines that start a block at its outermost level below `outer`. */
function blocks(lines: readonly string[], start: number, end: number, outer: number): Range[] {
  if (end - start <= LONGEST) return [[start, end]];
  let level = Infinity;
  for (let at = start; at < end; at++) {
    const indent = indentOf(lines[at]!);
    if (!blank(lines[at]) && indent > outer) level = Math.min(level, indent);
  }
  if (level === Infinity) return cut(lines, start, end);
  // > A line without a letter, such as a closing bracket, starts no block.
  const starts = [start];
  for (let at = start + 1; at < end; at++)
    if (blank(lines[at - 1]) && /[\p{L}\p{N}]/u.test(lines[at]!) && indentOf(lines[at]!) <= level)
      if (at - starts.at(-1)! >= SHORTEST) starts.push(at);
  return starts.flatMap((from, index) => blocks(lines, from, starts[index + 1] ?? end, level));
}

/** Splits Markdown at its headings, and a long section at blank lines. */
function sections(lines: readonly string[]): Range[] {
  const starts = [0];
  let fence: string | undefined;
  lines.forEach((line, at) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && fence && mark.startsWith(fence)) fence = undefined;
    else if (!fence && at > 0 && /^#{1,6}\s/.test(line)) starts.push(at);
  });
  return starts.flatMap((from, index) => cut(lines, from, starts[index + 1] ?? lines.length));
}

/** Cuts a range without structure into parts of at most `LONGEST` lines, at a blank line if it can. */
function cut(lines: readonly string[], start: number, end: number): Range[] {
  const ranges: Range[] = [];
  while (end - start > LONGEST) {
    let at = start + LONGEST;
    while (at > start + SHORTEST && !blank(lines[at - 1])) at--;
    if (at === start + SHORTEST) at = start + LONGEST;
    ranges.push([start, at]);
    start = at;
  }
  return [...ranges, [start, end]];
}

const declaration =
  /\b(?:function\*?|class|interface|type|enum|namespace|def|fn|func|struct|trait|impl|module|mod|const|let|var|val|sub|proc|object|table|view)\s+([\p{L}_$][\p{L}\p{N}_$]*)/u;
const assigned = /^\s*(?:[a-z]+\s+)*["']?([\p{L}_$][\p{L}\p{N}_$.-]*)["']?(?:\s[^:=(]*)?\s*[:=(]/u;

function declared(lines: readonly string[]): string {
  const code = lines.filter((line) => !/^\s*(?:\/\/|\/?\*|#(?!\s*define)|--|;|@|""")/.test(line));
  for (const pattern of [declaration, assigned])
    for (const line of code.slice(0, 12)) {
      const name = pattern.exec(line)?.[1];
      if (name) return name;
    }
  return '';
}
