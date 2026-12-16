/** Shows code in short: the declarations of a file or a folder, or one of them with its lines. */
import { blockAt, oneLine, type Block, type Code } from './code.js';
import { isTest } from './repository.js';

/** A value of fewer lines is no landmark in an outline. */
const LONG_VALUE = 4;

export interface CodeFile {
  file: string;
  text: string;
  code: Code;
}

export const plural = (count: number, noun: string) =>
  `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
export const spanOf = ({ start, end }: { start: number; end: number }) =>
  start === end ? `${start}` : `${start}-${end}`;
export const linesIn = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** The blocks that a name means: `save`, `Order.save`, or the name of a test. */
export function blocksNamed({ blocks }: Code, name: string): Block[] {
  const whole = blocks.filter(({ path }) => path === name);
  return whole.length > 0 ? whole : blocks.filter(({ path }) => path.endsWith(`.${name}`));
}

const isLandmark = ({ kind, start, end }: Block) =>
  kind !== 'field' && (kind !== 'value' || end - start + 1 >= LONG_VALUE);

/** Each landmark with the number of landmarks around it. */
function nested(blocks: readonly Block[]): { block: Block; depth: number }[] {
  const around: Block[] = [];
  return blocks.filter(isLandmark).map((block) => {
    while (around.length > 0 && around.at(-1)!.end < block.start) around.pop();
    const depth = around.length;
    around.push(block);
    return { block, depth };
  });
}

/** One line for each class, function, type and long value. Deep ones go first when it gets long. */
export function outlineOf({ file, text, code }: CodeFile, most: number, match?: string): string {
  const wanted = match?.toLowerCase();
  const all = nested(code.blocks);
  const entries = wanted
    ? all.filter(({ block }) => `${block.path} ${block.signature}`.toLowerCase().includes(wanted))
    : all;
  const size = `${plural(linesIn(text), 'line')}, ${plural(text.length, 'character')}`;
  const head = `${file}: ${size}.${code.read === 'lines' ? ' Read by its lines, without a parser.' : ''}`;
  if (entries.length === 0)
    return `${head}\n${match ? `Nothing it declares contains "${match}".` : 'It declares no class or function.'}`;
  const shown = (depth: number) => {
    const kept = entries.filter((entry) => entry.depth <= depth);
    const lines = kept.map(
      (entry) =>
        `${'  '.repeat(wanted ? 0 : entry.depth)}${spanOf(entry.block)} ${titleOf(entry.block)}`,
    );
    const left = entries.length - kept.length;
    return [
      head,
      ...lines,
      ...(left > 0 ? [`${plural(left, 'inner declaration')} left out.`] : []),
    ];
  };
  const deepest = Math.max(...entries.map(({ depth }) => depth));
  let lines = shown(deepest);
  for (let depth = deepest - 1; depth >= 0 && lengthOf(lines) > most; depth--) lines = shown(depth);
  return fitted(lines, most, 'declarations', 'Name a part of what you look for with match.');
}

const titleOf = ({ kind, signature, name }: Block) =>
  kind === 'test' ? `test ${name}` : signature;
export const lengthOf = (lines: readonly string[]) =>
  lines.reduce((sum, line) => sum + line.length + 1, 0);

/** Cuts a list that is still too long, and says how much is missing. */
export function fitted(lines: readonly string[], most: number, noun: string, hint: string): string {
  let length = 0;
  const end = lines.findIndex((line) => (length += line.length + 1) > most);
  if (end < 0) return lines.join('\n');
  const kept = Math.max(1, end);
  const left = (lines.length - kept).toLocaleString('en-US');
  return [...lines.slice(0, kept), `${left} more ${noun} are not shown. ${hint}`].join('\n');
}

/** What each code file of a folder declares. Details go first when it gets long, and tests before code. */
export function treeOf(folder: string, files: readonly CodeFile[], most: number): string {
  const total = files.reduce((sum, { text }) => sum + linesIn(text), 0);
  const head = `${folder}: ${plural(files.length, 'file')} with code, ${plural(total, 'line')}.`;
  const tests = files.filter(({ file }) => isTest(file));
  const folded = tests.length < files.length && tests.length > 0;
  const written = folded ? files.filter(({ file }) => !isTest(file)) : files;
  const left = folded ? ` ${plural(tests.length, 'file')} with tests left out.` : '';
  const smaller = 'Name a smaller folder to see';
  // > Agents searched again for exports when the answer did not say that it has them all.
  const whole = files.some(({ code }) => code.blocks.some(({ inner }) => inner))
    ? 'All they declare, with lines. What is not exported, or private, is marked.'
    : 'All they declare, with lines.';
  const views: [shown: readonly CodeFile[], note: string, view: (file: CodeFile) => string[]][] = [
    [files, whole, (file) => fileTree(file, true)],
    [written, `${whole}${left}`, (file) => fileTree(file, true)],
    [written, `Methods are left out. ${smaller} them.${left}`, (file) => fileTree(file, false)],
    [written, `Only names are shown. ${smaller} more.${left}`, (file) => namesOf(file, Infinity)],
    ...[8, 5, 3].map((most): (typeof views)[number] => [
      written,
      `Only the first names of each file are shown. ${smaller} more.${left}`,
      (file) => namesOf(file, most),
    ]),
    [
      written,
      `Only files with their number of lines are shown. ${smaller} more.${left}`,
      ({ file, text }) => [`${file} ${linesIn(text)}`],
    ],
  ];
  for (const [shown, note, view] of views) {
    const lines = [`${head} ${note}`, ...shown.flatMap(view)];
    if (lengthOf(lines) <= most) return lines.join('\n');
  }
  const folders = new Map<string, { files: number; lines: number }>();
  for (const { file, text } of files) {
    const name = file.split('/').slice(0, -1).join('/') || '(top level)';
    const { files: count, lines } = folders.get(name) ?? { files: 0, lines: 0 };
    folders.set(name, { files: count + 1, lines: lines + linesIn(text) });
  }
  const lines = [...folders].map(
    ([name, { files: count, lines }]) =>
      `${name}: ${plural(count, 'file')}, ${plural(lines, 'line')}`,
  );
  const hint = 'Name one of them to see what it declares.';
  return fitted([`${head} Only folders are shown. ${hint}`, ...lines], most, 'folders', hint);
}

function namesOf({ file, text, code }: CodeFile, most: number): string[] {
  const top = code.blocks.filter((block) => block.kind !== 'value' && isTop(code, block));
  const names = [...top.filter(({ inner }) => !inner), ...top.filter(({ inner }) => inner)];
  const more = names.length > most ? ` +${names.length - most}` : '';
  const shown = names
    .slice(0, most)
    .map(({ name }) => name)
    .join(', ');
  return [`${file} ${linesIn(text)}${names.length > 0 ? `: ${shown}${more}` : ''}`];
}

const isTop = ({ blocks }: Code, block: Block) =>
  isLandmark(block) &&
  block.kind !== 'test' &&
  block.path === block.name &&
  !blocks.some((each) => each !== block && each.start < block.start && each.end >= block.end);

function fileTree({ file, text, code }: CodeFile, members: boolean): string[] {
  const top = code.blocks.filter((block) => isTop(code, block));
  const tests = code.blocks.filter(({ kind }) => kind === 'test').length;
  const listed = (title: string, own: readonly Block[]) =>
    own.length > 0
      ? [`  ${title} ${own.map((block) => `${block.name} ${spanOf(block)}`).join(', ')}`]
      : [];
  const open = (kind: Block['kind']) => top.filter((block) => block.kind === kind && !block.inner);
  const starts = (own: readonly Block[]) =>
    own.map(({ name, start }) => `${name} ${start}`).join(', ');
  const classes = top
    .filter(({ kind }) => kind === 'class')
    .map((block) => {
      const own = code.blocks.filter(
        ({ path, name, kind }) => kind === 'function' && path === `${block.path}.${name}`,
      );
      const bases = block.bases.length > 0 ? ` (${block.bases.join(', ')})` : '';
      const closed = own.filter(({ inner }) => inner);
      const parts = [
        starts(own.filter(({ inner }) => !inner)),
        closed.length > 0 ? `private ${starts(closed)}` : '',
      ].filter(Boolean);
      return (
        `  class ${block.name}${bases} ${spanOf(block)}${block.inner ? ' (not exported)' : ''}` +
        (members && parts.length > 0 ? `: ${parts.join('; ')}` : '')
      );
    });
  return [
    `${file} ${plural(linesIn(text), 'line')}`,
    ...classes,
    ...listed('functions', open('function')),
    ...listed('types', open('type')),
    ...listed('values', open('value')),
    ...listed(
      'not exported:',
      top.filter(({ inner, kind }) => inner && kind !== 'class'),
    ),
    ...(tests > 0 ? [`  ${plural(tests, 'test')}`] : []),
  ];
}

/** Lines of a file with their numbers. */
export const numbered = (text: string, start: number, end: number): string[] =>
  text
    .split('\n')
    .slice(start - 1, end)
    .map((line, at) => `${start + at} | ${line.replace(/\r$/, '')}`);

/** A block with its code. A longer class comes back as its members. */
export function blockText({ file, text, code }: CodeFile, block: Block, most: number): string {
  const head = `${file}:${spanOf(block)} ${block.path}`;
  const lines = numbered(text, block.start, block.end);
  if (lengthOf([head, ...lines]) <= most) return [head, ...lines].join('\n');
  const inside = code.blocks.filter(
    (each) => each !== block && each.start >= block.start && each.end <= block.end,
  );
  if (block.kind === 'class' && inside.some(isLandmark)) {
    const list = nested(inside).map(
      (each) =>
        `${'  '.repeat(each.depth + 1)}${spanOf(each.block)} ${oneLine(titleOf(each.block), 100)}`,
    );
    const title = `${head}: too long to show, so this lists what it contains.`;
    const hint = `Read one with its name, such as ${block.name}.${inside.find(isLandmark)!.name}.`;
    return fitted([title, block.signature, ...list, hint], most, 'members', hint);
  }
  return cutLines(head, lines, block.start, most);
}

/** Numbered lines up to a length. The answer names the line at which the rest starts. */
export function cutLines(
  head: string,
  lines: readonly string[],
  start: number,
  most: number,
): string {
  let length = head.length + 80;
  const end = lines.findIndex((line) => (length += line.length + 1) > most);
  if (end < 0) return [head, ...lines].join('\n');
  const kept = Math.max(1, end);
  return [
    head,
    ...lines.slice(0, kept),
    `The rest, lines ${start + kept}-${start + lines.length - 1}, is not shown.`,
  ].join('\n');
}

/** The function or class around a line, or the lines near it where there is none. */
export function aroundLine(file: CodeFile, line: number, most: number): string {
  const block = blockAt(
    file.code,
    line,
    ({ kind, start, end }) => kind !== 'field' && (kind !== 'value' || end > start),
  );
  const fits = block && lengthOf(numbered(file.text, block.start, block.end)) + 200 <= most;
  if (block && fits) return blockText(file, block, most);
  // > A long block is cut to the lines near the one asked for.
  const last = linesIn(file.text);
  const [from, to] = block ? [block.start, block.end] : [1, last];
  const reach = block ? 60 : 20;
  const start = Math.max(from, line - reach);
  const end = Math.min(to, line + reach);
  const where = block
    ? `${file.file}:${start}-${end}, a part of ${block.path} (${spanOf(block)})`
    : `${file.file}:${start}-${end}, outside of any function or class`;
  return cutLines(where, numbered(file.text, start, end), start, most);
}
