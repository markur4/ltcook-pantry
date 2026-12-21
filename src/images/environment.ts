/**
 * Finds uv and installs the Python packages of the image tools with it, once for each lock file.
 * The first image call pays for the installation, and later calls only look for a file.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Refusal } from '../tools/tool.js';
import { untilAborted } from '../web/container.js';

/** Where uv usually puts itself. A desktop app may start the server with a short `PATH`. */
function usualFolders(platform: NodeJS.Platform, home: string): string[] {
  const own = [path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin')];
  return platform === 'win32' ? own : [...own, '/opt/homebrew/bin', '/usr/local/bin'];
}

/** @returns The path of uv, or nothing where it is not installed. */
export function findUv(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string | undefined {
  const name = platform === 'win32' ? 'uv.exe' : 'uv';
  const onPath = (environment.PATH ?? '').split(path.delimiter);
  return [...onPath, ...usualFolders(platform, home)]
    .filter(Boolean)
    .map((folder) => path.join(folder, name))
    .find((file) => existsSync(file));
}

/** What uv does with the lock. The packages come as wheels, so no package runs code to install. */
const SYNC_ARGUMENTS = [
  ...['sync', '--frozen', '--no-build', '--no-dev', '--no-install-project'],
  ...['--compile-bytecode', '--link-mode', 'copy', '--no-progress'],
];

/** How many finished environments stay, so that a rollback to the older plugin finds its own. */
const KEPT = 2;

export type CommandOutcome = { ok: true } | { ok: false; timedOut: boolean; stderr: string };

/** Runs a command to its end. Tests name a stand-in. */
export type RunUv = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; seconds: number },
) => Promise<CommandOutcome>;

const runUv: RunUv = (command, args, { cwd, env, seconds }) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, env, timeout: seconds * 1_000, killSignal: 'SIGKILL', windowsHide: true },
      (error, _stdout, stderr) => {
        if (!error) return resolve({ ok: true });
        // < A program that did not start has no stderr, and the error says why.
        const text = stderr.trim() || error.message;
        resolve({ ok: false, timedOut: error.killed === true, stderr: text });
      },
    );
  });

export interface PythonEnvironment {
  /**
   * @returns The Python of the environment. The first call installs it, and calls that come
   * meanwhile wait for the same installation.
   * @throws A `Refusal` when uv cannot install the packages.
   */
  interpreter(signal: AbortSignal): Promise<string>;
}

export interface PythonEnvironmentOptions {
  /** The path of uv, as `findUv` returns it. */
  uv: string;
  /** Where environments live. Defaults to what Claude Code offers, or else a cache folder. */
  data?: string;
  /** The folder with `pyproject.toml` and `uv.lock`. Defaults to the plugin's or the checkout's. */
  project?: string;
  /** What uv inherits, and where `CLAUDE_PLUGIN_DATA` comes from. */
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  run?: RunUv;
  /** The time for an installation, for tests to shorten. */
  seconds?: number;
}

/** @returns The folder that Claude Code offers for the plugin's data, or else a cache folder. */
export function dataFolder(environment: NodeJS.ProcessEnv = process.env): string {
  return environment.CLAUDE_PLUGIN_DATA || path.join(homedir(), '.cache', 'ltcook-pantry');
}

/** The plugin has its project in `python/` next to `server/`, and a checkout at its root. */
function projectFolder(): string {
  const candidates = ['../python', '../..'].map((relative) =>
    fileURLToPath(new URL(relative, import.meta.url)),
  );
  return candidates.find((folder) => existsSync(path.join(folder, 'uv.lock'))) ?? candidates[0]!;
}

/** Keeps the newest finished environments. Windows may hold files open, so this never fails. */
async function removeOld(root: string): Promise<void> {
  try {
    const finished = await Promise.all(
      (await readdir(root)).map(async (name) => {
        const folder = path.join(root, name);
        try {
          return [{ folder, finishedAt: (await stat(path.join(folder, 'ready'))).mtimeMs }];
        } catch {
          return []; // < An installation under way, or a stray file, has no `ready`.
        }
      }),
    );
    const old = finished
      .flat()
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .slice(KEPT);
    // > `ready` goes first. Windows keeps the files of a running worker, and a folder removed only
    // > in part must not count as finished for another server that still uses it.
    const remove = ({ folder }: { folder: string }) =>
      rm(path.join(folder, 'ready'), { force: true })
        .then(() => rm(folder, { recursive: true, force: true }))
        .catch(() => {});
    await Promise.all(old.map(remove));
  } catch {
    // < Removing is a courtesy.
  }
}

/** The last lines of what uv said, where its reason usually stands. */
function lastLines(text: string, count = 5): string {
  return text.split('\n').slice(-count).join('\n');
}

export function createPythonEnvironment({
  uv,
  environment = process.env,
  platform = process.platform,
  data = dataFolder(environment),
  project = projectFolder(),
  run = runUv,
  seconds = 300,
}: PythonEnvironmentOptions): PythonEnvironment {
  const root = path.join(data, 'python');
  let folder: string | undefined;
  /** The environment for this lock, which a change of the lock replaces. */
  const where = () => {
    if (folder) return folder;
    const lock = readFileSync(path.join(project, 'uv.lock'));
    const hash = createHash('sha256').update(lock).digest('hex');
    return (folder = path.join(root, hash.slice(0, 16)));
  };
  const python = () =>
    platform === 'win32'
      ? path.join(where(), 'Scripts', 'python.exe')
      : path.join(where(), 'bin', 'python');
  let installing: Promise<string> | undefined;

  async function install(): Promise<string> {
    const target = where();
    await mkdir(root, { recursive: true });
    // > uv would use the virtual environment of the server's own session, and not ours.
    const env: NodeJS.ProcessEnv = { ...environment, UV_PROJECT_ENVIRONMENT: target };
    delete env.VIRTUAL_ENV;
    const outcome = await run(uv, SYNC_ARGUMENTS, { cwd: project, env, seconds });
    if (!outcome.ok) {
      throw new Refusal(
        outcome.timedOut
          ? `uv took longer than ${seconds} seconds to install the Python packages for the image ` +
              'tools. The first use needs a working network connection. Try again.'
          : 'uv could not install the Python packages for the image tools. ' +
              `Its last lines were:\n${lastLines(outcome.stderr)}`,
      );
    }
    await writeFile(path.join(target, 'ready'), '');
    await removeOld(root);
    return python();
  }

  return {
    async interpreter(signal) {
      signal.throwIfAborted();
      if (existsSync(path.join(where(), 'ready'))) return python();
      // > A failed installation is forgotten, so that the next call tries again.
      installing ??= install().finally(() => (installing = undefined));
      return untilAborted(installing, signal);
    },
  };
}
