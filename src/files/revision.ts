/** Finds what a name means to Git where no file has it: a comparison of two states, or a file in a commit. */
import { checkoutRoot } from '../place/root.js';
import {
  excerpt,
  hostPath,
  type Place,
  type Run,
  type RunResult,
  TooMuchOutput,
} from '../place/run.js';
import {
  checkText,
  DiskFile,
  MEGABYTE,
  Refusal,
  type FileSource,
  type Snapshot,
} from './source.js';

/** Two states of a repository, and which of their differences to show. */
export interface Comparison {
  /** As the agent wrote it, without the paths. */
  name: string;
  /** Whether the name is one commit, which stands for what it changed. */
  isOne?: boolean;
  /** A commit, or the empty tree before the first one. */
  from: string;
  /** Nothing stands for the files as they lie on the disk. */
  to?: string;
  /** What the comparison shows, to stand after its name. */
  about: string;
  /** What `git log` takes to list its commits. */
  commits: string[];
  /** Something that a reader could misunderstand. */
  note?: string;
  paths: string[];
  /** Only the changes in these lines of the new version. */
  lines?: { start: number; end: number };
}

/** A file in a commit, with the part that the agent named after it. */
export interface Kept {
  file: KeptFile;
  mark?: string;
  part?: string;
}

/**
 * How Git writes a commit: `HEAD~3`, `origin/main`, `v1.2`, `main@{yesterday}`. No name of a branch
 * holds two dots.
 */
const COMMIT = String.raw`[\w@](?:(?!\.\.)[\w./@^~+-]|\{[^{}]*\})*`;
const RANGE = new RegExp(`^(${COMMIT})?(\\.{2,3})(${COMMIT})?(?:(:|\\s+--\\s+|\\s+)(.+))?$`);
const ONE = new RegExp(`^(${COMMIT})(?:(\\s+--\\s+|\\s+)(.+))?$`);
const FILE = new RegExp(`^(${COMMIT}):(.+)$`);
const CHANGES = /^changes(?:(:|\s+--\s+|\s+)(.+))?$/;

/** The settings of a user must neither change what is read here, nor start a program or write. */
const FIXED = [
  'core.quotePath=false',
  'core.abbrev=auto',
  'core.fsmonitor=false', // < It can name a program, which `git status` would start.
  'diff.suppressBlankEmpty=false',
  'diff.autoRefreshIndex=false', // < `git diff` writes the index for it, also without optional locks.
];

/** Git hands a file over as one text, so the larger limits for data do not apply. */
const LARGEST_KEPT = 20 * MEGABYTE;

export const short = (commit: string) => commit.slice(0, 9);

interface GitObject {
  id: string;
  type: string;
  size: number;
}

interface GitOptions {
  input?: string;
  maxOutput?: number;
}

/** Asks Git in the checkout around a folder. */
export class GitReader {
  private top: Promise<Place | undefined> | undefined;

  constructor(
    private readonly run: Run,
    private readonly home: Place,
    private readonly signal: AbortSignal,
  ) {}

  /** The checkout, or nothing outside of one. Finding it starts no program. */
  root(): Promise<Place | undefined> {
    return (this.top ??= checkoutRoot(this.home));
  }

  /** The output of a command, or a refusal that says what Git said. */
  async git(args: readonly string[], options?: GitOptions): Promise<string> {
    const result = await this.ask(args, options);
    if (result.code !== 0)
      throw new Refusal(`Git could not answer: ${excerpt(result) || `exit status ${result.code}`}`);
    return result.stdout;
  }

  /** What a command answered, also when it failed. A refusal when Git gave no answer. */
  private async ask(
    args: readonly string[],
    { input, maxOutput = 8 * MEGABYTE }: GitOptions = {},
  ): Promise<RunResult> {
    const place = (await this.root()) ?? this.home;
    const own = [...FIXED.flatMap((setting) => ['-c', setting]), ...args];
    const env = { GIT_DIFF_OPTS: '' }; // < It would win over `--unified`.
    const options = { signal: this.signal, timeoutSeconds: 30, maxOutput, env };
    const result = await this.run(
      place,
      'git',
      ['--no-optional-locks', '--literal-pathspecs', ...own],
      input === undefined ? options : { ...options, input },
    ).catch((error: unknown) => {
      if (this.signal.aborted) throw error;
      if (error instanceof TooMuchOutput)
        throw new Refusal(
          `Git had too much to show. Name a folder or a file, as in "HEAD~1..HEAD:src/".`,
        );
      throw new Refusal(`Git could not be started: ${excerpt({ stdout: '', stderr: `${error}` })}`);
    });
    if (result.code === 127)
      throw new Refusal(`Git was not found. ${result.searched ?? ''}`.trim());
    if (result.timedOut) throw new Refusal('Git did not answer within 30 seconds.');
    return result;
  }

  /** A file of the checkout as it lies on the disk. */
  async onDisk(file: string): Promise<DiskFile> {
    return new DiskFile(file, hostPath((await this.root()) ?? this.home, file));
  }

  /** What each name stands for. Reading them from the input keeps a name from being an option. */
  async objects(names: readonly string[]): Promise<(GitObject | undefined)[]> {
    if (names.length === 0) return [];
    const input = names.map((name) => `${name}\n`).join('');
    const lines = (await this.git(['cat-file', '--batch-check'], { input })).split('\n');
    return names.map((_, at) => {
      const found = /^([0-9a-f]{40,64}) (\w+) (\d+)$/.exec(lines[at] ?? '');
      return found ? { id: found[1]!, type: found[2]!, size: Number(found[3]) } : undefined;
    });
  }

  /**
   * The commit of each name.
   * Git reads all of `main@{1}^2^{commit}` as a date when there is no `main@{1}^2`, and answers with
   * another commit. So the name is looked up alone, and its ID is followed to the commit.
   */
  private async commits(names: readonly string[]): Promise<(GitObject | undefined)[]> {
    const found = await this.objects(names);
    return this.objects(found.map((object) => `${object?.id ?? ''}^{commit}`));
  }

  /** The text of a file that Git keeps. */
  text({ id, size }: GitObject): Promise<string> {
    return this.git(['cat-file', 'blob', id], { maxOutput: size + 1_000 });
  }

  /** Returns nothing for a name that Git does not know either. */
  async find(named: string): Promise<Comparison | Kept | undefined> {
    if (/[\r\n]/.test(named)) return undefined;
    const changes = CHANGES.exec(named);
    const range = RANGE.exec(named);
    const isRange = range && (range[1] ?? range[3]) !== undefined;
    if (!(await this.root())) {
      if (!changes && !isRange) return undefined;
      throw new Refusal(
        `There is no file at ${named}, and ${this.home.directory} is in no Git checkout. Name one with \`checkout\`.`,
      );
    }
    if (changes) return { ...(await this.uncommitted()), ...partsOf(changes[1], changes[2]) };
    if (isRange) {
      const [, from = 'HEAD', dots, to = 'HEAD', mark, paths] = range;
      return { ...(await this.between(named, from, dots!, to)), ...partsOf(mark, paths) };
    }
    const file = FILE.exec(named);
    if (file) return this.kept(named, file[1]!, file[2]!.replaceAll('\\', '/'));
    const one = ONE.exec(named);
    const commit = one && (await this.commit(one[1]!));
    return commit ? { ...commit, ...partsOf(one[2], one[3]) } : undefined;
  }

  private async uncommitted(): Promise<Omit<Comparison, 'paths'>> {
    const [head] = await this.commits(['HEAD']);
    if (!head) throw new Refusal('There is no commit yet, so nothing can be compared with it.');
    const about = `what is not committed, compared with HEAD (${short(head.id)})`;
    return { name: 'changes', from: head.id, about, commits: [] };
  }

  private async between(
    named: string,
    from: string,
    dots: string,
    to: string,
  ): Promise<Omit<Comparison, 'paths'>> {
    const [start, end] = await this.commits([from, to]);
    if (!start || !end) {
      const unknown = [...(start ? [] : [from]), ...(end ? [] : [to])].join(' and ');
      const { directory } = (await this.root())!;
      throw new Refusal(
        `There is no file at ${named}, and Git knows no commit ${unknown} in ${directory}.`,
      );
    }
    const name = `${from}${dots}${to}`;
    const commits = [end.id, `^${start.id}`];
    if (dots === '...') {
      const found = await this.ask(['merge-base', start.id, end.id]);
      // > This is how Git says that there is none, also next to a warning. Everything else is a
      // > failure.
      if (found.code === 1 && !/^(?:fatal|error):/m.test(found.stderr))
        throw new Refusal(
          `${from} and ${to} have no commit in common. Compare them with ${from}..${to}.`,
        );
      if (found.code !== 0) throw new Refusal(`Git could not answer: ${excerpt(found)}`);
      const base = found.stdout;
      const about = `what ${to} changed since it left ${from} at ${short(base)}`;
      return { name, from: base.trim(), to: end.id, about, commits };
    }
    const behind = Number(await this.git(['rev-list', '--count', start.id, `^${end.id}`]));
    const note =
      behind > 0
        ? `${from} has ${behind} commit${behind === 1 ? '' : 's'} that ${to} lacks, and they count here as if ${to} had undone them. "${from}...${to}" leaves them out.`
        : undefined;
    const about = `what differs from ${from} to ${to}`;
    return { name, from: start.id, to: end.id, about, commits, ...(note ? { note } : {}) };
  }

  private async commit(name: string): Promise<Omit<Comparison, 'paths'> | undefined> {
    const [own] = await this.commits([name]);
    if (!own) return undefined;
    const [parent, second] = await this.objects([`${own.id}^1`, `${own.id}^2`]);
    const isBranch = !/^[0-9a-f]{4,64}$|[~^{]|^HEAD$|^@$/.test(name);
    const hint = `This is the last commit of ${name} alone. For all that HEAD changed since ${name}, name "${name}...HEAD".`;
    const about = second
      ? `what the merge ${short(own.id)} brought in`
      : `what the commit ${short(own.id)} changed`;
    return {
      ...{ name, isOne: true, about, to: own.id },
      // > The first commit is compared with an empty folder.
      from:
        parent?.id ??
        (await this.git(['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim(),
      commits: [own.id, ...(parent ? [`^${parent.id}`] : [])],
      ...(isBranch ? { note: hint } : {}),
    };
  }

  /** A path that the commit has as it stands wins over one with a part, as with a file on the disk. */
  private async kept(named: string, commit: string, rest: string): Promise<Kept | undefined> {
    const marks = [...rest.matchAll(/[:#?]/g)].filter(({ index }) => index > 0);
    const paths = [rest, ...marks.map(({ index }) => rest.slice(0, index))];
    const [known] = await this.commits([commit]);
    if (!known) return undefined;
    const found = await this.objects(
      paths.map((path) => `${known.id}:${path.replace(/\/+$/, '')}`),
    );
    const at = found.findIndex(Boolean);
    const path = paths[at];
    const object = found[at];
    // > A submodule is the number of a commit, which mostly lies in another repository.
    const isSubmodule = object
      ? object.type === 'commit'
      : (await this.git(['ls-tree', known.id, '--', ...paths])).startsWith('160000 ');
    if (isSubmodule)
      throw new Refusal(`${named} is a submodule. Name its folder with \`checkout\`.`);
    if (!path || !object)
      throw new Refusal(
        `There is no file at ${named}: ${commit} has no ${paths[1] ?? path ?? rest}.`,
      );
    if (object.type === 'tree') {
      const inside = (await this.git(['ls-tree', '--name-only', '-z', object.id])).split('\0');
      const names = inside.filter(Boolean);
      const more = names.length > 100 ? ` and ${names.length - 100} more` : '';
      throw new Refusal(
        `${commit}:${path} is a folder. Name one of its files: ${names.slice(0, 100).join(', ')}${more}.`,
      );
    }
    if (object.type !== 'blob') throw new Refusal(`${commit}:${path} is not a file.`);
    const file = new KeptFile(this, `${commit}:${path}`, path, object);
    const mark = at === 0 ? undefined : rest[path.length];
    return mark === undefined ? { file } : { file, mark, part: rest.slice(path.length + 1).trim() };
  }
}

/** Splits `src/,docs/` and `src/order.ts:40-90`. Without a comma, spaces divide paths as in a shell. */
function partsOf(mark = '', text = ''): Pick<Comparison, 'paths' | 'lines'> {
  const range = /^(.+):(\d+)-(\d+)$/.exec(text);
  const list = range?.[1] ?? text;
  const paths = list
    .split(mark === ':' || list.includes(',') ? ',' : /\s+/)
    .map((path) => path.trim().replaceAll('\\', '/').replace(/^\.\//, ''))
    .filter(Boolean);
  if (!range) return { paths };
  const [start, end] = [Number(range[2]), Number(range[3])];
  return { paths, lines: { start, end: Math.max(start, end) } };
}

/** A path as a comparison takes it. `?` fits any sign, in place of one that has a meaning there. */
export const asGlob = (path: string) => path.replace(/^!|,/g, '?');

/** How a call names some paths of a comparison, such as `src/,docs/` or `src/order.ts:40-90`. */
export function withPaths({ name, isOne }: Comparison, paths: string): string {
  // > `HEAD:menu.md` is the file itself, so a single commit takes its paths as in `git show`.
  if (!isOne) return `${name}:${paths}`;
  const range = /:\d+-\d+$/.exec(paths)?.[0] ?? '';
  const list = paths.slice(0, paths.length - range.length);
  // > The comma keeps a path with a space in one piece.
  return `${name} -- ${list}${/\s/.test(list) && !list.includes(',') ? ',' : ''}${range}`;
}

/** A file as it was in a commit. It never changes, so it is read only once. */
export class KeptFile implements FileSource {
  readonly key: string;
  private text: Promise<string> | undefined;

  /** @param file How the agent names it, such as `main:src/order.ts`. */
  constructor(
    private readonly git: GitReader,
    readonly file: string,
    readonly name: string,
    private readonly object: GitObject,
  ) {
    this.key = `git:${object.id}`;
  }

  async isFolder(): Promise<boolean> {
    return false;
  }

  async size(): Promise<number> {
    return this.object.size;
  }

  async start(): Promise<string> {
    return (await this.read(LARGEST_KEPT)).bytes.toString('utf8', 0, 200);
  }

  async stamp(): Promise<string> {
    return this.object.id;
  }

  async read(largest: number): Promise<Snapshot> {
    const { size, id } = this.object;
    const most = Math.min(largest, LARGEST_KEPT);
    if (size > most)
      throw new Refusal(
        `${this.file} has ${size.toLocaleString('en-US')} bytes. file_inspect reads up to ${most / MEGABYTE} MiB of it from Git.`,
      );
    const bytes = Buffer.from(await (this.text ??= this.git.text(this.object)));
    // > A byte that is no UTF-8 becomes a longer sign on the way here.
    if (bytes.length !== size)
      throw new Refusal(
        `${this.file} is not UTF-8 text. A binary file is read only from the disk, and not from a commit.`,
      );
    checkText(this.file, bytes);
    return { bytes, size, stamp: id };
  }
}
