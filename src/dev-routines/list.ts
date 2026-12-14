/** The dev routines of a repository as compact text for an agent's context. */
import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import * as z from 'zod';
import { excerpt, hostPath, type Place, type Run } from '../place/run.js';

export interface DevRoutineList {
  text: string;
  /** Comments or parameters were left out to stay within the budget. */
  shortened: boolean;
}

/** One line of a source. A module's dev routines stand one level deeper than its heading. */
type Entry =
  | { kind: 'group' | 'module'; depth: number; text: string }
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

/** The list for one checkout, or undefined when it defines no dev routines. */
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
  const files = await readdir(hostPath(place)).catch(() => [] as string[]);
  // > `just` also finds a justfile in a folder above. That one belongs to another project.
  const justfile = files.find((name) => /^\.?justfile$/i.test(name));
  const just = justfile ? await justSource(run, place, signal, justfile) : undefined;
  const modules = (just?.entries ?? []).flatMap((entry) =>
    entry.kind === 'module' && entry.depth === 1 ? [entry.text.slice(0, -1)] : [],
  );
  const manager =
    (['bun', 'pnpm', 'yarn'] as const).find((name) =>
      files.some((file) => file.startsWith(`${name}.lock`) || file.startsWith(`${name}-lock`)),
    ) ?? 'npm';
  const [agents, ...packages] = await Promise.all([
    agentSource(place),
    ...['', ...modules].map((folder) => packageSource(place, folder, manager)),
  ]);
  const wanted = filter?.trim().toLowerCase();
  const sources = [just, ...packages, agents]
    .filter((source) => source !== undefined)
    .map((source) =>
      !wanted || source.title.toLowerCase().includes(wanted)
        ? source
        : { ...source, entries: select(source.entries, wanted) },
    )
    .filter(({ entries, problem }) => entries.length > 0 || problem !== undefined);
  if (sources.length === 0)
    return wanted ? { text: `No dev routine matches "${filter}".`, shortened: false } : undefined;

  const there = await run.commandLine(place, '<command>');
  const opening = [
    'Dev routines in this repository. Check here before you write a script.',
    ...(place.distro
      ? [`The repository is inside WSL. From this session, run a command there with: ${there}`]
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
// == Sources

async function justSource(
  run: Run,
  place: Place,
  signal: AbortSignal,
  title: string,
): Promise<Source> {
  // > `--list` reads the recipes and runs nothing. `--no-dotenv` leaves `.env` unread.
  const result = await run(
    place,
    'just',
    ['--list', '--list-submodules', '--no-dotenv', '--color', 'never'],
    { signal, timeoutSeconds: 20 },
  );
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
    ? { title, runWith: 'just <recipe>', entries: parseJustList(result.stdout) }
    : { title, entries: [], problem };
}

/** The lines of `just --list`: four spaces per level, groups in brackets, modules with a colon. */
function parseJustList(list: string): Entry[] {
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
      entries.push({ kind: 'module', depth, text });
      modules.push(text.slice(0, -1));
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
    runWith: `${program} run <script>${folder ? `, in ${folder}/` : ''}`,
    namesOnly: true,
    entries: names.map((name) => ({ kind: 'devRoutine', depth: 1, name, signature: name })),
  };
}

/** Scripts that agents keep for recurring procedures. */
async function agentSource(place: Place): Promise<Source | undefined> {
  const title = 'agents/dev/';
  let files: Dirent[];
  try {
    files = await readdir(hostPath(place, 'agents/dev'), { withFileTypes: true });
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
      const comment = await firstComment(hostPath(place, 'agents/dev', name));
      return { kind: 'devRoutine', depth: 1, name, signature: name, comment };
    }),
  );
  return { title, runWith: 'agents/dev/<file>', entries };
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
