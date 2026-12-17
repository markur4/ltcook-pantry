/** Writes the answer to a question without a name: a short choice, from which the agent takes a name. */
import { oneLine, type Block } from '../code/code.js';
import { spanOf } from '../code/outline.js';
import { terms } from '../code/keywords.js';
import { comment, type Piece } from '../code/pieces.js';
import type { Places } from './places.js';
import type { Fitting } from './similar.js';

/** How many places each list has. `evals/code-trace/commits.ts` shows how often one of them is right. */
const MANY = 15;
/** Beside code, the other lists are shorter. */
const DOCUMENTS = 8;
const TESTS = 5;
/** Beside code, more sections of one document are left out. A long changelog fits most questions. */
const PER_DOCUMENT = 2;
/** How long the name and the description of a place may be. */
const WIDE = 110;

export function choiceText(
  question: string,
  { code, documents, tests, how }: Fitting,
  places: Places,
  limit: number,
): string {
  const asked = /\btests?\b/i.test(question);
  const alone = code.length === 0;
  const lists: [title: string, pieces: readonly Piece[], most: number][] = [
    ['code', code, MANY],
    ['documents', alone ? documents : firstOfEach(documents), alone ? MANY : DOCUMENTS],
    ['tests and examples', tests, alone || asked ? MANY : TESTS],
  ];
  const filled = lists.filter(([, pieces]) => pieces.length > 0);
  if (filled.length === 0) return `Nothing fits "${question}" (searched ${how}).`;
  const wanted = new Set(terms(question));
  const example = code.find(({ name }) => name)?.name;
  return [
    `Places that may fit "${question}", the best first in each list (found ${how}):`,
    ...filled.flatMap(([title, pieces, most]) => [
      title,
      ...pieces.slice(0, Math.min(most, limit)).map((piece) => `  ${entry(piece, wanted, places)}`),
    ]),
    example === undefined
      ? 'These are guesses. Read the lines of a place, or a section of a document with file_inspect and its heading.'
      : `These are guesses. Call code_trace again with a name from here, such as names: ["${example}"], to see its code, who calls it and what it calls. Where several share that name, add the file with paths.`,
  ].join('\n');
}

function firstOfEach(documents: readonly Piece[]): Piece[] {
  const times = new Map<string, number>();
  return documents.filter(({ file }) => {
    const before = times.get(file) ?? 0;
    times.set(file, before + 1);
    return before < PER_DOCUMENT;
  });
}

/** The place, its name, and in a few words what it is. */
function entry(piece: Piece, wanted: ReadonlySet<string>, places: Places): string {
  const { file, line, end, name } = piece;
  const block = places
    .code(file)
    ?.blocks.find(({ path, start, end: last }) => path === name && start <= end && last >= line);
  const head = `${file}:${spanOf(block ?? { start: line, end })}${name ? ` ${oneLine(name, WIDE)}` : ''}`;
  const text = isHeading(piece) || block?.kind === 'test' ? '' : gist(piece, block, wanted, places);
  return text ? `${head} | ${text}` : head;
}

const isHeading = ({ name, text }: Piece) => name !== '' && /^#{1,6}\s/.test(text);

/** What a comment says about a place, or else its line that shares most words with the question. */
function gist(
  { file, line, text }: Piece,
  block: Block | undefined,
  wanted: ReadonlySet<string>,
  places: Places,
): string {
  const lines = places.textOf(file).split('\n');
  const said =
    sentenceOf(commentAt(lines, block?.start ?? line)) ||
    (block && /\.pyi?$/i.test(file) ? sentenceOf(docstringOf(lines, block)) : '');
  if (said) return oneLine(said, WIDE);
  const shared = (own: string) => new Set(terms(own).filter((word) => wanted.has(word))).size;
  const own = text.split('\n').filter((each) => /\p{L}{2}/u.test(each));
  const first = block?.signature ?? own[0] ?? '';
  return oneLine(unframed(own.reduce((a, b) => (shared(b) > shared(a) ? b : a), first)), WIDE);
}

/** The lines of the comment above a line, or of one that starts there. */
function commentAt(lines: readonly string[], line: number): string[] {
  let from = line - 1;
  while (from > 0 && comment.test(lines[from - 1]!)) from--;
  let to = from;
  while (to < lines.length && comment.test(lines[to]!)) to++;
  // > A heading such as `// == Parts` and a decorator are not part of what the comment says.
  const own = lines.slice(from, to).filter((each) => !/^\s*(?:@|(?:\/\/|#)\s*==)/.test(each));
  return own.slice(
    Math.max(
      0,
      own.findLastIndex((each) => /^\s*\/\*/.test(each)),
    ),
  );
}

/** In Python, the text stands below the line that ends the head of the function. */
function docstringOf(lines: readonly string[], { start, end }: Block): string[] {
  const own = lines.slice(start - 1, end);
  const below = own.slice(own.findIndex((each) => /:\s*(?:#.*)?$/.test(each)) + 1).join('\n');
  const text = /^\s*[rRuU]?("""|''')([\s\S]*?)\1/.exec(below)?.[2] ?? '';
  return text.split('\n');
}

/** The first sentence of a comment, without what it says about its parameters. */
function sentenceOf(lines: readonly string[]): string {
  const text = lines.map(unframed).filter(Boolean).join(' ');
  const tag = text.search(/(?:^|\s)[@:]\w+/);
  const said = tag < 0 ? text : text.slice(0, tag);
  return /^.*?[.!?](?=\s|$)/.exec(said)?.[0] ?? said;
}

/** A line of a comment without the marks around it, such as `// >` or the frame of a heading. */
const unframed = (line: string) =>
  comment.test(line)
    ? line
        .replace(/^\s*(?:\/\*+|\*+\/|\*|\/\/+|#+!?)/, '')
        .replace(/\*\/\s*$/, '')
        .replace(/^[\s=\->!?*]+/, '')
        .trim()
    : line.trim();
