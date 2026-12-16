/** Which common programs the repository's system has. Nothing is started to find out. */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { type Place, type Run, windowsDrive } from '../place/run.js';

/** Programs whose presence decides how an agent works in a repository. */
const common = [
  ...['git', 'gh', 'just', 'make', 'direnv'],
  ...['python3', 'python', 'uv', 'node', 'npm', 'pnpm', 'yarn', 'bun', 'deno'],
  ...['cargo', 'go', 'java', 'dotnet', 'ruby'],
  ...['docker', 'podman', 'psql', 'sqlite3', 'duckdb'],
  ...['rg', 'fd', 'jq', 'yq', 'ast-grep', 'shellcheck', 'pandoc'],
];

export interface Programs {
  found: string[];
  missing: string[];
  /** Found inside WSL, but only as a program of Windows. */
  windows: string[];
}

/** Undefined when the PATH could not be searched. */
export async function findPrograms(
  run: Run,
  place: Place,
  signal: AbortSignal,
): Promise<Programs | undefined> {
  const where =
    process.platform === 'win32' && !place.distro
      ? await onWindows(process.env)
      : await inShell(run, place, signal);
  if (!where) return undefined;
  const isWindows = (name: string) => windowsDrive(where.get(name)!) !== undefined;
  const present = common.filter((name) => where.has(name));
  return {
    found: present.filter((name) => !isWindows(name)),
    missing: common.filter((name) => !where.has(name)),
    windows: present.filter(isWindows),
  };
}

export function programLines(programs: Programs, wanted?: string): string[] {
  const line = (label: string, names: readonly string[]) => {
    const shown = names.filter((name) => !wanted || name.includes(wanted));
    return shown.length ? [`${label}: ${shown.join(', ')}`] : [];
  };
  return [
    ...line('Programs found', programs.found),
    ...line('Found only as a Windows program', programs.windows),
    ...line('Not found', programs.missing),
  ];
}

async function inShell(run: Run, place: Place, signal: AbortSignal) {
  const script = 'for name; do printf "%s\\t%s\\n" "$name" "$(command -v "$name")"; done';
  const result = await run(place, 'sh', ['-c', script, 'sh', ...common], {
    signal,
    timeoutSeconds: 10,
  });
  if (result.code !== 0) return undefined;
  const lines = result.stdout.split('\n').map((line) => line.split('\t') as [string, string?]);
  return new Map(lines.filter(([, file]) => file).map(([name, file]) => [name, file!]));
}

async function onWindows(environment: NodeJS.ProcessEnv): Promise<Map<string, string>> {
  // !! The Store's folder holds a `python3.exe` that installs Python instead of running it.
  const folders = (environment.PATH ?? environment.Path ?? '')
    .split(';')
    .filter((folder) => folder && !/\\WindowsApps\\?$/i.test(folder));
  const listed = await Promise.all(folders.map((folder) => readdir(folder).catch(() => [])));
  const names = listed.flat().filter((file) => /\.(?:exe|cmd|bat|com)$/i.test(file));
  return new Map(names.map((file) => [path.parse(file).name.toLowerCase(), file]));
}
