/** Shows code in short: the declarations of a file or a folder, or one of them with its lines. */
import path from 'node:path';
import { blockAt, oneLine, type Block, type Code } from './code.js';
import { checkExports } from './exports.js';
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

/** Kept free for the line that says what is left out. */
const NOTE = 80;
/** Kept free for the head of a block and that line. */
const HEAD_AND_NOTE = 200;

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
 * Changed files are shared out by `divideRoom` in `src/files/changed-file.ts`, which leaves out what
 * would become too short to help.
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

/** The path of a file in a folder that an agent named, for its next call. */
export function pathIn(folder: string, file: string): string {
  const named = folder.replaceAll('\\', '/');
  // > `join` makes one slash of the two that start the name of a Windows share.
  return (/^\/\/[^/]/.test(named) ? '/' : '') + path.posix.join(named, file);
}

/**
 * What each code file of a folder declares. Details go first when it gets long, and tests before code.
 * @param others The files without code, when they are known.
 * @param checkout What the next call has to name too, to look at the same folder.
 */
export function treeOf(
  folder: string,
  files: readonly CodeFile[],
  most: number,
  others?: readonly string[],
  checkout?: string,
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
    'Their top-level classes with their named methods, functions, types and constants are all listed, with lines.',
    ...(files.some(({ code }) => code.exports) &&
    files.some(({ code }) => !code.exports && code.blocks.some((block) => isTop(code, block)))
      ? ['The word `exported` stands only in files that use `export`.']
      : []),
  ].join(' ');
  const longest = written.reduce((a, b) => (b.text.length > a.text.length ? b : a), written[0]!);
  const next = {
    file: pathIn(folder, longest.file),
    mode: 'structure',
    ...(checkout === undefined ? {} : { checkout }),
  };
  const bare = `Signatures and fields are left out. For those of one file, call file_inspect again, such as with \`${JSON.stringify(next)}\`.`;
  type View = [
    shown: readonly CodeFile[],
    note: string,
    view: (file: CodeFile) => string[],
    end?: (shown: readonly CodeFile[]) => string[],
  ];
  const ends = (shown: readonly CodeFile[]) => [...explained(shown), ...checked(shown)];
  const views: View[] = [
    [files, `${whole}${guess}`, (file) => fileTree(folder, file, 'signatures'), ends],
    [written, `${whole}${left}`, (file) => fileTree(folder, file, 'signatures'), ends],
    [files, `${whole} ${bare}${guess}`, (file) => fileTree(folder, file, 'all'), checked],
    [written, `${whole} ${bare}${left}`, (file) => fileTree(folder, file, 'all'), checked],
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
    ...[8, 5, 3].map((most): View => [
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
  for (const [shown, note, view, end] of views) {
    const lines = [`${head} ${note}`, ...shown.flatMap(view), ...(end?.(shown) ?? [])];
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

const isMemberOf = (block: Block, { path, name }: Block) => path === `${block.path}.${name}`;
/**
 * `get total()`, `static make()`, `@property def total(self)` and `stir = () => …`, which agents searched
 * for beside the list.
 */
const special =
  /^(?:(?:public|override|abstract|async|readonly|declare|accessor)\s+)*(?:static|get|set)\s|(?:^|\s)@(?:(?:\w+\.)?(?:cached_)?property|(?:\w+\.)?staticmethod|\w+\.(?:getter|setter|deleter))(?=\s|$)/;
/** Whether a member holds its function in a field, as in `stir = () => …` or `taste: (x: number) => void = …`. */
const isHeld = ({ signature }: Block): boolean => {
  // > Brackets hide the `=` of a default value, `<T = string>` included, but not the `=` of a field after its type.
  let depth = 0;
  for (let at = 0; at < signature.length; at++) {
    const char = signature[at]!;
    if ('([{<'.includes(char)) depth++;
    else if (char === '>' && signature[at - 1] === '=') continue;
    else if (')]}>'.includes(char)) depth--;
    else if (char === '=' && depth === 0 && signature[at + 1] !== '>') return true;
  }
  return false;
};
/**
 * Whether other code can use a member. Python has no `export`, so a name with `_` is private there by
 * convention.
 */
const isPublic = ({ exports }: Code, { inner, name }: Block) =>
  !inner && (exports !== undefined || !name.startsWith('_'));

/** Which members of a class the list has, and which it leaves out. */
function explained(files: readonly CodeFile[]): string[] {
  const parsed = files.filter(({ code }) => code.read === 'parsed');
  const members = parsed.flatMap(({ code }) =>
    code.blocks
      .filter((block) => block.kind === 'class' && isTop(code, block))
      .flatMap((block) => code.blocks.filter((each) => isMemberOf(block, each)))
      .map((each) => ({ each, open: isPublic(code, each) })),
  );
  const methods = members
    .filter(({ each, open }) => each.kind === 'function' && open)
    .map(({ each }) => each);
  const some = methods.some((each) => special.test(each.signature) || isHeld(each));
  const hidden = members.some(({ each, open }) => each.kind === 'field' && !open);
  const inferred = parsed.some(({ code }) =>
    code.blocks.some(
      (each) => each.inferred && !each.inner && (isTop(code, each) || methods.includes(each)),
    ),
  );
  return [
    [
      ...(methods.length > 0
        ? [
            `Public methods include getters, setters, \`static\` ones and properties that hold a function${some ? '' : ', but these classes have none of those'}.`,
          ]
        : []),
      ...(hidden ? ['Private and protected fields are left out.'] : []),
      ...(inferred ? [`\`${INFERRED}\` stands where TypeScript code names no return type.`] : []),
    ].join(' '),
  ].filter(Boolean);
}

/** So many places at most that a check did not find in the list. */
const MOST_MISSING = 5;

/**
 * What a search for `export` finds beside the list. It says only what was compared, because a mere
 * promise that the list is complete would hide a mistake of the parser.
 */
function checked(files: readonly CodeFile[]): string[] {
  let count = 0;
  const missing: string[] = [];
  for (const { file, text, code } of files) {
    if (code.exports === undefined) continue;
    const found = checkExports(text, code);
    count += found.count;
    missing.push(...found.missing.map((line) => `${file}:${line}`));
  }
  if (count === 0) return [];
  // > Without a parser, nobody knows what such a file exports, and its lines are not in the count.
  const skipped = files.filter(
    ({ text, code }) => code.read === 'lines' && /^export(?=[\s{*=])/m.test(text),
  );
  const others = skipped.length > MOST_MISSING ? ` and ${skipped.length - MOST_MISSING} more` : '';
  const unread =
    skipped.length > 0
      ? ` Not checked, because no parser read them: ${skipped
          .slice(0, MOST_MISSING)
          .map(({ file }) => file)
          .join(', ')}${others}.`
      : '';
  const lines = `${plural(count, 'line')} that ${count === 1 ? 'begins' : 'begin'} with \`export\``;
  if (missing.length === 0)
    return [
      `Checked against the text: the list covers ${count === 1 ? 'the' : 'all'} ${lines}.${unread}`,
    ];
  const more = missing.length > MOST_MISSING ? ` and ${missing.length - MOST_MISSING} more` : '';
  return [
    `Checked against the text: of ${lines}, the list does not cover ${missing.length}, which may stand inside a longer text or be a rare form: ${missing.slice(0, MOST_MISSING).join(', ')}${more}.${unread}`,
  ];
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
  return [
    ...(open.length > 0
      ? [
          `${code.exports ? 'exported ' : ''}short constants ${open.map(({ name, start }) => `${name} ${start}`).join(', ')}`,
        ]
      : []),
    ...(closed > 0 ? [`${plural(closed, 'short constant')} not exported`] : []),
  ];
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

/** Agents opened the file when a signature merely ended without a return type. */
const INFERRED = '(inferred)';
/** A return type from which the reader knows that a function is async or a generator. */
const saysHow = /\)\s*:\s*(?:Promise|Async|Iter|Generator)/;
/** A text in quotes, or a space or comma that is left where a signature had several lines. */
const looseEnds = /(["'`])(?:\\.|(?!\1).)*\1|([([]) |,? ([)\]])|,(?= \})/g;

/** A signature without the words that its heading says already. */
function shortSignature({ name, signature, overloads, inferred }: Block): string {
  const short = signature
    .replace(/^(?:(?:export|default|declare|public)\s+)+/, '')
    // > In C, `const` belongs to the type, as in `const char *name()`.
    .replace(/^(?:const|let|var)\s+(?=[\p{L}\p{N}_$]+\s*(?:=|:(?!:)))/u, '')
    .replace(/^(async\s+)?(?:function|def)\b\s*(\*?)\s*/, '$1$2')
    // > `x => x` and `(x) => ({ … })` end before the body.
    .replace(/([\p{L}\p{N}_$]+)\s*=>[\s(]*$/u, (all, last: string, at: number, whole: string) =>
      /(?:^|=\s*|\basync\s+)$/.test(whole.slice(0, at)) ? `(${last})` : all,
    )
    .replace(/\s*(?:=>[\s(]*|:)$/, '')
    .replace(looseEnds, (all, quote?: string, open?: string, close?: string) =>
      quote ? all : (open ?? close ?? ''),
    );
  const [, how = '', rest = ''] = /^((?:async\s+)?\*?)(.*)$/.exec(short)!;
  const named = `${saysHow.test(rest) ? '' : how}${/^[(<]/.test(rest) ? name : ''}${rest}`;
  // > A language without a parser is read by its lines, so the rest stands on the next one.
  const cut = /[(,]$/.test(named) ? ' ...' : '';
  const returns = inferred && !cut ? `: ${INFERRED}` : '';
  return `${named}${cut}${returns}${overloads ? ` (+${plural(overloads, 'overload')})` : ''}`;
}

/**
 * What a file declares.
 * @param detail `all` leaves out signatures, `members` also short constants and re-exports, and
 * `names` also methods.
 */
function fileTree(
  folder: string,
  { file, text, code }: CodeFile,
  detail: 'signatures' | 'all' | 'members' | 'names',
): string[] {
  const top = code.blocks.filter((block) => isTop(code, block));
  const tests = code.blocks.filter(({ kind }) => kind === 'test').length;
  // > Agents searched again for `export` when the list named only what is not exported.
  const shared = code.exports ? 'exported ' : '';
  const signed = detail === 'signatures';
  const listed = (title: string, own: readonly Block[]) =>
    own.length > 0
      ? [`  ${title} ${own.map((block) => `${block.name} ${spanOf(block)}`).join(', ')}`]
      : [];
  const open = (kind: Block['kind']) => top.filter((block) => block.kind === kind && !block.inner);
  const starts = (own: readonly Block[]) =>
    own.map(({ name, start }) => `${name} ${start}`).join(', ');
  const classes = top
    .filter(({ kind }) => kind === 'class')
    .flatMap((block) => {
      const own = code.blocks.filter((each) => each.kind === 'function' && isMemberOf(block, each));
      const bases = block.bases.length > 0 ? ` (${block.bases.join(', ')})` : '';
      const free = own.filter(({ inner }) => !inner);
      const closed = own.filter(({ inner }) => inner);
      const isProtected = ({ signature }: Block) => /^(?:\w+\s+)*?protected\b/.test(signature);
      const kept = [
        ['protected', closed.filter(isProtected)],
        ['private', closed.filter((each) => !isProtected(each))],
      ].flatMap(([word, each]) =>
        each!.length > 0 ? [`${word}: ${starts(each as Block[])}`] : [],
      );
      const title = `${block.inner ? '' : shared}class ${block.name}${bases} ${spanOf(block)}${block.inner ? ' (not exported)' : ''}`;
      const word = code.exports === undefined ? 'method' : 'public method';
      const count = free.length > 0 ? plural(free.length, word) : `no ${word}s`;
      const fields = code.blocks.filter(
        (each) => each.kind === 'field' && isPublic(code, each) && isMemberOf(block, each),
      );
      const data = code.exports === undefined ? 'field' : 'public field';
      // > Only TypeScript makes a class declare its fields. Elsewhere it can have more.
      const held =
        fields.length > 0 ? `, ${plural(fields.length, data)}` : code.typed ? `, no ${data}s` : '';
      if (detail === 'names') return [`  ${title}`];
      if (signed)
        return [
          `  ${title}, ${count}${held}`,
          ...free.map((each) => `    ${each.start} ${shortSignature(each)}`),
          ...(fields.length > 0
            ? [
                `    fields: ${fields.map((each) => `${/^(?:\w+\s+)*?static\s(?!\s*[=:;?!(])/.test(each.signature) ? 'static ' : ''}${each.name} ${each.start}`).join(', ')}`,
              ]
            : []),
          ...kept.map((line) => `    ${line}`),
        ];
      const parts = [starts(free), ...kept].filter(Boolean);
      return [`  ${title}${parts.length > 0 ? `: ${parts.join('; ')}` : ''}`];
    });
  const functions = open('function');
  return [
    `${file} ${plural(linesIn(text), 'line')}`,
    ...classes,
    ...(signed && functions.length > 0
      ? [
          `  ${shared}functions`,
          ...functions.map((block) => `    ${spanOf(block)} ${shortSignature(block)}`),
        ]
      : listed(`${shared}functions`, functions)),
    ...listed(`${shared}types`, open('type')),
    ...listed(`${shared}values`, open('value')),
    ...(signed || detail === 'all'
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
  let length = head.length + NOTE;
  const end = lines.findIndex((line) => (length += line.length + 1) > most);
  if (end < 0) return [head, ...lines].join('\n');
  // > A first line longer than the room is cut too, so one minified line cannot fill the answer.
  if (end === 0) {
    const others = { start: start + 1, end: start + lines.length - 1 };
    const word = lines.length === 2 ? 'line' : 'lines';
    const after = lines.length > 1 ? `, and ${word} ${spanOf(others)}` : '';
    const note = `The rest of line ${start}${after} is not shown.`;
    const room = Math.max(0, most - lengthOf([head, ' [cut]', note]));
    const first = lines[0]!;
    // > The notes are mostly shorter than what was kept free for them, so the line can fit after all.
    if (first.length <= room)
      return [
        head,
        first,
        ...(lines.length > 1 ? [`The rest, ${word} ${spanOf(others)}, is not shown.`] : []),
      ].join('\n');
    return [head, `${first.slice(0, room)} [cut]`, note].join('\n');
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
  const fits =
    block && lengthOf(numbered(file.text, block.start, block.end)) + HEAD_AND_NOTE <= most;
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
