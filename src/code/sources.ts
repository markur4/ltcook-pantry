/** Reads the text files of a repository, and keeps the structure of those that were parsed. */
import { readGit } from '../git/read.js';
import {
  excerpt,
  inItsTime,
  type Place,
  type Run,
  type RunResult,
  TooMuchOutput,
} from '../place/run.js';
import { languageOf, readCode, type Code } from './code.js';

/** A text file, relative to the folder that was read. */
export interface Source {
  file: string;
  text: string;
}

/** An answer that the agent can act on, in place of sources. */
export interface Problem {
  problem: string;
}

/**
 * Outside of a repository no ignore rule leaves these out: installed packages, and hidden folders,
 * which hold caches, keys and settings.
 */
const unwanted = ['node_modules', '.*'].map((folder) => `:(exclude,glob)**/${folder}/**`);

/** With more new files than this, one command reads them together with all others. */
const MOST_NEW_FILES = 200;

/** So many characters of text are read at once. */
const MOST_TEXT = 400 * 1024 * 1024;

interface Reading {
  paths?: readonly string[];
  loose?: boolean;
}

/**
 * Reads every text file that Git tracks or does not ignore, with few commands, also through WSL.
 * A folder outside of a repository is read too, when `loose` allows it.
 * @param paths Pathspecs, such as a folder.
 */
export async function readSources(
  run: Run,
  place: Place,
  signal: AbortSignal,
  reading: Reading = {},
): Promise<Source[] | Problem> {
  try {
    return await readAll(run, place, signal, reading);
  } catch (error) {
    if (!(error instanceof TooMuchOutput)) throw error;
    const most = MOST_TEXT / 1024 / 1024;
    return {
      problem: `${place.directory} holds more than ${most} MiB of text, which is too much for one call. Search one of its folders with file_inspect.`,
    };
  }
}

async function readAll(
  run: Run,
  place: Place,
  signal: AbortSignal,
  { paths = [], loose = false }: Reading,
): Promise<Source[] | Problem> {
  const options = { signal, timeoutSeconds: 60, maxOutput: MOST_TEXT };
  const read = (where: readonly string[], of = paths) =>
    readGit(
      run,
      place,
      ['grep', ...where, '-I', '-n', '-z', '--heading', '--no-color', '', '--', ...of],
      options,
    );
  // > With `--untracked` alone, Git skips a tracked file that an ignore rule names too.
  const others = ['ls-files', '--others', '--exclude-standard', '-z', '--', ...paths];
  const [tracked, listed] = await Promise.all([read([]), readGit(run, place, others, options)]);
  let result = tracked;
  if (result.code > 1 && loose && /not a git repository/i.test(result.stderr))
    result = await read(['--no-index', '--exclude-standard'], [...paths, ...unwanted]);
  if (result.code === 127) return { problem: `Git was not found. ${result.searched}` };
  // > A command that ran out of time ends with code 1 on some hosts, so its output is not whole.
  if (result.code > 1 || result.timedOut)
    return {
      problem: `Git could not read the files of ${place.directory}. ${said(result)}`.trim(),
    };
  const sources = sourcesOf(result.stdout);
  if (listed.timedOut)
    return { problem: `Git could not list the new files of ${place.directory}. ${said(listed)}` };
  const added = listed.code === 0 ? listed.stdout.split('\0').filter(Boolean) : [];
  if (added.length === 0) return sources;
  const exact = added.map((file) => `:(literal)${file}`);
  const untracked = await read(['--untracked'], added.length > MOST_NEW_FILES ? paths : exact);
  if (untracked.code > 1 || untracked.timedOut)
    return {
      problem: `Git could not read the new files of ${place.directory}. ${said(untracked)}`.trim(),
    };
  const known = new Set(sources.map(({ file }) => file));
  return [...sources, ...sourcesOf(untracked.stdout).filter(({ file }) => !known.has(file))].sort(
    (a, b) => (a.file < b.file ? -1 : 1),
  );
}

/** A longer list of files does not fit into a command. Windows allows 32,767 characters for all of it. */
const LONGEST_LIST = 20_000;

/**
 * Finds the text files that hold at least one of these texts, much faster than reading all of them.
 * @returns Pathspecs for `readSources`. An empty list stands for the whole repository, when too many
 * files hold a text to name them. Nothing when no file does, or when Git gives no answer.
 */
export async function filesWith(
  run: Run,
  place: Place,
  texts: readonly string[],
  signal: AbortSignal,
): Promise<string[] | undefined> {
  const asked = texts.flatMap((text) => ['-e', text]);
  // > Two commands, for the reason that `readAll` gives.
  const lists = await Promise.all(
    [[], ['--untracked']].map((where) =>
      readGit(run, place, ['grep', ...where, '-I', '-l', '-z', '--no-color', '-F', ...asked], {
        ...{ signal, timeoutSeconds: 60 },
      }),
    ),
  );
  if (lists.some(({ code, timedOut }) => code > 1 || timedOut)) return undefined;
  const files = new Set(lists.flatMap(({ stdout }) => stdout.split('\0')).filter(Boolean));
  if (files.size === 0) return undefined;
  const paths = [...files].map((file) => `:(literal)${file}`);
  return paths.join(' ').length > LONGEST_LIST ? [] : paths;
}

/** Git's own reason. Its output is source code and no reason. */
const said = (result: RunResult) =>
  result.timedOut
    ? `It did not finish ${inItsTime(result)}.`
    : excerpt({ stdout: '', stderr: result.stderr });

/** Reads `git grep -z --heading`: a line with the file, then `<number>\0<text>` for each line. */
function sourcesOf(output: string): Source[] {
  const sources: { file: string; lines: string[] }[] = [];
  for (const line of output.split('\n')) {
    const at = line.indexOf('\0');
    if (at >= 0) sources.at(-1)?.lines.push(line.slice(at + 1).replace(/\r$/, ''));
    else if (line) sources.push({ file: line, lines: [] });
  }
  return sources.map(({ file, lines }) => ({ file, text: lines.join('\n') }));
}

/** Files that often hold secrets. Their lines are counted, but neither shown nor stored. */
export const holdsSecrets = (file: string) =>
  /(?:^|\/)\.(?:ssh|aws)\/|(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.pgpass|\.my\.cnf|\.s3cfg|\.\w+_history|id_rsa|id_ed25519|[^/]*\.(?:key|pem|p12|pfx))$/i.test(
    file,
  );

/** Generated files and data would crowd out what people wrote. */
const LARGEST = 512 * 1024;

/** LTCook left out `build`, `target` and `coverage` too, but people also write code in those. */
const foreign = /(?:^|\/)(?:node_modules|dist|vendor|__pycache__|\.venv|\.next|\.cache)\//;

/** Whether a file records the exact versions of the dependencies. */
export const isLockFile = (file: string) =>
  /(?:^|\/)(?:package-lock\.json|[\w.-]+\.lock[b]?|pnpm-lock\.yaml|pylock(?:\.[\w-]+)?\.toml|go\.sum)$/.test(
    file,
  );

/** Whether a program or somebody else probably wrote a file, such as a bundle or a lock file. */
export const isGenerated = ({ file, text }: Source): boolean =>
  foreign.test(file) ||
  isLockFile(file) ||
  text.length > LARGEST ||
  text.length / text.split('\n').length >= 300;

/** Whether a person probably wrote a file, and it holds no secrets. */
export const isWritten = (source: Source): boolean =>
  !holdsSecrets(source.file) && !isGenerated(source);

/**
 * Whether a file holds tests. LTCook went by the same names.
 * @param text Decides about a file such as `_distribution_test.py`. In Python this name can also
 * belong to a command that tests something, and then no function in it is a test.
 */
export function isTest(file: string, text?: string): boolean {
  if (/(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:^|\/)test_[^/]+$|(?:^|\/)conftest\.py$/.test(file))
    return true;
  if (!/[._-](?:test|spec)\.[^/]+$/.test(file)) return false;
  return text === undefined || !file.endsWith('.py') || /^[ \t]*(?:async )?def test/m.test(text);
}

/** Whether a file belongs to evals, benchmarks or examples. They use the code as tests do. */
export const isExample = (file: string, text?: string) =>
  /(?:^|\/)(?:evals?|benchmarks?|examples?|fixtures?|playground)\//i.test(file) &&
  !isTest(file, text);

/** Whether both lists have the same files with the same content. */
export const sameSources = (one: readonly Source[], other: readonly Source[]) =>
  one === other ||
  (one.length === other.length &&
    one.every(({ file, text }, at) => file === other[at]!.file && text === other[at]!.text));

/** Kept for the next question: what was parsed, up to this many characters of source. */
const KEPT = 40_000_000;

/** Parses files, and parses an unchanged one only once. */
export class CodeReader {
  private readonly kept = new Map<string, { text: string; code: Code | undefined }>();
  private length = 0;

  /** @param key What tells the file from others with the same path, such as its checkout. */
  read(key: string, { file, text }: Source): Code | undefined {
    if (!languageOf(file, text.slice(0, 200))) return undefined;
    const id = `${key}\0${file}`;
    const known = this.kept.get(id);
    if (known) this.kept.delete(id);
    const entry = known?.text === text ? known : { text, code: readCode(file, text) };
    this.length += text.length - (known?.text.length ?? 0);
    this.kept.set(id, entry); // < The last one in the map is the one used last.
    for (const [old, { text: gone }] of this.kept) {
      if (this.length <= KEPT || old === id) break;
      this.kept.delete(old);
      this.length -= gone.length;
    }
    return entry.code;
  }
}

/** Tests paths against globs. One that starts with `!` excludes, also everything below a folder. */
export function pathFilter(globs: readonly string[] = []): (file: string) => boolean {
  const rules = globs.map((glob) => ({
    out: glob.startsWith('!'),
    pattern: globPattern(glob.replace(/^!/, '').replace(/^\.\//, '').replace(/\/+$/, '')),
  }));
  const wanted = rules.filter(({ out }) => !out);
  return (file) =>
    !rules.some(({ out, pattern }) => out && pattern.test(file)) &&
    (wanted.length === 0 || wanted.some(({ pattern }) => pattern.test(file)));
}

/** `*` stays in a folder and `**` does not. A glob without a slash fits at any depth, as in `.gitignore`. */
function globPattern(glob: string): RegExp {
  const parts = glob.split(/(\*\*\/|\*\*|\*|\?)/).map((part) => {
    if (part === '**/') return '(?:.*/)?';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    return part === '?' ? '[^/]' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return new RegExp(`^${glob.includes('/') ? '' : '(?:.*/)?'}${parts.join('')}(?:/.*)?$`);
}
