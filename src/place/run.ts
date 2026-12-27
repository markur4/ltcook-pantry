/** Runs programs where a repository lives, including WSL from Windows. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { release } from 'node:os';
import path from 'node:path';
import { createWslHelper, taskkill, type WslCommand, type WslHelper } from './wsl-helper.js';

export interface Place {
  directory: string;
  /** Set when Windows reaches a repository inside this WSL distribution. */
  distro?: string;
  /** For a folder of Windows itself: the distribution that a Linux path named beside it belongs to. */
  linuxPathsIn?: string;
}

export interface RunOptions {
  signal: AbortSignal;
  timeoutSeconds: number;
  input?: string;
  env?: Readonly<Record<string, string>>;
  /** How many characters of output are too many. */
  maxOutput?: number;
}

export interface RunResult {
  /** 127 means the program was not found. `searched` then says where the pantry looked. */
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** How many seconds the command had, when it ran out of time. */
  seconds?: number;
  /** With code 127: the PATH that was searched and how to fix it, as sentences for the agent. */
  searched?: string;
}

/** "within 30 seconds", for a message about a command that ran out of time. */
export const inItsTime = ({ seconds }: Pick<RunResult, 'seconds'>) =>
  seconds === undefined ? 'in time' : `within ${seconds} seconds`;

/** Why a command was stopped before its end. */
export class TooMuchOutput extends Error {
  constructor(command: string) {
    super(`${command} produced too much output.`);
  }
}

export interface Run {
  (place: Place, command: string, args: readonly string[], options: RunOptions): Promise<RunResult>;
  /** How an agent starts `command` in a place from its own terminal. */
  commandLine(place: Place, command: string): Promise<string>;
}

/** How to ask the user's shell for its PATH. Tests name a stand-in shell. */
export interface ShellLookup {
  /** Defaults to the login shell that the user database names. */
  shell?: string;
  timeoutSeconds?: number;
}

/** The PATH commands get in one place. Without `path` they keep the inherited one. */
interface SearchPath {
  path?: string;
  /** The shell that told the PATH. */
  shell?: string;
  /** Why the shell did not tell its PATH. */
  problem?: string;
}

const mostOutput = 8 * 1024 * 1024;
const pathMarker = /<<pantry-path:(.*):pantry-path>>/g;
const shellMarker = /<<pantry-shell:(.*):pantry-shell>>/;

/**
 * Find where a path lives. A Linux path given on Windows belongs to the workspace's distribution, or
 * to the one that `sessionPlace` found for a workspace on a Windows drive. There, a path that exists
 * on Windows stays there, also when another path of the same call needs WSL.
 */
export function locate(directory: string, workspace?: Place, platform = process.platform): Place {
  if (platform !== 'win32') return { directory };
  const slashed = directory.replaceAll('\\', '/');
  const share = /^\/\/wsl(?:\.localhost|\$)\/([^/]+)(\/.*)?$/i.exec(slashed);
  if (share) return { distro: share[1]!, directory: share[2] ?? '/' };
  if (/^\/(?!\/)/.test(slashed) && workspace) {
    if (workspace.distro) return { distro: workspace.distro, directory: slashed };
    // > Programs start on Windows here, so they get its own name for the drive.
    const drive = windowsDrive(slashed);
    if (drive) return { ...workspace, directory: drive };
    if (workspace.linuxPathsIn && !existsSync(slashed))
      return { distro: workspace.linuxPathsIn, directory: slashed };
  }
  return workspace?.linuxPathsIn
    ? { directory, linuxPathsIn: workspace.linuxPathsIn }
    : { directory };
}

/** The variables that a command gets, and the inherited ones without those of a Git hook. */
function environmentFor(
  environment: NodeJS.ProcessEnv,
  env: RunOptions['env'],
  path: string | undefined,
) {
  const variables = {
    LC_ALL: 'C.UTF-8',
    GIT_TERMINAL_PROMPT: '0',
    GH_PROMPT_DISABLED: '1',
    ...(path !== undefined && { PATH: path }),
    ...env,
  };
  const inherited = { ...environment };
  // > A server started from a Git hook would otherwise act on that hook's repository.
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete inherited[name];
  return { variables, inherited };
}

/** The command line that Linux runs inside WSL. */
function wslCommandLine(
  place: Place,
  command: string,
  args: readonly string[],
  variables: NodeJS.ProcessEnv,
  timeoutSeconds: number,
): string[] {
  return [
    // > Linux keeps the time, so a command also ends when Windows loses track of it.
    ...['timeout', '--kill-after=5s', `${timeoutSeconds}s`],
    // > `wsl --cd` runs in `/` when a directory is missing. `env` refuses instead.
    ...['env', `--chdir=${place.directory}`],
    ...Object.entries(variables).map(([name, value]) => `${name}=${value}`),
    command,
    ...args,
  ];
}

const ranOutOfTime = (code: number | null) => code === 124 || code === 137; // < As `timeout` says.
const timing = (isLate: boolean, timeoutSeconds: number) =>
  isLate ? { timedOut: true, seconds: timeoutSeconds } : { timedOut: false };

/** Starts the program itself, inside WSL when the place is a distribution. */
function spawnProgram(
  place: Place,
  command: string,
  args: readonly string[],
  inWsl: readonly string[],
  inherited: NodeJS.ProcessEnv,
  variables: NodeJS.ProcessEnv,
): ChildProcessWithoutNullStreams {
  return place.distro
    ? spawn('wsl.exe', ['--distribution', place.distro, '--cd', '/', '--exec', ...inWsl], {
        env: inherited,
        windowsHide: true,
      })
    : spawn(command, args, {
        cwd: place.directory,
        env: { ...inherited, ...variables },
        windowsHide: true,
        detached: process.platform !== 'win32', // < Lets `stop` reach hooks and signers too.
      });
}

/** Waits for the program to end. The time limit, the output limit and an abort stop it. */
function waitForEnd(
  child: ChildProcessWithoutNullStreams,
  place: Place,
  command: string,
  { signal, timeoutSeconds, input, maxOutput }: WslCommand,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    let overflow = false;
    let insist: NodeJS.Timeout | undefined;
    const signalAll = (name: 'SIGTERM' | 'SIGKILL') => {
      try {
        process.kill(-child.pid!, name);
      } catch {
        // > It ended on its own in the meantime.
      }
    };
    const stop = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') taskkill(child.pid);
      else {
        signalAll('SIGTERM'); // < Lets Git remove its lock files, as `timeout` does in WSL.
        insist ??= setTimeout(() => signalAll('SIGKILL'), 5000);
      }
    };
    const timer = setTimeout(
      () => {
        timedOut = true;
        stop();
      },
      (timeoutSeconds + (place.distro ? 10 : 0)) * 1000,
    );
    signal.addEventListener('abort', stop, { once: true });
    const settle = () => {
      clearTimeout(timer);
      clearTimeout(insist);
      signal.removeEventListener('abort', stop);
    };

    const output = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const) {
      child[name].setEncoding('utf8').on('data', (text: string) => {
        if (output[name].length + text.length > maxOutput) {
          overflow = true;
          stop();
        } else output[name] += text;
      });
    }
    child.stdin.on('error', () => {}); // < The command may end without reading its input.
    child.stdin.end(input);
    child.on('error', (error: NodeJS.ErrnoException) => {
      settle();
      if (error.code === 'ENOENT') resolve({ code: 127, ...output, timedOut: false });
      else reject(error);
    });
    child.on('close', (code) => {
      settle();
      if (signal.aborted) reject(signal.reason);
      else if (overflow) reject(new TooMuchOutput(command));
      else
        resolve({
          code: code ?? 1,
          ...output,
          ...timing(timedOut || Boolean(place.distro && ranOutOfTime(code)), timeoutSeconds),
        });
    });
  });
}

/**
 * Commands get the PATH of the user's interactive shell, so that they find the
 * same programs as in a terminal. Pass `false` to keep the inherited PATH.
 */
export function createRun(
  environment: NodeJS.ProcessEnv = process.env,
  lookup: ShellLookup | false = {},
): Run {
  // !! Windows looks for a program in the working directory first, so a `just.exe` in an opened
  // !! repository would run. The variable counts only in the environment of this process, so
  // !! setting it in `environment` would not help.
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';
  const searchPaths = new Map<string, Promise<SearchPath>>();
  const helpers = new Map<string, WslHelper>();

  /** Asked once per place, because start-up files can be slow. */
  function searchPath(place: Place): Promise<SearchPath> {
    const key = place.distro ?? '';
    let found = searchPaths.get(key);
    if (!found) {
      // > Windows itself has no start-up file that extends the PATH.
      const inherited = lookup === false || (!place.distro && process.platform === 'win32');
      found = inherited ? Promise.resolve({}) : askShell(place, lookup);
      searchPaths.set(key, found);
    }
    return found;
  }

  async function askShell(
    place: Place,
    { shell, timeoutSeconds = 10 }: ShellLookup,
  ): Promise<SearchPath> {
    const named = shell
      ? `'${shell.replaceAll("'", `'\\''`)}'`
      : '$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f7)';
    // > Only an interactive shell reads the start-up file in which most users extend the PATH.
    // > printenv prints what the shell hands to its programs. Shells differ in how they
    // > expand "$PATH" themselves: for fish it is a list.
    const script =
      `shell=${named}; shell="\${shell:-\${SHELL:-/bin/sh}}"; ` +
      'printf "<<pantry-shell:%s:pantry-shell>>\\n" "$shell"; ' +
      `exec "$shell" -ic 'printf "\\n<<pantry-path:"; printenv PATH | tr -d "\\n"; printf ":pantry-path>>\\n"'`;
    try {
      const result = await start({ ...place, directory: '/' }, 'sh', ['-c', script], {
        signal: AbortSignal.timeout((timeoutSeconds + 30) * 1000),
        timeoutSeconds,
      });
      // > Start-up files may print anything. Only the last marker is the shell's answer.
      const path = [...result.stdout.matchAll(pathMarker)].at(-1)?.[1];
      if (path) return { path, shell: shellMarker.exec(result.stdout)?.[1] };
      return {
        problem: result.timedOut
          ? `the shell did not finish ${inItsTime({ seconds: timeoutSeconds })}`
          : `the shell printed no PATH (exit status ${result.code})`,
      };
    } catch {
      return { problem: 'the shell could not be started' };
    }
  }

  /** The answer of the helper for a command inside WSL, or nothing when it gives none. */
  async function askHelper(
    distro: string,
    inWsl: readonly string[],
    command: string,
    limits: WslCommand,
    path: string | undefined,
    inherited: NodeJS.ProcessEnv,
  ): Promise<RunResult | undefined> {
    let helper = helpers.get(distro);
    if (!helper) helpers.set(distro, (helper = createWslHelper({ distro, path, env: inherited })));
    const answer = await helper(inWsl, limits);
    limits.signal.throwIfAborted();
    if (answer?.overflow) throw new TooMuchOutput(command);
    if (!answer) return undefined;
    const { code, stdout, stderr } = answer;
    return { code, stdout, stderr, ...timing(ranOutOfTime(code), limits.timeoutSeconds) };
  }

  /** With `helped`, a command inside WSL goes through the helper, which needs the PATH first. */
  async function start(
    place: Place,
    command: string,
    args: readonly string[],
    { signal, timeoutSeconds, input = '', env, maxOutput = mostOutput }: RunOptions,
    path?: string,
    helped = false,
  ): Promise<RunResult> {
    signal.throwIfAborted();
    const { variables, inherited } = environmentFor(environment, env, path);
    const inWsl = wslCommandLine(place, command, args, variables, timeoutSeconds);
    const limits = { signal, timeoutSeconds, input, maxOutput };
    if (place.distro && helped) {
      const answer = await askHelper(place.distro, inWsl, command, limits, path, inherited);
      if (answer) return answer;
    }

    const child = spawnProgram(place, command, args, inWsl, inherited, variables);
    return waitForEnd(child, place, command, limits);
  }

  const run = async (
    place: Place,
    command: string,
    args: readonly string[],
    options: RunOptions,
  ): Promise<RunResult> => {
    options.signal.throwIfAborted();
    const found = await searchPath(place);
    const result = await start(place, command, args, options, found.path, true);
    return result.code === 127 ? { ...result, searched: searched(place, found) } : result;
  };
  return Object.assign(run, {
    async commandLine(place: Place, command: string): Promise<string> {
      if (!place.distro) return command;
      const { shell } = await searchPath(place);
      const directory = /^[\w@%+=:,./-]+$/.test(place.directory)
        ? place.directory
        : `"${place.directory}"`;
      // > Git Bash rewrites an argument that starts with a slash. So the shell goes by its
      // > name, and the directory stands inside the quotes.
      const inShell = shell ? `${shell.split('/').at(-1)} -ic` : 'sh -lc';
      return `wsl.exe -d ${place.distro} -- ${inShell} 'cd ${directory} && ${command}'`;
    },
  });
}

/**
 * The same for a program that an agent waits for. It looks for a command on the inherited PATH first,
 * and starts the interactive shell only when it is not there, because that takes longer than most commands.
 * !! Only for commands that change nothing and that every version answers alike, such as `git grep`. One that
 * ends with 127 itself runs a second time. A program on the inherited PATH wins also when it does not work, such
 * as `/usr/bin/git` on a Mac without the developer tools.
 */
export function createQuickRun(
  environment: NodeJS.ProcessEnv = process.env,
  lookup: ShellLookup = {},
): Run {
  const quick = createRun(environment, false);
  const thorough = createRun(environment, lookup);
  return Object.assign(
    async (...call: Parameters<Run>) => {
      const result = await quick(...call);
      return result.code === 127 ? thorough(...call) : result;
    },
    { commandLine: thorough.commandLine },
  );
}

/**
 * The share with the files of WSL. Windows has `\\wsl.localhost` since build 21354, which Windows 10
 * never got. Newer ones know the old name too, but there it can also be a computer in the network.
 */
export function wslShare(platform = process.platform, build = release()): string {
  const isOld = platform === 'win32' && Number(build.split('.')[2]) < 21_354;
  return isOld ? '\\\\wsl$' : '\\\\wsl.localhost';
}

/** The path under which this process reads the files of a place. */
export function hostPath(place: Place, ...parts: string[]): string {
  if (!place.distro) return path.join(place.directory, ...parts);
  const folders = [place.directory, ...parts].flatMap((part) => part.split('/')).filter(Boolean);
  return windowsDrive(`/${folders.join('/')}`) ?? [wslShare(), place.distro, ...folders].join('\\');
}

/**
 * How Windows names a folder on one of its own drives, when WSL calls it `/mnt/c/menu`.
 * Windows refuses to read its drives through the share of a distribution. WSL mounts them
 * below `/mnt`, unless its settings name another folder.
 */
export function windowsDrive(directory: string): string | undefined {
  const [, drive, below = ''] = /^\/mnt\/([a-z])(?:\/(.*))?$/.exec(directory) ?? [];
  return drive && `${drive.toUpperCase()}:\\${below.replaceAll('/', '\\')}`;
}

function searched(place: Place, { path, problem }: SearchPath): string {
  const where = place.distro ? ` in WSL (${place.distro})` : '';
  if (path !== undefined)
    return (
      `The pantry searched the PATH of your interactive shell${where}. ` +
      'Install the program or add its directory to that PATH, then restart the session.'
    );
  if (problem !== undefined)
    return (
      `The pantry could not read the PATH of your interactive shell${where}, because ${problem}. ` +
      'It searched the default PATH instead.'
    );
  return 'The pantry searched the PATH it was started with.';
}

/** Whether a process of this system still runs, also one of another user. */
export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The end of a command's output with credentials removed, for showing to an agent. */
export function excerpt({ stdout, stderr }: Pick<RunResult, 'stdout' | 'stderr'>): string {
  return `${stdout}\n${stderr}`
    .replace(/\/\/[^\s/]+@/g, '//***@')
    .replace(/\b(?:gh[opusr]_|github_pat_)\w+/g, '***')
    .replace(/\b(bearer|basic)\s+\S+/gi, '$1 ***')
    .replace(/\b(token)\s+\S{20,}/gi, '$1 ***')
    .replace(/\b([\w-]*(?:token|password|secret|api[_-]?key)["']?\s*[=:]\s*)\S+/gi, '$1***')
    .trim()
    .slice(-2000);
}
