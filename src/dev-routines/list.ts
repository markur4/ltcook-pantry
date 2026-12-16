/** The dev routines of a repository as compact text for an agent's context. */
import type { Dirent } from 'node:fs';
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { excerpt, hostPath, type Place, type Run } from '../place/run.js';

export interface DevRoutineList {
  text: string;
  /** Comments or parameters were left out to stay within the budget. */
  shortened: boolean;
}

/** One line of a source. A module's dev routines stand one level deeper than its heading. */
type Entry =
  | { kind: 'group'; depth: number; text: string }
  // > The folder holds the module's file, named from the root.
  | { kind: 'module'; depth: number; text: string; folder: string }
  // > The name is what a caller types, so it includes the modules: `data weigh`.
  | { kind: 'devRoutine'; depth: number; name: string; signature: string; comment?: string };

interface Source {
  /** Where the dev routines are defined, such as `justfile`. */
  title: string;
  /** How to run one, such as `just <recipe>`. */
  runWith?: string;
  entries: Entry[];
  /** The dev routines have nothing but a name, so they always share one line. */
  namesOnly?: boolean;
  /** Why the source could not be read. Its dev routines are unknown then, not absent. */
  problem?: string;
}

const levels = ['full', 'signatures', 'names'] as const;
type Level = (typeof levels)[number];

/**
 * The list for one checkout, or undefined when it defines no dev routines. A place below
 * the root shows its own dev routines first. All paths in the text start at the root.
 */
export async function listDevRoutines({
  run,
  place,
  signal,
  filter,
  budget = 6000,
}: {
  run: Run;
  place: Place;
  signal: AbortSignal;
  /** Keeps the dev routines whose line, group, module or source contains this text. */
  filter?: string;
  /** The most characters the text may have. */
  budget?: number;
}): Promise<DevRoutineList | undefined> {
  const root = (await checkoutRoot(place)) ?? place;
  const within = relative(root, place.directory);
  const found = await Promise.all(
    (within ? [within, ''] : ['']).map((folder) => sourcesIn(run, root, folder, signal)),
  );
  const wanted = filter?.trim().toLowerCase();
  const sources = found
    .flat()
    // > The package file of a module can also belong to the session's own folder.
    .filter(({ title }, index, all) => all.findIndex((other) => other.title === title) === index)
    .map((source) =>
      !wanted || source.title.toLowerCase().includes(wanted)
        ? source
        : { ...source, entries: select(source.entries, wanted) },
    )
    .filter(({ entries, problem }) => entries.length > 0 || problem !== undefined);
  if (sources.length === 0)
    return wanted ? { text: `No dev routine matches "${filter}".`, shortened: false } : undefined;

  const there = await run.commandLine(root, '<command>');
  const opening = [
    'Dev routines in this repository. Check here before you write a script.',
    ...(root.distro
      ? [`The repository is inside WSL. From this session, run a command there with: ${there}`]
      : within
        ? [
            // > Windows PowerShell 5 knows no `&&`.
            `This session is in ${within}/. Run a command from the root with: cd "${root.directory}"; <command>`,
          ]
        : []),
  ];
  let text = '';
  for (const level of levels) {
    const closing = {
      full: [],
      signatures: ['Comments are left out to save space. A filter shows them.'],
      names: ['Parameters and comments are left out to save space. A filter shows them.'],
    }[level];
    text = [...opening, ...sources.flatMap((source) => render(source, level)), ...closing].join(
      '\n',
    );
    if (text.length <= budget) return { text, shortened: level !== 'full' };
  }
  const cut = text.slice(0, budget - 60);
  return {
    text: `${cut.slice(0, cut.lastIndexOf('\n'))}\nThe list is cut here. A filter shows the rest.`,
    shortened: true,
  };
}

// ===============================================================
// == Places

/** The folder with the `.git` entry at or above a place. Looking for it starts no program. */
async function checkoutRoot(place: Place): Promise<Place | undefined> {
  const { dirname } = place.distro ? path.posix : path;
  let { directory } = place;
  for (;;) {
    const here = { ...place, directory };
    const isRoot = await access(hostPath(here, '.git')).then(
      () => true,
      () => false,
    );
    if (isRoot) return here;
    if (dirname(directory) === directory) return undefined;
    directory = dirname(directory);
  }
}

/** A path as seen from a place, with slashes and without a leading `./`. */
function relative(place: Place, target: string): string {
  return (place.distro ? path.posix : path)
    .relative(place.directory, target)
    .replaceAll(path.sep, '/');
}

const inFolder = (folder: string) => (folder ? `, in ${folder}/` : '');

// ===============================================================
// == Sources

/** The sources in one folder of the checkout. The empty name is the root. */
async function sourcesIn(
  run: Run,
  root: Place,
  folder: string,
  signal: AbortSignal,
): Promise<Source[]> {
  let files: string[] = [];
  let just: Source | undefined;
  try {
    files = await readdir(hostPath(root, folder));
  } catch (error) {
    const title = folder ? `${folder}/justfile` : 'justfile';
    if (!isMissing(error)) just = { title, entries: [], problem: 'The folder cannot be read.' };
  }
  // > `just` also finds a justfile in a folder above. That one belongs to another project.
  const justfile = files.find((name) => /^\.?justfile$/i.test(name));
  if (justfile) just = await justSource(run, root, folder, signal, justfile);
  const modules = (just?.entries ?? []).flatMap((entry) =>
    entry.kind === 'module' && entry.depth === 1 && !entry.folder.startsWith('..')
      ? [entry.folder]
      : [],
  );
  const manager =
    managerOf(files) ??
    (folder ? managerOf(await readdir(hostPath(root, '')).catch(() => [])) : undefined) ??
    ('npm' as const);
  const [agents, ...packages] = await Promise.all([
    agentSource(root, folder),
    ...[folder, ...modules].map((name) => packageSource(root, name, manager)),
  ]);
  return [just, ...packages, agents].filter((source) => source !== undefined);
}

function managerOf(files: readonly string[]) {
  return (['bun', 'pnpm', 'yarn'] as const).find((name) =>
    files.some((file) => file.startsWith(`${name}.lock`) || file.startsWith(`${name}-lock`)),
  );
}

async function justSource(
  run: Run,
  root: Place,
  folder: string,
  signal: AbortSignal,
  justfile: string,
): Promise<Source> {
  const join = (place: Place, name: string) =>
    (place.distro ? path.posix : path).join(place.directory, name);
  const place = { ...root, directory: join(root, folder) };
  const title = folder ? `${folder}/${justfile}` : justfile;
  // > Both calls read the recipes and run nothing. `--no-dotenv` leaves `.env` unread.
  const just = (...args: string[]) =>
    run(place, 'just', [...args, '--no-dotenv', '--color', 'never'], {
      signal,
      timeoutSeconds: 20,
    });
  const [result, dumped] = await Promise.all([
    just('--list', '--list-submodules'),
    just('--dump', '--dump-format', 'json'),
  ]);
  const firstError = result.stderr.split('\n').find((line) => line.trim()) ?? '';
  const problem =
    result.code === 127
      ? `\`just\` was not found. ${result.searched ?? ''}`.trim()
      : result.timedOut
        ? '`just --list` did not answer within 20 s.'
        : result.code !== 0
          ? `\`just --list\` failed: ${excerpt({ stdout: '', stderr: firstError }).slice(0, 200)}`
          : undefined;
  return problem === undefined
    ? {
        title,
        runWith: `just <recipe>${inFolder(folder)}`,
        entries: parseJustList(result.stdout, folder, moduleFiles(root, dumped.stdout)),
      }
    : { title, entries: [], problem };
}

interface Module {
  source?: string | null;
  modules?: Record<string, Module>;
}
const moduleSchema: z.ZodType<Module> = z.object({
  source: z.string().nullish(),
  modules: z
    .record(
      z.string(),
      z.lazy(() => moduleSchema),
    )
    .optional(),
});

/**
 * The file of each module by the module's complete name, such as `prep sink`. Empty when
 * this version of `just` does not name them.
 */
function moduleFiles(root: Place, dump: string): Map<string, string> {
  const files = new Map<string, string>();
  const visit = ({ modules = {} }: Module, above: string[]) => {
    for (const [name, module] of Object.entries(modules)) {
      const names = [...above, name];
      if (module.source) files.set(names.join(' '), relative(root, module.source));
      visit(module, names);
    }
  };
  try {
    visit(moduleSchema.parse(JSON.parse(dump)), []);
  } catch {
    // > The list is complete without the files.
  }
  return files;
}

/** The lines of `just --list`: four spaces per level, groups in brackets, modules with a colon. */
function parseJustList(
  list: string,
  folder: string,
  moduleFiles: ReadonlyMap<string, string>,
): Entry[] {
  const entries: Entry[] = [];
  const modules: string[] = []; // < The modules around the current line, from the outside in.
  let above: string | undefined; // < `just` prints a long comment on a line of its own.
  for (const line of list.split('\n')) {
    const indent = line.length - line.trimStart().length;
    const text = line.trim();
    if (!text || indent === 0) continue; // < The heading "Available recipes:".
    const depth = Math.round(indent / 4);
    modules.splice(Math.max(depth - 1, 0)); // < Leave the modules that ended above this line.
    if (text.startsWith('#')) above = text.replace(/^#\s*/, '');
    else if (/^\[.*\]$/.test(text)) entries.push({ kind: 'group', depth, text });
    else if (/^[A-Za-z_][\w-]*:$/.test(text)) {
      modules.push(text.slice(0, -1));
      // > Agents looked for a module's recipe in the root justfile, so the heading names the file.
      const file = moduleFiles.get(modules.join(' '));
      entries.push({
        ...{ kind: 'module', depth },
        text: file ? `${text} (${file})` : text,
        folder: file
          ? file.slice(0, Math.max(file.lastIndexOf('/'), 0))
          : path.posix.join(folder, ...modules),
      });
    } else {
      const [own = '', ...comment] = text.split(/\s+# /);
      const described = comment.join(' # ') || above;
      // > Agents read an indented `weigh` as `just weigh`, which fails. They get the complete name.
      const signature = [...modules, own].join(' ');
      const name = [...modules, own.split(/\s/)[0]].join(' ');
      entries.push({ kind: 'devRoutine', depth, name, signature, comment: described });
      above = undefined;
    }
  }
  return entries;
}

const packageFile = z.object({
  scripts: z.record(z.string(), z.unknown()).optional(),
  packageManager: z.string().optional(),
});

async function packageSource(
  place: Place,
  folder: string,
  manager: string,
): Promise<Source | undefined> {
  const title = folder ? `${folder}/package.json` : 'package.json';
  let text: string;
  try {
    text = await readFile(hostPath(place, folder, 'package.json'), 'utf8');
  } catch (error) {
    return isMissing(error) ? undefined : { title, entries: [], problem: 'It cannot be read.' };
  }
  let read;
  try {
    read = packageFile.parse(JSON.parse(text));
  } catch {
    return { title, entries: [], problem: 'It is not a valid package file.' };
  }
  const names = Object.keys(read.scripts ?? {});
  if (names.length === 0) return undefined;
  const program = read.packageManager?.split('@')[0] || manager;
  return {
    title,
    runWith: `${program} run <script>${inFolder(folder)}`,
    namesOnly: true,
    entries: names.map((name) => ({ kind: 'devRoutine', depth: 1, name, signature: name })),
  };
}

/** Scripts that agents keep for recurring procedures. */
async function agentSource(root: Place, folder: string): Promise<Source | undefined> {
  const title = folder ? `${folder}/agents/dev/` : 'agents/dev/';
  let files: Dirent[];
  try {
    files = await readdir(hostPath(root, title), { withFileTypes: true });
  } catch (error) {
    return isMissing(error) ? undefined : { title, entries: [], problem: 'It cannot be read.' };
  }
  const scripts = files
    .filter((file) => file.isFile() && !/^\.|\.(?:md|txt|json|ya?ml|toml|lock)$/i.test(file.name))
    .map(({ name }) => name)
    .sort();
  if (scripts.length === 0) return undefined;
  const entries = await Promise.all(
    scripts.map(async (name): Promise<Entry> => {
      const comment = await firstComment(hostPath(root, title, name));
      return { kind: 'devRoutine', depth: 1, name, signature: name, comment };
    }),
  );
  return { title, runWith: `agents/dev/<file>${inFolder(folder)}`, entries };
}

/** What a script says about itself before its code starts. */
async function firstComment(file: string): Promise<string | undefined> {
  const start = (await readFile(file, 'utf8').catch(() => '')).slice(0, 2000);
  let metadata = false; // < A `# /// script` block lists dependencies and describes nothing.
  for (const line of start.split('\n').slice(0, 20)) {
    const text = line.trim();
    if (/^#\s*\/\/\//.test(text)) metadata = !metadata;
    if (!text || text.startsWith('#!') || metadata || /^#\s*\/\/\//.test(text)) continue;
    const comment = /^(?:#+|\/\/+|\/\*+|\*|"""|'''|--|<#)\s*(.*?)\s*(?:\*\/|"""|''')?$/.exec(text);
    if (!comment) return undefined;
    if (comment[1]) return comment[1];
  }
  return undefined;
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

// ===============================================================
// == Text

/** The dev routines that contain the text, or stand below a heading that does, with those headings. */
function select(entries: readonly Entry[], wanted: string): Entry[] {
  const kept = new Set<Entry>();
  // > The headings that apply to the current line.
  const above: Extract<Entry, { kind: 'group' | 'module' }>[] = [];
  for (const entry of entries) {
    while (above.length > 0) {
      const heading = above.at(-1)!;
      // > A group holds the lines of its own level. A module holds the level below.
      const holds =
        heading.depth < entry.depth ||
        (heading.depth === entry.depth && heading.kind === 'group' && entry.kind !== 'group');
      if (holds) break;
      above.pop();
    }
    if (entry.kind !== 'devRoutine') {
      above.push(entry);
      continue;
    }
    const lines = [`${entry.signature} ${entry.comment ?? ''}`, ...above.map(({ text }) => text)];
    if (lines.some((line) => line.toLowerCase().includes(wanted)))
      for (const line of [...above, entry]) kept.add(line);
  }
  return entries.filter((entry) => kept.has(entry));
}

function render(source: Source, level: Level): string[] {
  const { title, runWith, entries, problem } = source;
  const head =
    problem === undefined ? `${title}, run with: ${runWith}` : `${title}: unknown. ${problem}`;
  const indent = (depth: number) => '    '.repeat(depth);
  if (level !== 'names' && !source.namesOnly)
    return [
      head,
      ...entries.map((entry) => {
        if (entry.kind !== 'devRoutine') return indent(entry.depth) + entry.text;
        const comment = level === 'full' && entry.comment ? `  # ${entry.comment}` : '';
        return indent(entry.depth) + entry.signature + comment;
      }),
    ];

  // -- Names only: each heading takes the names below it onto its own line.
  const lines: { depth: number; text: string; names: string[]; takes: number }[] = [];
  for (const entry of entries) {
    const last = lines.at(-1);
    if (entry.kind !== 'devRoutine') {
      const takes = entry.kind === 'module' ? entry.depth + 1 : entry.depth;
      lines.push({ depth: entry.depth, text: entry.text, names: [], takes });
    } else if (last?.takes === entry.depth) last.names.push(entry.name);
    else lines.push({ depth: entry.depth, text: '', names: [entry.name], takes: entry.depth });
  }
  return [
    head,
    ...lines.map(
      ({ depth, text, names }) =>
        indent(depth) + [text, names.join(', ')].filter(Boolean).join(' '),
    ),
  ];
}
