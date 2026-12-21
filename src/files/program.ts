/** Starts a packaged program that reads one file, apart from the server. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { totalmem } from 'node:os';
import { MEGABYTE } from './source.js';

/** A packaged program and what runs it. `seconds` shortens its time, for tests. */
export interface Program {
  node: string;
  worker: string | undefined;
  seconds?: number;
}

/** What the parser process may use. A large file gets more, and only one is read at a time. */
export const SMALL = { megabytes: 1_024, seconds: 10 };
export const LARGE = {
  megabytes: Math.min(6_144, Math.floor(totalmem() / MEGABYTE / 2)),
  seconds: 60,
};

/** Why a program gave no answer. It does not tell which of its limits it broke. */
export const overLimits = (file: string, { seconds, megabytes }: Omit<ProgramLimits, 'output'>) =>
  `Reading ${file} gave no answer. It may have taken more than ${seconds} seconds or ${megabytes.toLocaleString('en-US')} MB of memory, made too large an answer, or the parser failed.`;

/** The programs lie next to the packaged server. Tests run the same files from the source tree. */
export function packagedProgram(name: string): string | undefined {
  return [`./${name}`, `../../plugin/server/${name}`]
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find((file) => existsSync(file));
}

export interface ProgramLimits {
  megabytes: number;
  seconds: number;
  /** Bytes that the answer may have. */
  output: number;
}

/** What a started command may use, and where it runs. */
export interface CommandLimits {
  seconds: number;
  /** Bytes that the answer may have. */
  output: number;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** What a started program sees: none of the user's variables, except one that Windows needs. */
export function bareEnvironment(): NodeJS.ProcessEnv {
  return process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
}

/**
 * Starts a command and sends it the request as one line of JSON and the bytes behind it.
 * @returns What the command printed, or nothing when it broke a limit, failed or was aborted.
 */
export function runCommand(
  command: string,
  args: readonly string[],
  request: object,
  bytes: Buffer,
  { seconds, output, cwd, env }: CommandLimits,
  signal: AbortSignal,
): Promise<Buffer | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        ...{ cwd, env, signal, encoding: 'buffer' },
        timeout: seconds * 1_000,
        maxBuffer: output,
        killSignal: 'SIGKILL',
        windowsHide: true,
      },
      (error, stdout) => resolve(error ? undefined : stdout),
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.write(JSON.stringify(request) + '\n');
    child.stdin?.end(bytes);
  });
}

/**
 * Sends the request to a packaged program that runs on Node.
 * @returns The answer, or nothing when the program broke a limit or ended early.
 */
export async function runProgram<Reply>(
  node: string,
  program: string,
  request: object,
  bytes: Buffer,
  { megabytes, seconds, output }: ProgramLimits,
  signal: AbortSignal,
): Promise<Reply | undefined> {
  const args = [`--max-old-space-size=${megabytes}`, '--stack_size=1024', program];
  // > The program sees none of the user's variables.
  const limits = { seconds, output, cwd: path.dirname(program), env: bareEnvironment() };
  const stdout = await runCommand(node, args, request, bytes, limits, signal);
  if (!stdout) return undefined;
  try {
    return JSON.parse(stdout.toString()) as Reply;
  } catch {
    return undefined; // < An incomplete answer is none.
  }
}
