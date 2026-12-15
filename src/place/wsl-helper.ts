/**
 * Runs commands inside WSL through one process that stays there. From Windows, every start of
 * `wsl.exe` takes about 200 ms, and a single Deliver call runs a dozen commands.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';

export interface WslAnswer {
  code: number;
  stdout: string;
  stderr: string;
  /** The command was stopped, because it printed more than `maxOutput` characters. */
  overflow?: boolean;
}

export interface WslCommand {
  signal: AbortSignal;
  /** Only for a helper that stopped answering. The command itself brings its own time limit. */
  timeoutSeconds: number;
  input: string;
  maxOutput: number;
}

/** Answers `undefined` without running anything when no helper can start, such as without Node.js. */
export type WslHelper = (
  command: readonly string[],
  options: WslCommand,
) => Promise<WslAnswer | undefined>;

/** Ends a program on Windows together with what it started, as `wsl.exe` starts a second one. */
export function taskkill(pid: number): void {
  spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
}

// ===============================================================
// == Inside WSL

/** Hands over each complete line. `readline` would also split at U+2028, which JSON leaves as is. */
function eachLine(stream: Readable, take: (line: string) => void): void {
  let rest: string[] = [];
  stream.setEncoding('utf8').on('data', (text: string) => {
    const [first, ...others] = text.split('\n');
    rest.push(first!);
    for (const next of others) {
      take(rest.join(''));
      rest = [next];
    }
  });
}

/**
 * The helper itself. Node.js gets it as text, so it can use nothing from outside its own body.
 * It ends when its input does and the commands that still run have finished.
 */
async function serve(readLines: typeof eachLine): Promise<void> {
  const { spawn } = await import('node:child_process');
  const running = new Map<number, ChildProcess>();
  const say = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
  process.stdout.on('error', () => {}); // < Windows may be gone. A push still finishes.
  readLines(process.stdin, (line) => {
    const { id, command, input, maxOutput } = JSON.parse(line);
    if (!command) {
      running.get(id)?.kill(); // < `timeout` passes this on, and insists after 5 s.
      return;
    }
    const child = spawn(command[0], command.slice(1), { cwd: '/' });
    running.set(id, child);
    const output = { stdout: '', stderr: '' };
    let overflow = false;
    for (const name of ['stdout', 'stderr'] as const)
      child[name].setEncoding('utf8').on('data', (text: string) => {
        if (output[name].length + text.length > maxOutput) {
          overflow = true;
          child.kill();
        } else output[name] += text;
      });
    const finish = (code: number | null) => {
      if (!running.delete(id)) return;
      say({ id, code: code ?? 1, ...output, overflow });
      child.stdout.destroy();
      child.stderr.destroy();
    };
    child.stdin.on('error', () => {}); // < The command may end without reading its input.
    child.stdin.end(input);
    child.on('error', () => finish(127));
    child.on('close', finish);
    // > A program in the background, such as a shared SSH connection, can hold the output open.
    // > Node.js reads what is left between a timer and `setImmediate`, also after a busy moment.
    child.on('exit', (code) => setTimeout(() => setImmediate(finish, code), 200));
  });
  say({ ready: true });
}

// ===============================================================
// == On Windows

interface Helper {
  /** Nothing more can be sent to it. */
  ended: boolean;
  run(command: readonly string[], options: WslCommand): Promise<WslAnswer>;
}

/**
 * Starts the helper with the first command, and again when it has ended in the meantime.
 * `path` is the PATH on which WSL looks for Node.js, and which the commands inherit.
 */
export function createWslHelper({
  distro,
  path,
  env,
  idleSeconds = 60,
}: {
  distro: string;
  path?: string;
  env: NodeJS.ProcessEnv;
  /** Without work for this long, the helper ends, because it would keep WSL running. */
  idleSeconds?: number;
}): WslHelper {
  let opened: Promise<Helper | undefined> | undefined;
  return async (command, options) => {
    for (;;) {
      const pending = (opened ??= open());
      const helper = await pending;
      options.signal.throwIfAborted();
      if (!helper) return undefined; // < Stays so, as every further try would take its time.
      if (!helper.ended) return helper.run(command, options);
      // > Callers that waited for the same dead helper must not drop the one that replaced it.
      if (opened === pending) opened = undefined;
    }
  };

  function open(): Promise<Helper | undefined> {
    const child = spawn(
      'wsl.exe',
      [
        ...['--distribution', distro, '--cd', '/', '--exec', 'env'],
        ...(path === undefined ? [] : [`PATH=${path}`]),
        ...['node', '--eval', `(${serve})(${eachLine})`],
      ],
      { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const waiting = new Map<
      number,
      { resolve(answer: WslAnswer): void; reject(error: Error): void }
    >();
    let count = 0;
    let idle: NodeJS.Timeout | undefined;
    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);

    /** An idle helper must not keep this process running, which may only answer a hook. */
    function hold(wanted: boolean): void {
      for (const part of [child, child.stdin, child.stdout] as Partial<NodeJS.RefCounted>[])
        part[wanted ? 'ref' : 'unref']?.();
      clearTimeout(idle);
      if (!wanted)
        idle = setTimeout(() => {
          helper.ended = true;
          child.stdin.end();
        }, idleSeconds * 1000).unref();
    }

    function lose(): void {
      helper.ended = true;
      clearTimeout(idle);
      for (const { reject } of waiting.values())
        reject(new Error('The helper inside WSL ended before the command did.'));
      waiting.clear();
      if (!child.pid || child.exitCode !== null) return;
      if (process.platform === 'win32') taskkill(child.pid);
      else child.kill();
    }

    const helper: Helper = {
      ended: false,
      async run(command, { signal, timeoutSeconds, input, maxOutput }) {
        const id = ++count;
        const answer = new Promise<WslAnswer>((resolve, reject) =>
          waiting.set(id, { resolve, reject }),
        );
        hold(true);
        let limit = setTimeout(lose, (timeoutSeconds + 15) * 1000);
        const stop = () => {
          send({ id });
          clearTimeout(limit);
          limit = setTimeout(lose, 10_000);
        };
        signal.addEventListener('abort', stop, { once: true });
        send({ id, command, input, maxOutput });
        try {
          return await answer;
        } finally {
          clearTimeout(limit);
          signal.removeEventListener('abort', stop);
          if (waiting.size === 0 && !helper.ended) hold(false);
        }
      },
    };

    return new Promise((resolve) => {
      const giveUp = () => {
        clearTimeout(patience);
        lose();
        resolve(undefined); // < Changes nothing once the helper was ready.
      };
      const patience = setTimeout(giveUp, 10_000);
      child.on('error', giveUp);
      child.on('close', giveUp);
      child.stdin.on('error', () => {}); // < `close` follows and says the same.
      eachLine(child.stdout, (line) => {
        let message: Partial<WslAnswer> & { id?: number; ready?: boolean };
        try {
          message = JSON.parse(line);
        } catch {
          return; // < `wsl.exe` prints its own problems here too.
        }
        if (message.ready) {
          clearTimeout(patience);
          hold(false);
          resolve(helper);
        }
        const answer = waiting.get(message.id!);
        if (!answer) return;
        waiting.delete(message.id!);
        answer.resolve(message as WslAnswer);
      });
    });
  }
}
