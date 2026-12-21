/** Shows what differs between two states in Git. A change in code comes with its whole function. */
import { pathFilter } from '../code/sources.js';
import { spanOf } from '../code/outline.js';
import { plural } from '../tools/words.js';
import { type ChangedFile, rankOf } from './changed-file.js';
import { closedText, fileList, notesOn, shownLines } from './change-lists.js';
import { commitText, commitsOf, type Commit } from './commits.js';
import {
  listed,
  newFiles,
  readChangedFiles,
  stateOf,
  type Listed,
  type State,
} from './changed-files.js';
import { asGlob, withPaths, type Comparison, type GitReader } from './revision.js';

/** What an answer says about the lines that it leaves out. */
const ROOM_FOR_HINTS = 2_000;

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

/** The files that differ, the state of the checkout, and whether a filter has left some out. */
async function chooseFiles(
  git: GitReader,
  comparison: Comparison,
  paths: readonly string[] | undefined,
): Promise<{ state: State; files: Listed[]; isFiltered: boolean }> {
  const { from, to } = comparison;
  const allows = [pathFilter(comparison.paths), pathFilter(paths)];
  const isWanted = (path: string) => allows.every((allow) => allow(path));
  const states = to === undefined ? [from] : [from, to];
  const [raw, state] = await Promise.all([listed(git, states), stateOf(git, to)]);
  let all = raw;
  let count = raw.length;
  if (to === undefined) {
    // > `git diff` also lists a file that was only written again. `git status` has compared it.
    const changed = new Set(state.uncommitted);
    const conflicts = new Set(state.conflicts);
    const known = raw.filter(({ path }) => changed.has(path));
    // > Only so many new files are read, so they are chosen first.
    all = [...known, ...(await newFiles(git, state.untracked.filter(isWanted)))];
    count = known.length + state.untracked.length;
    for (const file of all) if (conflicts.has(file.path)) file.notes.push('in a merge conflict');
  }
  const files = all
    .filter(({ path, from }) =>
      allows.every((allow) => allow(path) || (from !== undefined && allow(from))),
    )
    .sort((a, b) => rankOf(a.path) - rankOf(b.path));
  return { state, files, isFiltered: files.length < count };
}

/** The start of an answer: title with counts and notes, the commits, and the files. */
function headOf(
  title: string,
  notes: readonly string[],
  comparison: Comparison,
  files: readonly Listed[],
  { commits, isCut }: { commits: readonly Commit[]; isCut: boolean },
  {
    changed,
    most,
    isShape,
  }: {
    changed: ReadonlyMap<string, ChangedFile>;
    most: number;
    isShape: boolean;
  },
) {
  const sum = (of: 'added' | 'removed') => files.reduce((all, file) => all + file[of], 0);
  const counts = [
    ...(comparison.to === undefined
      ? []
      : [(isCut ? 'at least ' : '') + plural(commits.length, 'commit')]),
    ...[plural(files.length, 'file'), `+${sum('added')} -${sum('removed')}`],
  ].join(', ');
  const log = commitText(commits, isCut, Math.floor(most / 4));
  const list = fileList(files, isShape ? changed : new Map(), Math.floor(most / 4));
  const head = [
    [`${title} ${counts}.`, ...notes].join('\n'),
    ...(log.text ? [`Commits, the newest first\n${log.text}`] : []),
    `Files\n${list.text}`,
  ];
  return { head, log, list };
}

/** The end of an answer: whether it is complete, and the code_trace call for changed names. */
function closingOf(
  comparison: Comparison,
  state: State,
  files: readonly Listed[],
  changed: ReadonlyMap<string, ChangedFile>,
  { isWhole, checkout }: { isWhole: boolean; checkout: string | undefined },
): string[] {
  const { to, lines } = comparison;
  const isComplete =
    isWhole &&
    lines === undefined &&
    !files.some(({ closed }) => closed === 'more' || closed === 'unread');
  const but = files.some(({ closed }) => closed)
    ? 'Apart from the files that are only listed, this'
    : 'This';
  const others = to === undefined ? '`git status` and `git diff`' : '`git log` and `git diff`';
  const names = [...changed.values()].flatMap((file) => file.declared());
  const trace = { names: [...new Set(names)].slice(0, 8), ...(checkout ? { checkout } : {}) };
  const isHere = to === undefined || to === state.head;
  return [
    ...(isComplete ? [`${but} is complete. ${others} have nothing to add.`] : []),
    // > The tool reads the files as they lie on the disk.
    ...(names.length > 0 && isHere
      ? [`To see who uses what changed: code_trace ${JSON.stringify(trace)}`]
      : []),
  ];
}

export async function readChanges(
  git: GitReader,
  comparison: Comparison,
  { most, paths, isShape = false, checkout }: ChangeOptions,
): Promise<string> {
  const { name, from, lines } = comparison;
  const { state, files, isFiltered } = await chooseFiles(git, comparison, paths);
  const own = comparison.paths.map((path) => path + (lines ? `:${spanOf(lines)}` : ''));
  const which = [...own, ...(paths ?? [])].join(', ');
  const { directory } = (await git.root())!;
  const title = `${name}${which && ` in ${which}`}, checkout ${directory} (${state.branch}): ${comparison.about}.`;
  const notes = notesOn(comparison, state);
  if (files.length === 0)
    return [
      title,
      isFiltered
        ? 'Nothing changed in these paths. They are counted from the folder of the checkout.'
        : 'Nothing changed.',
      ...notes,
    ].join('\n');

  const { commits, isCut } = await commitsOf(git, comparison, isFiltered ? files : undefined);
  const changed = await readChangedFiles(git, comparison, files);
  const { head, log, list } = headOf(
    title,
    notes,
    comparison,
    files,
    { commits, isCut },
    { changed, most, isShape },
  );
  /** How the next call names a file, or some of its lines. */
  const entryFor = (path: string, range = '') =>
    JSON.stringify(withPaths(comparison, asGlob(path) + range));
  if (isShape) {
    const open = files.find(({ closed }) => !closed) ?? files[0]!;
    const hint = `Leave out the mode to see the changed lines, or name one file, as in ${entryFor(open.path)}.`;
    return [...head, hint].join('\n\n');
  }

  const closed = closedText(files, entryFor, from);
  const shown = shownLines(
    [...changed.values()],
    {
      entryFor,
      several: (paths) => JSON.stringify(withPaths(comparison, paths.map(asGlob).join(','))),
    },
    most - [...head, ...closed].join('\n\n').length - Math.min(ROOM_FOR_HINTS, most / 4),
  );
  const complete = [log, list, shown].every(({ isWhole }) => isWhole);
  return [
    ...head,
    ...shown.parts,
    ...closed,
    ...closingOf(comparison, state, files, changed, { isWhole: complete, checkout }),
  ].join('\n\n');
}
