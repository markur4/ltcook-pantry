/** Answers about one code or text file for `file_inspect`: what it declares, and parts of it. */
import { readCode, type Block } from '../code/code.js';
import {
  shareRoom,
  aroundLine,
  blocksNamed,
  blockText,
  cutLines,
  fitted,
  linesIn,
  numbered,
  outlineOf,
  spanOf,
  type CodeFile,
} from '../code/outline.js';
import { plural } from '../tools/words.js';

interface Part {
  names?: readonly string[] | undefined;
  around?: number | undefined;
  lines?: { start: number; end: number } | undefined;
  match?: string | undefined;
}

/** What a file of code declares, or the parts that were asked for. */
export function aboutCode(file: string, text: string, part: Part, most: number): string {
  const { names = [], around, lines, match } = part;
  const source: CodeFile = { file, text, code: readCode(file, text)! };
  const last = linesIn(text);
  const count = names.length + (around === undefined ? 0 : 1) + (lines ? 1 : 0);
  if (count === 0) return outlineOf(source, most, match);
  const beyond = (line: number) => `${file} has ${plural(last, 'line')}, and none is ${line}.`;
  const parts = [
    ...names.flatMap((name) => partsNamed(source, name)),
    ...(around === undefined
      ? []
      : [(room: number) => (around > last ? beyond(around) : aroundLine(source, around, room))]),
    ...(lines
      ? [
          (room: number) =>
            lines.start > last ? beyond(lines.start) : between(source, lines, room),
        ]
      : []),
  ];
  return shared(parts, most).join('\n\n');
}

/** Each part whole, or as much of it as its share of the space holds. */
function shared(parts: readonly ((room: number) => string)[], most: number): string[] {
  const texts = parts.map((part) => part(Infinity));
  const lengthOf = (text: string) => text.length + 2; // < With the empty line behind it.
  for (const share of shareRoom(texts.map(lengthOf), most)) {
    const { at, room, used } = share;
    if (used <= room) continue;
    texts[at] = parts[at]!(room);
    share.used = lengthOf(texts[at]!);
  }
  return texts;
}

/** A text with line numbers: whole, some of its lines, or its length and its beginning. */
export function openText(
  file: string,
  text: string,
  most: number,
  lines?: { start: number; end: number },
): string {
  const last = linesIn(text);
  if (lines) {
    if (lines.start > last)
      return `${file} has ${plural(last, 'line')}, and none is ${lines.start}.`;
    return between({ file, text }, lines, most);
  }
  const head = `${file}: ${plural(last, 'line')}, ${text.length.toLocaleString('en-US')} characters.`;
  return cutLines(head, numbered(text, 1, last), 1, most);
}

/** Kept free for the line that says how many headings are left out. */
const MORE_HEADINGS = 100;

/**
 * A document that came out of a binary file: what the file is, and the whole text or its headings with
 * their lines. The lines are those of the text, which `lines`, `section` and `match` use too.
 */
export function aboutDocument(
  file: string,
  facts: readonly string[],
  text: string,
  mostWhole: number,
  most: number,
): string {
  const [first, ...others] = facts;
  const head = [`${file}: ${first}`, ...others].join('\n');
  const lines = text.split('\n');
  const all = numbered(text, 1, linesIn(text));
  if (text.trim() === '') return `${head}\nIt holds no text.`;
  if (head.length + all.join('\n').length < mostWhole)
    return [head, 'As Markdown:', ...all].join('\n');
  const headings = lines.flatMap((line, at) =>
    /^#{1,6} /.test(line) ? [`${at + 1} | ${line}`] : [],
  );
  const title = `${head}\nAs Markdown, it has ${plural(all.length, 'line')}. Read on with \`section\` and a heading, with \`lines\`, or with \`match\` and a pattern.`;
  if (headings.length === 0) return cutLines(title, all, 1, most);
  const hint = 'Find one with `match`, such as "^#.*word".';
  const room = most - MORE_HEADINGS;
  return fitted([title, 'Headings with their lines:', ...headings], room, 'headings', hint);
}

function between(
  { file, text }: Pick<CodeFile, 'file' | 'text'>,
  { start, end }: { start: number; end: number },
  most: number,
) {
  const to = Math.min(Math.max(start, end), linesIn(text));
  return cutLines(`${file}:${spanOf({ start, end: to })}`, numbered(text, start, to), start, most);
}

function partsNamed(source: CodeFile, name: string): ((room: number) => string)[] {
  const blocks = blocksNamed(source.code, name);
  if (blocks.length > 0)
    return blocks.map((block) => (room: number) => blockText(source, block, room));
  const own = name.split('.').at(-1)!.toLowerCase();
  const listed = (found: readonly Block[]) =>
    [...new Set(found.map((block) => `${block.path} ${spanOf(block)}`))].join(', ');
  const close = source.code.blocks.filter((block) => block.name.toLowerCase().includes(own));
  const top = source.code.blocks.filter(
    ({ path, name: each, kind }) => path === each && kind !== 'test',
  );
  const hint =
    close.length > 0
      ? ` Close to it: ${listed(close.slice(0, 20))}.`
      : top.length > 0
        ? ` It has ${listed(top.slice(0, 40))}.`
        : '';
  return [
    () =>
      `${source.file} declares nothing named ${name}.${hint} To find ${name} elsewhere, use code_trace.`,
  ];
}

/** What a search or a question in a folder says about the files that it left out. */
export const notSearched = (others: number) =>
  `Not searched: ${plural(others, 'file')} that a program wrote or that may hold secrets.`;
