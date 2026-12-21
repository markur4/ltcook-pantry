/** What Git says about each changed file: its state, its numbers, and the lines that changed. */
import { holdsSecrets, isGenerated } from '../code/sources.js';
import { Refusal } from '../tools/tool.js';
import { asGlob, type Comparison, type GitReader } from './revision.js';
import { MEGABYTE } from './source.js';
import { ChangedFile, NEAR } from './changed-file.js';

/** A larger file was hardly written by hand. Only its changed lines are read, and only on request. */
const LARGEST = 512 * 1024;
/** All lines of so many files are read. The others are only listed. */
const MOST_FILES = 100;

/** More lines than any file has, so that Git prints a file from its first line to its last. */
const ALL_LINES = 100_000_000;

/** A line of the new version, or one that is gone and stood before `line`. */
export interface Row {
  mark: '|' | '+' | '-';
  text: string;
  line: number;
  /** Where it stood in the old version, or which line came next there. */
  old: number;
  /** Its end, when that is not a plain line break. */
  end?: 'CRLF' | 'none';
  /** Whether lines are missing before it. */
  isFirst: boolean;
}

export interface Listed {
  path: string;
  /** Its path before it was renamed. */
  from?: string;
  added: number;
  removed: number;
  /** What the numbers do not say, such as `new`. */
  notes: string[];
  /** Why its lines are not shown. */
  closed?: 'deleted' | 'binary' | 'secret' | 'generated' | 'more' | 'unread';
  /** The object in Git of the new version. Empty for a file that Git has not stored. */
  id: string;
  /** The object of the old version. Empty for a new file. */
  oldId: string;
  /** The lines of a file that Git does not know. */
  rows?: Row[];
}

const diff = (...args: string[]) => [
  ...['diff', '-M', '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative'],
  // > Each of these wins over a setting of the user.
  ...['--diff-algorithm=default', '--indent-heuristic', '--inter-hunk-context=0', '-l1000'],
  ...['-O/dev/null', '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', ...args],
];

/** Every file that differs, with the numbers of its lines. */
export async function listed(git: GitReader, states: readonly string[]): Promise<Listed[]> {
  const output = await git.git(diff('--raw', '--numstat', '-z', '--no-abbrev', ...states, '--'), {
    maxOutput: 32 * MEGABYTE,
  });
  const fields = output.split('\0');
  const files = new Map<string, Listed>();
  /** Files on the disk with a new date. Git counts no lines when their text is the same. */
  const uncounted = new Set<string>();
  const idOf = (id: string) => (/^0+$/.test(id) ? '' : id);
  let at = 0;
  while (fields[at]?.startsWith(':')) {
    const [oldMode, mode, oldId, id, status] = fields[at++]!.slice(1).split(' ') as string[];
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
      ...{ path, added: 0, removed: 0, notes, id: idOf(id!), oldId: idOf(oldId!) },
      ...(isMoved ? { from: first } : {}),
      ...(status === 'D' ? { closed: 'deleted' as const } : {}),
    });
    if (!known && status === 'M' && oldMode === mode && mode !== '160000' && !idOf(id!))
      uncounted.add(path);
  }
  while (fields[at]) {
    const [added, removed, ...rest] = fields[at++]!.split('\t');
    const path = rest.join('\t');
    const moved = path ? undefined : [fields[at++], fields[at++]];
    const file = files.get(moved?.[1] ?? path);
    if (!file) continue;
    uncounted.delete(file.path);
    if (added === '-') {
      file.notes.push('binary');
      file.closed ??= 'binary';
    } else {
      file.added = Number(added);
      file.removed = Number(removed);
    }
  }
  return [...files.values()].filter(({ path }) => !uncounted.has(path));
}

function modeNote(before: string, after: string): string[] {
  const isFile = (mode: string) => /^100/.test(mode);
  if (before === after || !isFile(before) || !isFile(after)) return [];
  return [after === '100755' ? 'now executable' : 'no longer executable'];
}

/** The branch, and what is not committed in it. */
export interface State {
  branch: string;
  head?: string;
  /** Only when the comparison ends with the commit that is checked out. */
  uncommitted: string[];
  untracked: string[];
  conflicts: string[];
}

export async function stateOf(git: GitReader, to: string | undefined): Promise<State> {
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
export async function newFiles(git: GitReader, paths: readonly string[]): Promise<Listed[]> {
  const { directory } = (await git.root())!;
  return Promise.all(
    paths.map(async (path, at): Promise<Listed> => {
      const notes = ['new, not added to Git'];
      const file = { path, added: 0, removed: 0, notes, id: '', oldId: '' };
      const uncounted = { ...file, notes: [...notes, 'lines not counted'] };
      // > Git lists every new file, except in a folder that is a repository of its own.
      if (path.endsWith('/'))
        return { ...file, notes: ['a Git repository of its own, not added'], closed: 'binary' };
      if (isSecret(directory, path)) return { ...uncounted, closed: 'secret' };
      if (at >= MOST_FILES) return { ...uncounted, closed: 'more' };
      const rows = await newRows(git, path);
      if (typeof rows === 'string')
        return { ...file, notes: [...file.notes, rows], closed: 'binary' };
      return { ...file, added: rows.length, rows };
    }),
  );
}

/** A checkout can lie below `.aws` itself, so the whole path decides, as it does in a folder. */
const isSecret = (directory: string, path: string) =>
  holdsSecrets(`${directory.replaceAll('\\', '/')}/${path}`);

/** Every line of a file that Git does not know, or why its lines are not shown. */
async function newRows(git: GitReader, path: string): Promise<Row[] | string> {
  const file = await git.onDisk(path);
  // > Its target can lie outside of the checkout, or be a file with secrets.
  if (await file.isLink()) return 'a link';
  try {
    if ((await file.size()) > LARGEST) return `larger than ${LARGEST / 1024} KiB`;
    const { bytes } = await file.read(LARGEST);
    const lines = bytes.toString('utf8').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    return lines.map((text, at) => {
      return { mark: '+', text, line: at + 1, old: 1, isFirst: at === 0 };
    });
  } catch (error) {
    if (error instanceof Refusal) return 'no text';
    throw error;
  }
}

/** The size of the larger version of each file, without reading it. */
async function sizesOf(git: GitReader, files: readonly Listed[]): Promise<Map<Listed, number>> {
  const ids = files.flatMap(({ id, oldId }) => [id, oldId]).filter(Boolean);
  const objects = await git.objects(ids);
  const known = new Map(ids.map((id, at) => [id, objects[at]?.size ?? 0]));
  const sizes = new Map<Listed, number>();
  for (const file of files) {
    const { id, oldId, path } = file;
    const size = id ? known.get(id)! : await (await git.onDisk(path)).size().catch(() => 0);
    sizes.set(file, Math.max(size, known.get(oldId) ?? 0));
  }
  return sizes;
}

/**
 * Reads the output of `git diff`: the lines of each file, by its path. The numbers of a hunk say where
 * it ends, so no line of a file is taken for one of Git.
 */
function rowsIn(output: string): Map<string, Row[]> {
  const files = new Map<string, Row[]>();
  let names = { old: '', new: '' };
  let rows: Row[] = [];
  let [line, old, linesLeft, oldLeft] = [1, 1, 0, 0];
  let isFirst = true;
  for (const text of output.split('\n')) {
    if (text[0] === '\\') {
      const last = rows.at(-1);
      if (last) last.end = 'none';
      continue;
    }
    if (linesLeft > 0 || oldLeft > 0) {
      const sign = text[0];
      const mark: Row['mark'] = sign === '+' || sign === '-' ? sign : '|';
      const isWindows = text.endsWith('\r');
      rows.push({
        ...{ mark, text: text.slice(1, isWindows ? -1 : undefined), line, old, isFirst },
        ...(isWindows ? { end: 'CRLF' as const } : {}),
      });
      isFirst = false;
      if (mark !== '-') [line, linesLeft] = [line + 1, linesLeft - 1];
      if (mark !== '+') [old, oldLeft] = [old + 1, oldLeft - 1];
      continue;
    }
    if (text.startsWith('diff --git ')) names = { old: '', new: '' };
    else if (text.startsWith('--- ')) names.old = unquoted(text.slice(4));
    else if (text.startsWith('+++ ')) names.new = unquoted(text.slice(4));
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (!hunk) continue;
    [oldLeft, linesLeft] = [Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
    // > A hunk without lines of a version names the line before it.
    old = Number(hunk[1]) + (oldLeft === 0 ? 1 : 0);
    line = Number(hunk[3]) + (linesLeft === 0 ? 1 : 0);
    isFirst = true;
    const path = (names.new === '/dev/null' ? names.old : names.new).slice(2);
    // > A link that became a file comes as two files with the same name.
    rows = files.get(path) ?? [];
    files.set(path, rows);
  }
  return files;
}

const escapes: Readonly<Record<string, string>> = {
  ...{ a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' },
};

/** Git ends a name with a space in it with a tab, and puts one with a control character in quotes. */
function unquoted(name: string): string {
  const own = name.replace(/\t$/, '');
  if (!own.startsWith('"')) return own;
  return own
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_, sign: string) =>
      sign.length === 3 ? String.fromCharCode(parseInt(sign, 8)) : (escapes[sign] ?? sign),
    );
}

/** Without these, a line whose end alone changed would look the same before and after. */
function endingNotes(rows: readonly Row[]): string[] {
  const of = (mark: Row['mark']) => rows.filter((row) => row.mark === mark);
  const [gone, added] = [of('-'), of('+')];
  if (gone.length === 0 || added.length === 0) return [];
  const has = (some: readonly Row[], end: Row['end']) => some.some((row) => row.end === end);
  const [wasWindows, isWindows] = [has(gone, 'CRLF'), has(added, 'CRLF')];
  const [wasOpen, isOpen] = [has(gone, 'none'), has(added, 'none')];
  return [
    ...(wasWindows === isWindows
      ? []
      : [`changed lines ${isWindows ? 'now' : 'no longer'} end with CRLF`]),
    ...(wasOpen === isOpen ? [] : [`${isOpen ? 'no longer' : 'now'} ends with a line break`]),
  ];
}

/** Decides which files are read at all. The others are marked with why their lines are not shown. */
async function chooseReads(
  git: GitReader,
  files: readonly Listed[],
  isAsked: (file: Listed) => boolean,
): Promise<{ open: Listed[]; whole: Listed[]; few: Listed[] }> {
  const { directory } = (await git.root())!;
  const open = files.filter((file) => {
    const { path, from: old } = file;
    if (isSecret(directory, path) || (old && isSecret(directory, old))) file.closed = 'secret';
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
  return { open, whole, few };
}

/** Reads the changed lines: all of the whole files, and those near the changes of the others. */
async function readRows(
  git: GitReader,
  states: readonly string[],
  whole: readonly Listed[],
  few: readonly Listed[],
): Promise<Map<string, Row[]>> {
  const rowsOf = async (some: readonly Listed[], near: number) => {
    if (some.length === 0) return [];
    const named = some.flatMap(({ path, from }) => [path, ...(from ? [from] : [])]);
    const args = diff('--patch', `--unified=${near}`, ...states, '--', ...named);
    return [...rowsIn(await git.git(args, { maxOutput: 100 * MEGABYTE }))];
  };
  return new Map([...(await rowsOf(whole, ALL_LINES)), ...(await rowsOf(few, NEAR))]);
}

/** Reads the lines of the files that can be shown, and marks the others. */
export async function readChangedFiles(
  git: GitReader,
  { from, to, paths, lines }: Comparison,
  files: readonly Listed[],
): Promise<Map<string, ChangedFile>> {
  const states = to === undefined ? [from] : [from, to];
  const isAsked = ({ path }: Listed) => paths.includes(path) || paths.includes(asGlob(path));
  const { open, whole, few } = await chooseReads(git, files, isAsked);
  const rows = await readRows(git, states, whole, few);
  const changed = new Map<string, ChangedFile>();
  for (const file of open) {
    const own = file.rows ?? rows.get(file.path);
    if (file.closed) continue;
    if (!own?.length) {
      if (file.added + file.removed > 0) file.closed = 'unread';
      continue;
    }
    if (!file.rows) file.notes.push(...endingNotes(own));
    const text = own.flatMap(({ mark, text }) => (mark === '-' ? [] : [text])).join('\n');
    if (!isAsked(file) && isGenerated({ file: file.path, text })) file.closed = 'generated';
    else
      changed.set(
        file.path,
        new ChangedFile(file, own, few.includes(file) ? undefined : text, lines, from.slice(0, 9)),
      );
  }
  return changed;
}
