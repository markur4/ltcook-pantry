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

/**
 * Sends the request as one line of JSON and the bytes behind it.
 * @returns The answer, or nothing when the program broke a limit or ended early.
 */
export function runProgram<Reply>(
  node: string,
  program: string,
  request: object,
  bytes: Buffer,
  { megabytes, seconds, output }: ProgramLimits,
  signal: AbortSignal,
): Promise<Reply | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      node,
      [`--max-old-space-size=${megabytes}`, '--stack_size=1024', program],
      {
        cwd: path.dirname(program),
        // > The program sees none of the user's variables.
        env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
        timeout: seconds * 1_000,
        maxBuffer: output,
        killSignal: 'SIGKILL',
        windowsHide: true,
        signal,
      },
      (error, stdout) => {
        if (error) return resolve(undefined);
        try {
          resolve(JSON.parse(stdout) as Reply);
        } catch {
          resolve(undefined); // < An incomplete answer is none.
        }
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.write(JSON.stringify(request) + '\n');
    child.stdin?.end(bytes);
  });
}
