/**
 * Starts the Python worker of the image tools for one call. The server sends the operation and the
 * bytes of the images, and the worker answers with a result or a problem, and sometimes images.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bareEnvironment, LARGE, runCommand } from '../files/program.js';
import { Queue } from '../files/queue.js';
import { Refusal } from '../tools/tool.js';
import type { PythonEnvironment } from './environment.js';

/** Images are large, so only a few workers run at once. */
const MOST_AT_ONCE = 2;
const MOST_OUTPUT_BYTES = 64 * 1024 * 1024;

/** `-E` and `-s` keep the user's variables and site packages out, and `-B` writes no bytecode. */
const WORKER_ARGUMENTS = ['-E', '-s', '-B', '-m', 'pantry_images'];

export interface InputImage {
  /** What a problem calls the image, such as its path. */
  name: string;
  bytes: Buffer;
}

export interface OutputImage {
  mimeType: string;
  bytes: Buffer;
}

export interface WorkerAnswer<Result> {
  result: Result;
  images: OutputImage[];
}

export interface ImageWorkerOptions {
  environment: Pick<PythonEnvironment, 'interpreter'>;
  /** The folder that holds `pantry_images`. Defaults to the plugin's or the checkout's. */
  modules?: string;
  /** Starts the interpreter. Tests name a stand-in. */
  run?: typeof runCommand;
  /** The time for one call, for tests to shorten. */
  seconds?: number;
}

export interface ImageWorker {
  /**
   * Runs one operation. The caller knows the shape of its result, which the worker's tests check.
   * `read` brings the images once the call has its place, so that a call that waits holds no bytes.
   * @throws A `Refusal` for a problem that the worker names, when it gives no answer, and when
   * too many calls wait. It also passes on what `read` throws.
   */
  run<Result = unknown>(
    operation: string,
    options: object,
    read: () => Promise<InputImage[]>,
    signal: AbortSignal,
  ): Promise<WorkerAnswer<Result>>;
}

/** The plugin has `python/` next to `server/`, and a checkout has `pantry_images` in `src/`. */
function modulesFolder(): string {
  const candidates = ['../python', '..'].map((relative) =>
    fileURLToPath(new URL(relative, import.meta.url)),
  );
  const holds = (folder: string) => existsSync(path.join(folder, 'pantry_images', '__main__.py'));
  return candidates.find(holds) ?? candidates[0]!;
}

type Answer = { problem: string; image?: number } | { result: unknown; images: OutputImage[] };

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * Reads one line of JSON and the bytes of the answer images behind it.
 * @returns Nothing when the answer is incomplete or does not follow the protocol.
 */
function readAnswer(stdout: Buffer): Answer | undefined {
  const end = stdout.indexOf('\n');
  if (end < 0) return undefined;
  let line: unknown;
  try {
    line = JSON.parse(stdout.subarray(0, end).toString());
  } catch {
    return undefined;
  }
  if (typeof line !== 'object' || line === null) return undefined;
  const fields = line as Record<string, unknown>;
  if (typeof fields.problem === 'string')
    return { problem: fields.problem, ...(isCount(fields.image) && { image: fields.image }) };
  if (!('result' in fields)) return undefined;
  const listed = fields.images ?? [];
  if (!Array.isArray(listed)) return undefined;
  const images: OutputImage[] = [];
  let start = end + 1;
  for (const entry of listed as Record<string, unknown>[]) {
    if (!isCount(entry?.bytes) || typeof entry.mimeType !== 'string') return undefined;
    images.push({ mimeType: entry.mimeType, bytes: stdout.subarray(start, start + entry.bytes) });
    start += entry.bytes;
  }
  // < The lengths must add up to what follows the line.
  return start === stdout.length ? { result: fields.result, images } : undefined;
}

export function createImageWorker({
  environment,
  modules,
  run = runCommand,
  seconds = LARGE.seconds,
}: ImageWorkerOptions): ImageWorker {
  const turns = new Queue(MOST_AT_ONCE);
  return {
    async run<Result>(
      operation: string,
      options: object,
      read: () => Promise<InputImage[]>,
      signal: AbortSignal,
    ) {
      // > The installation comes first, so that waiting for it takes no turn.
      const python = await environment.interpreter(signal);
      if (turns.isFull) throw new Refusal('The image tools are busy with other images. Try again.');
      await turns.whenFree(signal);
      try {
        // > The bytes are read only now, so that a call that waits for its turn holds none.
        const images = await read();
        const request = {
          ...{ operation, options, megabytes: LARGE.megabytes },
          images: images.map(({ bytes }) => ({ bytes: bytes.length })),
        };
        // > NumPy starts one math thread for each core. On 24 cores its import reserved 1,034 MiB
        // > of address space and failed under a limit of 1 GiB. With one thread: 113 MiB. SciPy's
        // > Fourier transforms do the same, and reserved 1.6 GiB.
        const env = {
          ...bareEnvironment(),
          ...{ OPENBLAS_NUM_THREADS: '1', DUCC0_NUM_THREADS: '1' },
        };
        const limits = {
          ...{ seconds, output: MOST_OUTPUT_BYTES },
          ...{ cwd: modules ?? modulesFolder(), env },
        };
        const bytes = Buffer.concat(images.map((image) => image.bytes));
        const stdout = await run(python, WORKER_ARGUMENTS, request, bytes, limits, signal);
        signal.throwIfAborted();
        const answer = stdout && readAnswer(stdout);
        if (!answer)
          throw new Refusal(
            'The image worker gave no answer. It may have taken too much time or memory.',
          );
        if ('problem' in answer) {
          const name = answer.image === undefined ? undefined : images[answer.image]?.name;
          throw new Refusal(name ? `${name}: ${answer.problem}` : answer.problem);
        }
        return answer as WorkerAnswer<Result>;
      } finally {
        turns.release();
      }
    },
  };
}
