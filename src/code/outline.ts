/** Shows code in short: the declarations of a file or a folder, or one of them with its lines. */
import { blockAt, oneLine, type Block, type Code } from './code.js';
import { plural } from '../tools/words.js';
import { isTest } from './sources.js';

/** A value of fewer lines is no landmark in an outline. */
const LONG_VALUE = 4;

export interface CodeFile {
  file: string;
  text: string;
  code: Code;
}

export const spanOf = ({ start, end }: { start: number; end: number }) =>
  start === end ? `${start}` : `${start}-${end}`;

/** How long the parameters of one function may be in the list of a folder. */
const PARAMETERS = 60;

/**
 * The names of what a function takes, such as `(id, turn)`, or nothing when its declaration shows
 * no list. Types and defaults are left out, because they would make every list several times longer.
 */
export function parametersOf({ name, signature }: Block, python: boolean): string {
  const text = signature.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const open = text.indexOf('(', Math.max(0, text.indexOf(name)));
  if (open < 0) return '';
  const close = closing(text, open);
  const parts = splitTop(text.slice(open + 1, close < 0 ? undefined : close));
  // > A long declaration is cut in its signature, and its last parameter may be cut too.
  if (close < 0) parts.pop();
  const names = parts.flatMap((part) => {
    const each = nameOf(part);
    return each === undefined ? [] : [each];
  });
  // > `self`, `cls` and `this` are given by the call itself.
  if (python && (names[0] === 'self' || names[0] === 'cls')) names.shift();
  if (names[0] === 'this') names.shift();
  let shown = [...names, ...(close < 0 ? ['…'] : [])].join(', ');
  if (shown.length > PARAMETERS) {
    const kept: string[] = [];
    for (const each of names) {
      if ([...kept, each].join(', ').length > PARAMETERS - 3) break;
      kept.push(each);
    }
    shown = [...kept, '…'].join(', ');
  }
  return `(${shown})`;
}

const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** Where the bracket at `open` closes, or -1. Text in quotes does not count. */
function closing(text: string, open: number): number {
  const stack: string[] = [];
  for (let at = open; at < text.length; at++) {
    const char = text[at]!;
    if (`'"\``.includes(char)) {
      const end = text.indexOf(char, at + 1);
      if (end < 0) return -1;
      at = end;
    } else if (pairs[char]) stack.push(pairs[char]);
    else if (char === stack.at(-1)) {
      stack.pop();
      if (stack.length === 0) return at;
    }
  }
  return -1;
}

/** Splits a list at the commas that no bracket, generic or quote encloses. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (`'"\``.includes(char)) {
      const end = text.indexOf(char, at + 1);
      at = end < 0 ? text.length : end;
    } else if ('([{<'.includes(char)) depth++;
    // > The arrow of a function type is no bracket.
    else if (')]}'.includes(char) || (char === '>' && text[at - 1] !== '=')) depth--;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  return [...parts, text.slice(from)];
}

/** The name of one parameter, with `...`, `*` or `?` but without its type and default. */
function nameOf(part: string): string | undefined {
  const text = part.trim().replace(/^(?:(?:public|private|protected|readonly|override)\s+)+/, '');
  if (text.startsWith('{') || text.startsWith('[')) {
    const close = closing(text, 0);
    const inner = splitTop(text.slice(1, close < 0 ? undefined : close))
      .map((each) =>
        each
          .trim()
          .split(/\s*[:=]/)[0]!
          .trim(),
      )
      .filter(Boolean);
    return text[0] === '{' ? `{ ${inner.join(', ')} }` : `[${inner.join(', ')}]`;
  }
  const match = /^(\.\.\.|\*\*|\*)?\s*([\p{L}_$][\p{L}\p{N}_$]*)(\?)?/u.exec(text);
  return match ? `${match[1] ?? ''}${match[2]}${match[3] ?? ''}` : undefined;
}

/** The room for one of several texts. */
export interface Share {
  /** Which of the texts it is. */
  at: number;
  room: number;
  /** The length of the text. Whoever makes it shorter writes the new length here. */
  used: number;
}

/**
 * Shares the room among texts of these lengths, the shortest first. What one leaves over goes to the
 * longer ones, so that a short function beside a long one does not cost the reader another call.
 */
export function* shareRoom(lengths: readonly number[], room: number): Generator<Share, void> {
  let left = room;
  const shortestFirst = lengths.map((_, at) => at).sort((a, b) => lengths[a]! - lengths[b]!);
  for (const [turn, at] of shortestFirst.entries()) {
    const share = { at, room: Math.floor(left / (lengths.length - turn)), used: lengths[at]! };
    yield share;
    // > A long class can come back as a short list, so only now is it known what is left.
    left -= share.used;
  }
}

export const linesIn = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** The blocks that a name means: `save`, `Order.save`, or the name of a test. */
export function blocksNamed({ blocks }: Code, name: string): Block[] {
  const whole = blocks.filter(({ path }) => path === name);
  return whole.length > 0 ? whole : blocks.filter(({ path }) => path.endsWith(`.${name}`));
}

const isLandmark = ({ kind, start, end }: Block) =>
  kind !== 'field' && (kind !== 'value' || end - start + 1 >= LONG_VALUE);

/** Each landmark with the number of landmarks around it. */
function nested(
  blocks: readonly Block[],
  shown: (block: Block) => boolean = isLandmark,
): { block: Block; depth: number }[] {
  const around: Block[] = [];
  return blocks.filter(shown).map((block) => {
    while (around.length > 0 && around.at(-1)!.end < block.start) around.pop();
    const depth = around.length;
    around.push(block);
    return { block, depth };
  });
}

/**
 * One line for each class, function, type and long value, and one for all short constants. Deep ones
 * go first when it gets long.
 */
export function outlineOf({ file, text, code }: CodeFile, most: number, match?: string): string {
  const wanted = match?.toLowerCase();
  // > A search finds the small ones too, as it does in a folder.
  const all = nested(code.blocks, wanted ? () => true : isLandmark);
  const rest = wanted ? [] : [...constantsOf(code), ...passedOn(file, code)];
  const entries = wanted
    ? all.filter(({ block }) => `${block.path} ${block.signature}`.toLowerCase().includes(wanted))
    : all;
  const size = `${plural(linesIn(text), 'line')}, ${plural(text.length, 'character')}`;
  const head = `${file}: ${size}.${code.read === 'lines' ? ' Read by its lines, without a parser.' : ''}`;
  if (entries.length === 0 && rest.length === 0)
    return `${head}\n${match ? `Nothing it declares contains "${match}".` : 'It declares no class or function.'}`;
  const shown = (depth: number, small = false) => {
    const kept = entries.filter((entry) => entry.depth <= depth);
    const lines = kept.map(
      (entry) =>
        `${'  '.repeat(wanted ? 0 : entry.depth)}${spanOf(entry.block)} ${titleOf(entry.block)}`,
    );
    const left = entries.length - kept.length;
    return [
      head,
      ...lines,
      ...(small || rest.length === 0 ? rest : ['Short constants and re-exports are left out.']),
      ...(left > 0 ? [`${plural(left, 'inner declaration')} left out.`] : []),
    ];
  };
  const deepest = Math.max(0, ...entries.map(({ depth }) => depth));
  let lines = shown(deepest, true);
  for (let depth = deepest; depth >= 0 && lengthOf(lines) > most; depth--) lines = shown(depth);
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

/** Names up to this many characters tell which other files a folder holds. */
const OTHERS = 300;

/** Which files a folder holds. The answer says so, because agents listed them again when it did not. */
function filesOf(
  folder: string,
  files: readonly CodeFile[],
  others: readonly string[] | undefined,
): string {
  const lines = plural(
    files.reduce((sum, { text }) => sum + linesIn(text), 0),
    'line',
  );
  if (others?.length === 0)
    return `${folder}: ${plural(files.length, 'file')}, ${lines}. All hold code, and Git knows no others here.`;
  const head = `${folder}: ${plural(files.length, 'file')} with code, ${lines}.`;
  if (others === undefined) return head;
  // > The files of the folder itself come before those of the folders in it.
  const depth = (file: string) => file.split('/').length;
  const names = others.toSorted((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
  let length = 0;
  const end = names.findIndex((name) => (length += name.length + 2) > OTHERS);
  const kept = end < 0 ? names.length : Math.max(1, end);
  const more = names.length > kept ? ` and ${names.length - kept} more` : '';
  return `${head} ${plural(others.length, 'other file')}: ${names.slice(0, kept).join(', ')}${more}.`;
}

/**
 * What each code file of a folder declares. Details go first when it gets long, and tests before code.
 * @param others The files without code, when they are known.
 */
export function treeOf(
  folder: string,
  files: readonly CodeFile[],
  most: number,
  others?: readonly string[],
): string {
  const head = filesOf(folder, files, others);
  const tests = files.filter(({ file, text }) => isTest(file, text));
  const folded = tests.length < files.length && tests.length > 0;
  const written = folded ? files.filter(({ file, text }) => !isTest(file, text)) : files;
  const guessed = files.filter(({ code }) => code.read === 'lines').length;
  const guess =
    guessed > 0 ? ` ${plural(guessed, 'file')} had no parser and may declare more.` : '';
  const left = (folded ? ` ${plural(tests.length, 'file')} with tests left out.` : '') + guess;
  const smaller = 'Name a smaller folder to see';
  // > Agents searched again for exports when the answer did not say that it has them all.
  const whole = [
    'Their top-level classes with methods, functions, types and constants are all listed, with lines.',
    ...(files.some(({ code }) => code.blocks.some(({ inner }) => inner))
      ? [
          'What is not exported, or private, is marked, and short constants of that kind are only counted.',
        ]
      : []),
  ].join(' ');
  // > Agents that had the list still searched for the lines of methods, which show what they take.
  const callable = files.some(
    ({ code }) =>
      code.read === 'parsed' &&
      code.blocks.some(({ kind, inner }) => kind === 'function' && !inner),
  );
  const signed = callable
    ? `${whole} Functions and methods that other files can call come with the names of their parameters.`
    : whole;
  const views: [shown: readonly CodeFile[], note: string, view: (file: CodeFile) => string[]][] = [
    [files, `${signed}${guess}`, (file) => fileTree(folder, file, 'signatures')],
    [written, `${signed}${left}`, (file) => fileTree(folder, file, 'signatures')],
    [files, `${whole}${guess}`, (file) => fileTree(folder, file, 'all')],
    [written, `${whole}${left}`, (file) => fileTree(folder, file, 'all')],
    [
      written,
      `Short constants and re-exports are left out. ${smaller} them.${left}`,
      (file) => fileTree(folder, file, 'members'),
    ],
    [
      written,
      `Methods are left out. So are short constants and re-exports. ${smaller} them.${left}`,
      (file) => fileTree(folder, file, 'names'),
    ],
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

const isOuter = ({ blocks }: Code, block: Block) =>
  block.kind !== 'test' &&
  block.path === block.name &&
  !blocks.some((each) => each !== block && each.start < block.start && each.end >= block.end);
const isTop = (code: Code, block: Block) => isLandmark(block) && isOuter(code, block);

/**
 * The constants that are no landmark. An exported one has its name, because agents opened the file
 * when a search found one that the list did not have.
 */
function constantsOf(code: Code): string[] {
  const short = code.blocks.filter(
    (block) => block.kind === 'value' && !isLandmark(block) && isOuter(code, block),
  );
  const open = short.filter(({ inner }) => !inner);
  const closed = short.length - open.length;
  const parts = [
    open.map(({ name, start }) => `${name} ${start}`).join(', '),
    closed > 0 ? `${closed} not exported` : '',
  ].filter(Boolean);
  return parts.length > 0 ? [`short constants ${parts.join('; ')}`] : [];
}

/**
 * What a file passes on from other files, and the other names of its own exports. Every import of a
 * Python file can be used from outside, so only those count that a package takes from its own files.
 */
function passedOn(name: string, { imports, renames }: Code): string[] {
  const file = name.replaceAll('\\', '/');
  const folders = file.split('/').slice(0, -1);
  const isOwn = (module: string) =>
    module.startsWith('.') || folders.includes(module.split('.')[0]!);
  const python = /\.pyi?$/.test(file);
  const isPackage = /(?:^|\/)__init__\.pyi?$/.test(file);
  const modules = new Map<string, Set<string>>();
  for (const { local, module, exported } of imports) {
    // > `import a.b` only makes a module known, and passes on no name of it.
    if (!exported || (python && !(isPackage && isOwn(module) && local !== module))) continue;
    modules.set(module, (modules.get(module) ?? new Set()).add(local));
  }
  const parts = [...modules].map(([module, names]) => `${[...names].join(', ')} from ${module}`);
  const others = renames.map(({ name, as }) => `${name} as ${as}`);
  return [
    ...(parts.length > 0 ? [`re-exports ${parts.join('; ')}`] : []),
    ...(others.length > 0 ? [`exports ${others.join(', ')}`] : []),
  ];
}

/** @param detail `members` leaves out short constants and re-exports, and `names` also methods. */
function fileTree(
  folder: string,
  { file, text, code }: CodeFile,
  detail: 'signatures' | 'all' | 'members' | 'names',
): string[] {
  const top = code.blocks.filter((block) => isTop(code, block));
  const tests = code.blocks.filter(({ kind }) => kind === 'test').length;
  const python = /\.pyi?$/.test(file);
  const named = ({ name }: Block) => name;
  // > Only what other files can call, so that the list grows by as little as possible.
  const callable = (block: Block) =>
    detail === 'signatures' && code.read === 'parsed'
      ? `${block.name}${parametersOf(block, python)}`
      : block.name;
  const listed = (title: string, own: readonly Block[], show = named) =>
    own.length > 0
      ? [`  ${title} ${own.map((block) => `${show(block)} ${spanOf(block)}`).join(', ')}`]
      : [];
  const open = (kind: Block['kind']) => top.filter((block) => block.kind === kind && !block.inner);
  const starts = (own: readonly Block[], show = named) =>
    own.map((block) => `${show(block)} ${block.start}`).join(', ');
  const classes = top
    .filter(({ kind }) => kind === 'class')
    .map((block) => {
      const own = code.blocks.filter(
        ({ path, name, kind }) => kind === 'function' && path === `${block.path}.${name}`,
      );
      const bases = block.bases.length > 0 ? ` (${block.bases.join(', ')})` : '';
      const closed = own.filter(({ inner }) => inner);
      const parts = [
        starts(
          own.filter(({ inner }) => !inner),
          block.inner ? named : callable,
        ),
        closed.length > 0 ? `private ${starts(closed)}` : '',
      ].filter(Boolean);
      return (
        `  class ${block.name}${bases} ${spanOf(block)}${block.inner ? ' (not exported)' : ''}` +
        (detail !== 'names' && parts.length > 0 ? `: ${parts.join('; ')}` : '')
      );
    });
  return [
    `${file} ${plural(linesIn(text), 'line')}`,
    ...classes,
    ...listed('functions', open('function'), callable),
    ...listed('types', open('type')),
    ...listed('values', open('value')),
    ...(detail === 'all' || detail === 'signatures'
      ? [...constantsOf(code), ...passedOn(`${folder}/${file}`, code)].map((line) => `  ${line}`)
      : []),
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
  // > A first line longer than the room is cut too, so one minified line cannot fill the answer.
  if (end === 0) {
    const room = Math.max(200, most - head.length - 80);
    const after = lines.length > 1 ? `, and lines ${start + 1}-${start + lines.length - 1}` : '';
    return [
      head,
      `${lines[0]!.slice(0, room)} [cut]`,
      `The rest of line ${start}${after} is not shown.`,
    ].join('\n');
  }
  const kept = end;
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
