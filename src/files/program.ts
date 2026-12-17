/** Starts a packaged program that reads one file, apart from the server. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
