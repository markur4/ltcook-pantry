/** Runs Git and the GitHub CLI where a repository lives, including WSL from Windows. */
import { spawn } from 'node:child_process';

export interface Place {
  directory: string;
  /** Set when Windows reaches a repository inside this WSL distribution. */
  distro?: string;
}

export interface RunOptions {
  signal: AbortSignal;
  timeoutSeconds: number;
  input?: string;
  env?: Readonly<Record<string, string>>;
}

export interface RunResult {
  /** 127 means the command is not installed. */
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type Run = (
  place: Place,
  command: 'git' | 'gh',
  args: readonly string[],
  options: RunOptions,
) => Promise<RunResult>;

const maxOutput = 8 * 1024 * 1024;

/** Find where a path lives. A Linux path given on Windows belongs to the workspace's distribution. */
export function locate(directory: string, workspace?: Place, platform = process.platform): Place {
  if (platform !== 'win32') return { directory };
  const slashed = directory.replaceAll('\\', '/');
  const share = /^\/\/wsl(?:\.localhost|\$)\/([^/]+)(\/.*)?$/i.exec(slashed);
  if (share) return { distro: share[1]!, directory: share[2] ?? '/' };
  if (/^\/(?!\/)/.test(slashed) && workspace?.distro)
    return { distro: workspace.distro, directory: slashed };
  return { directory };
}

export function createRun(environment: NodeJS.ProcessEnv = process.env): Run {
  return (place, command, args, { signal, timeoutSeconds, input = '', env }) => {
    signal.throwIfAborted();
    const variables = {
      LC_ALL: 'C.UTF-8',
      GIT_TERMINAL_PROMPT: '0',
      GH_PROMPT_DISABLED: '1',
      ...env,
    };
    const inherited = { ...environment };
    // > A server started from a Git hook would otherwise act on that hook's repository.
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete inherited[name];

    const child = place.distro
      ? spawn(
          'wsl.exe',
          [
            ...['--distribution', place.distro, '--cd', '/', '--exec'],
            // > Linux keeps the time, so a command also ends when Windows loses track of it.
            ...['timeout', '--kill-after=5s', `${timeoutSeconds}s`],
            // > `wsl --cd` runs in `/` when a directory is missing. `env` refuses instead.
            ...['env', `--chdir=${place.directory}`],
            ...Object.entries(variables).map(([name, value]) => `${name}=${value}`),
            command,
            ...args,
          ],
          { env: inherited, windowsHide: true },
        )
      : spawn(command, args, {
          cwd: place.directory,
          env: { ...inherited, ...variables },
          windowsHide: true,
          detached: process.platform !== 'win32', // < Lets `stop` reach hooks and signers too.
        });

    return new Promise((resolve, reject) => {
      let timedOut = false;
      let overflow = false;
      const stop = () => {
        if (!child.pid) return;
        if (process.platform === 'win32')
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            // > It ended on its own in the meantime.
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
        else if (overflow) reject(new Error(`${command} produced too much output.`));
        else
          resolve({
            code: code ?? 1,
            ...output,
            timedOut: timedOut || Boolean(place.distro && (code === 124 || code === 137)),
          });
      });
    });
  };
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
