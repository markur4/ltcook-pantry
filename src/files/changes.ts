/** Shows what differs between two states in Git. A change in code comes with its whole function. */
import { languageOf, readCode } from '../code/code.js';
import { plural, spanOf } from '../code/outline.js';
import { holdsSecrets, isGenerated, isTest, pathFilter } from '../code/repository.js';
import { isDocument } from '../code-trace/pieces.js';
import { withPaths, type Comparison, type GitReader } from './revision.js';
import { regionsOf, type Region } from './search.js';
import { MEGABYTE, Refusal } from './source.js';

/** A larger file was hardly written by hand. Only its changed lines are read, and only on request. */
const LARGEST = 512 * 1024;
/** All lines of so many files are read. The others are only listed. */
const MOST_FILES = 100;
const MOST_COMMITS = 300;
/** So many unchanged lines around a change. */
const NEAR = 3;
/** A longer function is shown only near its changes. */
const WHOLE = 6_000;
/** An unchanged line is cut here. */
const WIDEST = 300;
/** A file that gets less room than this is only named. */
const LEAST = 600;
const MOST_NAMES = 12;
/** What an answer says about the lines that it leaves out. */
const ROOM_FOR_HINTS = 2_000;
/** More lines than any file has, so that Git prints a file from its first line to its last. */
const ALL_LINES = 100_000_000;

/** A line of the new version, or one that is gone and stood before `line`. */
interface Row {
  mark: '|' | '+' | '-';
  text: string;
  line: number;
  /** Whether lines are missing before it. */
  isFirst: boolean;
}

interface Listed {
  path: string;
  /** Its path before it was renamed. */
  from?: string;
  added: number;
  removed: number;
  /** What the numbers do not say, such as `new`. */
  notes: string[];
  /** Why its lines are not shown. */
  closed?: 'deleted' | 'binary' | 'secret' | 'generated' | 'more';
  /** The object in Git of the new version. Empty for a file that Git has not stored. */
  id: string;
  /** The lines of a file that Git does not know. */
  rows?: Row[];
}

export interface ChangeOptions {
  /** So many characters. */
  most: number;
  /** Globs that choose the files. */
  paths?: readonly string[] | undefined;
  /** Only the commits and the files with the names of what changed in them. */
  isShape?: boolean;
  /** What a call of another tool has to name too, to look at the same checkout. */
  checkout?: string | undefined;
}

export async function readChanges(
  git: GitReader,
  comparison: Comparison,
  { most, paths, isShape = false, checkout }: ChangeOptions,
): Promise<string> {
  const { name, from, to, lines } = comparison;
  const allows = [pathFilter(comparison.paths), pathFilter(paths)];
  const states = to === undefined ? [from] : [from, to];
  const [all, state] = await Promise.all([listed(git, states), stateOf(git, to)]);
  if (to === undefined) {
    all.push(...(await newFiles(git, state.untracked)));
    for (const file of all)
      if (state.conflicts.includes(file.path)) file.notes.push('in a merge conflict');
  }
  const files = all
    .filter(({ path, from }) =>
      allows.every((allow) => allow(path) || (from !== undefined && allow(from))),
    )
    .sort((a, b) => rankOf(a.path) - rankOf(b.path));
  const isFiltered = files.length < all.length;

  const own = comparison.paths.map((path) => path + (lines ? `:${spanOf(lines)}` : ''));
  const which = [...own, ...(paths ?? [])].join(', ');
  const { directory } = (await git.root())!;
  const title = `${name}${which && ` in ${which}`}, checkout ${directory} (${state.branch}): ${comparison.about}.`;
  const notes = notesOn(comparison, state);
  if (files.length === 0)
    return [title, `Nothing changed${isFiltered ? ' in these paths' : ''}.`, ...notes].join('\n');

  const commits = await commitsOf(git, comparison, isFiltered ? files : undefined);
  const changed = await read(git, comparison, files);
  const sum = (of: 'added' | 'removed') => files.reduce((all, file) => all + file[of], 0);
  const counts = [
    ...(to === undefined ? [] : [plural(commits.length, 'commit')]),
    ...[plural(files.length, 'file'), `+${sum('added')} -${sum('removed')}`],
  ].join(', ');
  const log = commitText(commits, Math.floor(most / 4));
  const list = fileList(files, isShape ? changed : new Map(), Math.floor(most / 4));
  const head = [
    [`${title} ${counts}.`, ...notes].join('\n'),
    ...(log.text ? [`Commits, the newest first\n${log.text}`] : []),
    `Files\n${list.text}`,
  ];
  const named = (path: string) => JSON.stringify(withPaths(comparison, path));
  if (isShape) {
    const hint = `Leave out the mode to see the changed lines, or name one file, as in ${named(files[0]!.path)}.`;
    return [...head, hint].join('\n\n');
  }

  const closed = closedText(files, named, from);
  const shown = linesOf(
    [...changed.values()],
    named,
    most - [...head, ...closed].join('\n\n').length - ROOM_FOR_HINTS,
  );
  const isComplete =
    [log, list, shown].every(({ isWhole }) => isWhole) &&
    lines === undefined &&
    !files.some(({ closed }) => closed === 'more');
  const but = closed.length > 0 ? 'Apart from the files that are only listed, this' : 'This';
  const others = to === undefined ? '`git status` and `git diff`' : '`git log` and `git diff`';
  const names = [...changed.values()].flatMap((file) => file.declared());
  const trace = { names: [...new Set(names)].slice(0, 8), ...(checkout ? { checkout } : {}) };
  const isHere = to === undefined || to === state.head;
  return [
    ...head,
    ...shown.parts,
    ...closed,
    ...(isComplete ? [`${but} is complete. ${others} have nothing to add.`] : []),
    // > The tool reads the files as they lie on the disk.
    ...(names.length > 0 && isHere
      ? [`To see who uses what changed: code_trace ${JSON.stringify(trace)}`]
      : []),
  ].join('\n\n');
}

/** What a reader could misunderstand about a comparison. */
function notesOn({ to, note }: Comparison, { uncommitted }: State): string[] {
  const isOpen = to !== undefined && uncommitted.length > 0;
  const which = `${plural(uncommitted.length, 'file')} with changes that are not committed (${firstOf(uncommitted, 5)})`;
  return [
    ...(note ? [note] : []),
    ...(isOpen ? [`Not part of this: ${which}. Name "changes" for them.`] : []),
  ];
}

/** The changed lines of the files, as far as there is room. */
function linesOf(
  files: readonly ChangedFile[],
  named: (path: string) => string,
  room: number,
): { parts: string[]; isWhole: boolean } {
  const { shown, left } = fitted(files, room);
  let isWhole = left.length === 0;
  const parts = shown.map(({ file, limit }) => {
    const { text, rest } = file.text(limit);
    const head = `--- ${titleOf(file.about)}\n${text}`;
    if (rest === undefined) return head;
    isWhole = false;
    const next = named(`${file.about.path}:${rest}-${file.last}`);
    return `${head}\nThe rest, from line ${rest} on, is not shown. Read on with ${next}.`;
  });
  if (parts.length > 0)
    parts.unshift(
      'A line with + is new, and one with - is gone. The numbers are those of the new version.',
    );
  if (left.length > 0) {
    const next = left.slice(0, MOST_NAMES);
    parts.push(
      [
        `Not shown, because the answer is full. One more call reads them: ${named(next.map(({ about }) => about.path).join(','))}`,
        ...next.map((file) => titleOf(file.about, file.names(), 4)),
        ...(left.length > next.length ? [`${left.length - next.length} more`] : []),
      ].join('\n'),
    );
  }
  return { parts, isWhole };
}

/** Code comes first, because documents and tests explain it. */
function rankOf(path: string): number {
  if (isTest(path)) return 2;
  const isData = /\.(?:json[lc5]?|ndjson|ya?ml|toml|xml|csv|lock|svg|ini|cfg|patch|diff)$/i.test(
    path,
  );
  return isDocument(path) || isData ? 1 : 0;
}

const firstOf = (names: readonly string[], most: number) =>
  names.slice(0, most).join(', ') + (names.length > most ? ` and ${names.length - most} more` : '');

const diff = (...args: string[]) => [
  ...['diff', '-M', '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative'],
  ...['--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', ...args],
];

/** Every file that differs, with the numbers of its lines. */
async function listed(git: GitReader, states: readonly string[]): Promise<Listed[]> {
  const output = await git.git(diff('--raw', '--numstat', '-z', '--no-abbrev', ...states, '--'), {
    maxOutput: 32 * MEGABYTE,
  });
  const fields = output.split('\0');
  const files = new Map<string, Listed>();
  let at = 0;
  while (fields[at]?.startsWith(':')) {
    const [oldMode, mode, , id, status] = fields[at++]!.slice(1).split(' ') as string[];
    const first = fields[at++]!;
    const isMoved = /^[RC]/.test(status!);
    const path = isMoved ? fields[at++]! : first;
    const known = files.get(path);
    const notes = [
      ...(known?.notes ?? []),
      ...(status === 'A' ? ['new'] : status === 'D' ? ['deleted'] : []),
      ...(isMoved ? [`${status![0] === 'C' ? 'copied from' : 'was'} ${first}`] : []),
      ...(status === 'T' ? ['another kind of file'] : modeNote(oldMode!, mode!)),
      ...([oldMode, mode].includes('160000') ? ['submodule'] : []),
    ];
    files.set(path, {
      ...{ path, added: 0, removed: 0, notes, id: /^0+$/.test(id!) ? '' : id! },
      ...(isMoved ? { from: first } : {}),
      ...(status === 'D' ? { closed: 'deleted' as const } : {}),
    });
  }
  while (fields[at]) {
    const [added, removed, ...rest] = fields[at++]!.split('\t');
    const path = rest.join('\t');
    const moved = path ? undefined : [fields[at++], fields[at++]];
    const file = files.get(moved?.[1] ?? path);
    if (!file) continue;
    if (added === '-') {
      file.notes.push('binary');
      file.closed ??= 'binary';
    } else {
      file.added = Number(added);
      file.removed = Number(removed);
    }
  }
  return [...files.values()];
}

function modeNote(before: string, after: string): string[] {
  const isFile = (mode: string) => /^100/.test(mode);
  if (before === after || !isFile(before) || !isFile(after)) return [];
  return [after === '100755' ? 'now executable' : 'no longer executable'];
}

/** The branch, and what is not committed in it. */
interface State {
  branch: string;
  head?: string;
  /** Only when the comparison ends with the commit that is checked out. */
  uncommitted: string[];
  untracked: string[];
  conflicts: string[];
}

async function stateOf(git: GitReader, to: string | undefined): Promise<State> {
  // > A folder of new files counts once, unless the new files themselves are to be shown.
  const untracked = `--untracked-files=${to === undefined ? 'all' : 'normal'}`;
  const args = ['status', '--porcelain=v1', '-z', '--branch', '--no-renames', untracked];
  const [status, [head]] = await Promise.all([
    git.git(args, { maxOutput: 32 * MEGABYTE }),
    git.objects(['HEAD^{commit}']),
  ]);
  const [first = '', ...entries] = status.split('\0').filter(Boolean);
  const branch = /^## (?:No commits yet on )?(.+?)(?:\.\.\.|$)/.exec(first)?.[1] ?? '';
  const isHere = to === undefined || to === head?.id;
  return {
    branch: /\(no branch\)/.test(branch) ? 'on no branch' : `on ${branch}`,
    ...(head ? { head: head.id } : {}),
    uncommitted: isHere ? entries.map((entry) => entry.slice(3)) : [],
    untracked: entries.filter((entry) => entry.startsWith('??')).map((entry) => entry.slice(3)),
    // > Git marks a conflict with a U, or with the same letter when both sides added or deleted.
    conflicts: entries
      .filter((entry) => /^(?:U|.U|AA|DD)/.test(entry))
      .map((entry) => entry.slice(3)),
  };
}

/** Files that Git does not know yet. `git diff` leaves them out, but they are a part of the work. */
async function newFiles(git: GitReader, paths: readonly string[]): Promise<Listed[]> {
  return Promise.all(
    paths.map(async (path, at): Promise<Listed> => {
      const file = { path, added: 0, removed: 0, notes: ['new, not added to Git'], id: '' };
      // > Git lists every new file, except in a folder that is a repository of its own.
      if (path.endsWith('/'))
        return { ...file, notes: ['a Git repository of its own, not added'], closed: 'binary' };
      if (at >= MOST_FILES) return { ...file, closed: 'more' };
      if (holdsSecrets(path)) return { ...file, closed: 'secret' };
      const rows = await newRows(git, path);
      if (typeof rows === 'string')
        return { ...file, notes: [...file.notes, rows], closed: 'binary' };
      return { ...file, added: rows.length, rows };
    }),
  );
}

/** Every line of a file that Git does not know, or why its lines are not shown. */
async function newRows(git: GitReader, path: string): Promise<Row[] | string> {
  const file = await git.onDisk(path);
  // > Its target can lie outside of the checkout, or be a file with secrets.
  if (await file.isLink()) return 'a link';
  try {
    if ((await file.size()) > LARGEST) return 'larger than 512 KiB';
    const { bytes } = await file.read(LARGEST);
    const lines = bytes.toString('utf8').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    return lines.map((text, at) => ({ mark: '+', text, line: at + 1, isFirst: at === 0 }));
  } catch (error) {
    if (error instanceof Refusal) return 'no text';
    throw error;
  }
}

interface Commit {
  title: string;
  body: string;
}

/** The commits of a comparison, or of some of its files. */
async function commitsOf(
  git: GitReader,
  { commits }: Comparison,
  files: readonly Listed[] | undefined,
): Promise<Commit[]> {
  if (commits.length === 0) return [];
  const paths = files?.flatMap(({ path, from }) => [path, ...(from ? [from] : [])]).slice(0, 500);
  if (paths?.length === 0) return [];
  const output = await git.git([
    ...['log', '-z', `--max-count=${MOST_COMMITS}`, '--no-show-signature', '--no-color'],
    ...['--format=%h %as %an: %s%n%b', ...commits, '--', ...(paths ?? [])],
  ]);
  return output
    .split('\0')
    .filter(Boolean)
    .map((text) => {
      const [title = '', ...body] = text.trimEnd().split('\n');
      return { title, body: body.join('\n').trim() };
    });
}

/** Every commit with its text, as far as there is room. The texts give way before the titles do. */
function commitText(commits: readonly Commit[], most: number): { text: string; isWhole: boolean } {
  let left = most;
  const fits = (text: string) => {
    if (text.length + 1 > left) return false;
    left -= text.length + 1;
    return true;
  };
  const beyond = commits.findIndex(({ title }, at) => !fits(title) && at > 0);
  const kept = beyond < 0 ? commits : commits.slice(0, beyond);
  const texts = kept.map(({ title, body }) => {
    const text = body.replace(/^(?=.)/gm, '    ');
    return !body ? title : fits(text) ? `${title}\n${text}` : undefined;
  });
  const lines = texts.map((text, at) => text ?? kept[at]!.title);
  const without = texts.filter((text) => text === undefined).length;
  if (without > 0)
    lines.push(
      `The text of ${plural(without, 'commit')} is left out. Name one by its number to read it.`,
    );
  const more = commits.length - kept.length;
  if (more > 0) lines.push(`${plural(more, 'older commit')} left out.`);
  const isWhole = without === 0 && more === 0 && commits.length < MOST_COMMITS;
  return { text: lines.join('\n'), isWhole };
}

const titleOf = (
  { path, added, removed, notes, closed }: Listed,
  names: readonly string[] = [],
  most = MOST_NAMES,
): string => {
  const counts = closed === 'binary' ? '' : ` +${added} -${removed}`;
  const what = names.length > 0 ? `: ${firstOf(names, most)}` : '';
  return `${path}${counts}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}${what}`;
};

function fileList(
  files: readonly Listed[],
  changed: ReadonlyMap<string, ChangedFile>,
  most: number,
): { text: string; isWhole: boolean } {
  const lines: string[] = [];
  let length = 0;
  for (const file of files) {
    const line = titleOf(file, changed.get(file.path)?.names());
    if ((length += line.length + 1) > most && lines.length > 0) break;
    lines.push(line);
  }
  const left = files.length - lines.length;
  if (left > 0) lines.push(`${plural(left, 'more file')}. Name a folder to see only its files.`);
  return { text: lines.join('\n'), isWhole: left === 0 };
}

/** Says once for all files of a kind why their lines are missing. */
function closedText(
  files: readonly Listed[],
  part: (path: string) => string,
  from: string,
): string[] {
  const of = (kind: Listed['closed']) =>
    files.filter(({ closed }) => closed === kind).map(({ path }) => path);
  const [deleted, generated, secret, more] = [
    of('deleted'),
    of('generated'),
    of('secret'),
    of('more'),
  ];
  return [
    ...(deleted.length > 0
      ? [
          `Deleted files are only listed. Read one as it was with "${from.slice(0, 9)}:${deleted[0]}".`,
        ]
      : []),
    ...(generated.length > 0
      ? [
          `Only listed, because a program probably wrote them: ${firstOf(generated, 10)}. To see the lines of one, name it, as in ${part(generated[0]!)}.`,
        ]
      : []),
    ...(secret.length > 0
      ? [`Only listed, because they may hold secrets: ${firstOf(secret, 10)}.`]
      : []),
    ...(more.length > 0
      ? [
          `Only listed, because there are so many: ${firstOf(more, 10)}. To see the lines of one, name it, as in ${part(more[0]!)}.`,
        ]
      : []),
  ];
}

/** Reads the lines of the files that can be shown, and marks the others. */
async function read(
  git: GitReader,
  { from, to, paths, lines }: Comparison,
  files: readonly Listed[],
): Promise<Map<string, ChangedFile>> {
  const states = to === undefined ? [from] : [from, to];
  const isAsked = ({ path }: Listed) => paths.includes(path);
  const open = files.filter((file) => {
    if (holdsSecrets(file.path) || (file.from && holdsSecrets(file.from))) file.closed = 'secret';
    else if (!file.closed && !isAsked(file) && isGenerated({ file: file.path, text: '' }))
      file.closed = 'generated';
    return !file.closed;
  });
  const stored = open.filter(({ rows }) => !rows);
  const sizes = await sizesOf(git, stored);
  const [whole, few]: [Listed[], Listed[]] = [[], []];
  for (const file of stored) {
    const isLarge = sizes.get(file)! > LARGEST;
    if (isLarge && !isAsked(file)) file.closed = 'generated';
    else if (whole.length + few.length >= MOST_FILES) file.closed = 'more';
    else (isLarge ? few : whole).push(file);
  }
  const rowsOf = async (some: readonly Listed[], near: number) => {
    if (some.length === 0) return [];
    const named = some.flatMap(({ path, from }) => [path, ...(from ? [from] : [])]);
    const args = diff('--patch', `--unified=${near}`, ...states, '--', ...named);
    return [...rowsIn(await git.git(args, { maxOutput: 100 * MEGABYTE }))];
  };
  const rows = new Map([...(await rowsOf(whole, ALL_LINES)), ...(await rowsOf(few, NEAR))]);
  const changed = new Map<string, ChangedFile>();
  for (const file of open) {
    const own = file.rows ?? rows.get(file.path);
    if (file.closed || !own?.length) continue;
    const text = own.flatMap(({ mark, text }) => (mark === '-' ? [] : [text])).join('\n');
    if (!isAsked(file) && isGenerated({ file: file.path, text })) file.closed = 'generated';
    else
      changed.set(
        file.path,
        new ChangedFile(file, own, few.includes(file) ? undefined : text, lines),
      );
  }
  return changed;
}

/** The sizes of the new versions, without reading them. */
async function sizesOf(git: GitReader, files: readonly Listed[]): Promise<Map<Listed, number>> {
  const stored = files.filter(({ id }) => id);
  const objects = await git.objects(stored.map(({ id }) => id));
  const sizes = new Map(stored.map((file, at) => [file, objects[at]?.size ?? 0]));
  for (const file of files)
    if (!file.id) sizes.set(file, await (await git.onDisk(file.path)).size().catch(() => 0));
  return sizes;
}

/** Reads the output of `git diff`: the lines of each file, by its path. */
function* rowsIn(output: string): Generator<[path: string, rows: Row[]]> {
  for (const piece of output.split(/^(?=diff --git )/m)) {
    const start = piece.search(/^@@ /m);
    if (start < 0) continue;
    const name = (of: string) =>
      new RegExp(`^${of} (.+?)\\t?$`, 'm').exec(piece.slice(0, start))?.[1];
    const named = name('\\+\\+\\+')!;
    const path = unquoted(named === '/dev/null' ? name('---')! : named).slice(2);
    const rows: Row[] = [];
    let line = 1;
    let isFirst = true;
    for (const text of piece.slice(start).split('\n')) {
      const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (hunk) {
        // > A hunk without new lines names the line before it.
        line = Number(hunk[1]) + (hunk[2] === '0' ? 1 : 0);
        isFirst = true;
        continue;
      }
      const mark = text[0] === ' ' ? '|' : text[0];
      if (mark !== '|' && mark !== '+' && mark !== '-') continue;
      rows.push({ mark, text: text.slice(1).replace(/\r$/, ''), line, isFirst });
      isFirst = false;
      if (mark !== '-') line++;
    }
    yield [path, rows];
  }
}

/** Git puts a name with a quote or a control character in quotes. */
function unquoted(name: string): string {
  if (!name.startsWith('"')) return name;
  try {
    return JSON.parse(name) as string;
  } catch {
    return name.slice(1, -1);
  }
}

/** Lines that changed together, with the functions or sections that hold them. */
interface Change {
  start: number;
  end: number;
  regions: readonly Region[];
}

/** One file with its changes. Only their closest lines are shown until `widen` adds more. */
class ChangedFile {
  private readonly changes: Change[] = [];
  /** The places in `rows` that are shown. */
  private readonly shown = new Set<number>();
  /** Where each line of the new version stands in `rows`. */
  private readonly places = new Map<number, number>();
  private readonly isCode: boolean = false;

  /** @param text The whole new version, if it was read. */
  constructor(
    readonly about: Listed,
    private readonly rows: readonly Row[],
    text: string | undefined,
    lines: Comparison['lines'],
  ) {
    const isChanged = ({ mark, line }: Row) =>
      mark !== '|' && (!lines || (line >= lines.start && line <= lines.end));
    rows.forEach((row, at) => {
      if (row.mark !== '-') this.places.set(row.line, at);
      if (!isChanged(row)) return;
      const last = this.changes.at(-1);
      if (last?.end === at - 1 && !row.isFirst) last.end = at;
      else this.changes.push({ start: at, end: at, regions: [] });
    });
    for (const { start, end } of this.changes)
      for (let at = Math.max(0, start - NEAR); at <= Math.min(rows.length - 1, end + NEAR); at++)
        if (rows[at]!.mark !== '-' || isChanged(rows[at]!)) this.shown.add(at);
    if (text === undefined) return;
    const code = languageOf(about.path, text.slice(0, 200)) && readCode(about.path, text);
    this.isCode = Boolean(code);
    const around = regionsOf({ file: about.path, code: code || undefined }, text.split('\n'));
    for (const change of this.changes) change.regions = this.regionsIn(change, around);
  }

  private regionsIn({ start, end }: Change, around: (line: number) => Region): Region[] {
    const regions: Region[] = [];
    const rows = this.rows.slice(start, end + 1);
    for (const { mark, line } of rows)
      if (mark === '+' && line > (regions.at(-1)?.end ?? 0)) regions.push(around(line));
    if (rows.some(({ mark }) => mark === '+')) return regions;
    // > Where lines are only gone, the function that held them is the one on both sides.
    const { line } = rows[0]!;
    return [line - 1, line]
      .filter((each) => this.places.has(each))
      .map(around)
      .filter((region) => region.start < line && region.end >= line)
      .slice(0, 1);
  }

  /** The last line of the new version. */
  get last(): number {
    return Math.max(1, ...this.rows.slice(-1).map(({ line }) => line));
  }

  /** The functions or sections that hold a change. */
  names(): string[] {
    const titles = this.changes.flatMap(({ regions }) => regions.map(({ title }) => title));
    return [...new Set(titles.filter(Boolean))];
  }

  /** Those that `code_trace` can follow. */
  declared(): string[] {
    const isTraced = this.isCode && rankOf(this.about.path) === 0;
    return isTraced ? this.names().filter((name) => /^[\w$]+(?:\.[\w$]+)*$/.test(name)) : [];
  }

  /** Shows whole functions, the short ones first, and returns the characters that are left. */
  widen(room: number): number {
    if (rankOf(this.about.path) !== 0) return room;
    const costOf = (places: readonly number[]) =>
      places.reduce((sum, at) => sum + this.lineAt(at).length + 1, 0);
    const regions = this.changes
      .flatMap((change) => change.regions)
      .map(({ start, end }) => {
        const places: number[] = [];
        for (let line = start; line <= end; line++) {
          const at = this.places.get(line);
          if (at !== undefined) places.push(at);
        }
        return { places, cost: costOf(places) };
      })
      .filter(({ cost }) => cost <= WHOLE)
      .sort((a, b) => a.cost - b.cost);
    let left = room;
    for (const { places } of regions) {
      const more = places.filter((at) => !this.shown.has(at));
      const cost = costOf(more);
      if (cost > left) continue;
      for (const at of more) this.shown.add(at);
      left -= cost;
    }
    return left;
  }

  private lineAt(at: number): string {
    const { mark, text, line } = this.rows[at]!;
    if (mark === '-') return `- ${text}`;
    const isCut = mark === '|' && text.length > WIDEST;
    return `${line} ${mark} ${isCut ? `${text.slice(0, WIDEST)} [cut]` : text}`;
  }

  /** `rest` is the line from which on there was no more room. */
  text(most = Infinity): { text: string; rest?: number } {
    const lines: string[] = [];
    let length = 0;
    let last = -1;
    let title = '';
    for (const at of [...this.shown].sort((a, b) => a - b)) {
      const row = this.rows[at]!;
      const isNext = at > 0 && at === last + 1 && !row.isFirst;
      const head = isNext ? undefined : this.headAt(at);
      // > The same function goes on.
      const heads =
        head === undefined || (at === 0 && !head) ? [] : [head && head !== title ? head : '...'];
      title = head || title;
      const added = [...heads, this.lineAt(at)];
      length += added.reduce((sum, line) => sum + line.length + 1, 0);
      if (length > most && lines.length > 0) return { text: lines.join('\n'), rest: row.line };
      lines.push(...added);
      last = at;
    }
    return { text: lines.join('\n') };
  }

  /** What the lines from here on belong to, if it has a name. */
  private headAt(at: number): string {
    const region = this.changes.find(({ end }) => end >= at)?.regions[0];
    return region?.title ? `${spanOf(region)} ${region.title}` : '';
  }
}

/**
 * Divides the room. Short files come first, because each would cost a call of its own. A long file gives
 * way to the others, and what is left shows whole functions.
 */
function fitted(
  files: readonly ChangedFile[],
  room: number,
): { shown: { file: ChangedFile; limit: number }[]; left: ChangedFile[] } {
  let left = room;
  const entries = files.map((file) => {
    const needed = file.text().text.length + titleOf(file.about).length + 10;
    return { file, needed, limit: 0 };
  });
  const give = (entry: (typeof entries)[number], most: number) => {
    const limit = Math.min(entry.needed, entry.limit + most);
    if (limit < Math.min(entry.needed, LEAST)) return;
    left -= limit - entry.limit;
    entry.limit = limit;
  };
  const isShort = ({ needed }: (typeof entries)[number]) => needed <= LEAST;
  for (const entry of entries.filter(isShort)) if (left > room / 2) give(entry, left);
  const others = entries.filter(({ limit }) => limit === 0);
  others.forEach((entry, at) => {
    const share = Math.max(Math.floor(left / (others.length - at)), Math.floor(room / 4));
    give(entry, Math.min(share, left));
  });
  for (const entry of others) give(entry, left);
  for (const entry of entries) {
    if (entry.limit < entry.needed) continue;
    left = entry.file.widen(left);
    entry.limit = Infinity;
  }
  return {
    shown: entries.filter(({ limit }) => limit > 0),
    left: entries.filter(({ limit }) => limit === 0).map(({ file }) => file),
  };
}
