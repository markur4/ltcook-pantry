/**
 * What the tools share that look at many images: it reads the images in order, hashes them, and has
 * the worker decode them in batches that stay within its limits.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Refusal } from '../tools/tool.js';
import { count, mebibytes, type ImageLimits } from './files.js';
import { codeOf } from './folder.js';
import type { ImageWorker, InputImage } from './worker.js';

/** One batch has at most this many images, and one call examines at most so many and so much. */
const MOST_BATCH = 500;
export const MOST_IMAGES = 2_000;
export const MOST_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

/** So many files are read at once. macOS allows few open files. */
export const AT_ONCE = 16;

/**
 * So many images in a row may fail alone before the first answer. Then the worker itself is broken,
 * and each further image would only start it once more in vain.
 */
export const MOST_FAILURES = 5;

/** `file` and `call` bound one image and one batch, `images` and `total` one call of the tool. */
export interface BatchLimits extends ImageLimits {
  images: number;
  total: number;
}

/** An image by what the answer calls it, and by the path under which this process reads it. */
export interface Image {
  shown: string;
  key: string;
}

/**
 * Why there are no facts about an image. `damaged` is a file with a fault, or no image, `undecoded`
 * one that the worker does not read and that need not be damaged, `unreadable` a file that could
 * not be read, and `skipped` one not examined.
 */
export interface Failure {
  state: 'damaged' | 'undecoded' | 'unreadable' | 'skipped';
  problem: string;
  bytes?: number;
  /** There is no file at the path. */
  isMissing?: true;
}

/** What the worker says about an image that it refused, with the keys that it sends. */
export interface Refused {
  problem: string;
  broken: boolean;
}

/** What became of one image. */
export type Examination<Entry> = (
  (Failure & { entry?: undefined }) | { state: 'readable'; entry: Entry }
) & { bytes?: number; sha256?: string };

/** What the worker does with each batch. */
export interface Work {
  /** An operation that answers with `images`: one entry for each, or only for the first ones. */
  operation: string;
  options?: object;
  /**
   * Reads an image that goes before each batch and gets no entry, such as the one to compare with.
   * It is called once, and only when the call has its turn.
   */
  before?: () => Promise<InputImage>;
  /** Takes the whole answer about a batch, for what it says beyond the entries. */
  seen?: (result: object) => void;
  /** Whether an earlier batch of the same call got an answer, so that the worker is not broken. */
  hasAnswered?: () => boolean;
  /** The time in milliseconds after which no further batch starts. The first one always does. */
  until?: number;
}

interface Pending extends Image {
  index: number;
  size: number;
}

type Loaded = Pending & { content: Buffer };

/** Says that no file of a batch could be read, so that the worker is not started for nothing. */
class NothingRead extends Error {}

export const hashOf = (content: Buffer) => createHash('sha256').update(content).digest('hex');

const unreadable = (problem: string): Failure => ({ state: 'unreadable', problem });
const cannotRead = (error: unknown): Failure => ({
  ...unreadable(`It cannot be read (${codeOf(error)}).`),
  ...(['ENOENT', 'ENOTDIR'].includes(codeOf(error)) && { isMissing: true }),
});

/** The size of a file that may be examined, or what is wrong with it. */
export async function sizeOf({ key }: Image, largest: number): Promise<number | Failure> {
  try {
    const found = await stat(key);
    // > Only a regular file is opened: reading a pipe or a device could wait forever.
    if (!found.isFile()) return unreadable('It is not a regular file.');
    if (found.size <= largest) return found.size;
    const problem = `It has ${count(found.size)} bytes, above ${mebibytes(largest)} per file.`;
    return { state: 'skipped', problem, bytes: found.size };
  } catch (error) {
    return cannotRead(error);
  }
}

/** The bytes of a file that had `size` bytes a moment ago, or what is wrong with it. */
export async function contentOf({
  key,
  size,
}: Pick<Pending, 'key' | 'size'>): Promise<Buffer | Failure> {
  try {
    // > Without O_NONBLOCK, a pipe swapped in after the check would block for ever.
    const handle = await open(key, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    try {
      // > One byte more than expected shows that the file grew, and nothing beyond it is read.
      const buffer = Buffer.allocUnsafe(size + 1);
      let end = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, end, buffer.length - end);
        end += bytesRead;
        if (bytesRead === 0 || end === buffer.length) break;
      }
      return end === size ? buffer.subarray(0, end) : unreadable('It changed while it was read.');
    } finally {
      await handle.close();
    }
  } catch (error) {
    return cannotRead(error);
  }
}

/**
 * Reads an image once more that was examined before, for a picture of it.
 * @throws A `Refusal` when it changed since then, so that the picture never contradicts the text.
 */
export async function contentAgain(
  { shown, key }: Image,
  { bytes, sha256 }: Pick<Examination<object>, 'bytes' | 'sha256'>,
): Promise<Buffer> {
  const content = await contentOf({ key, size: bytes! });
  if (!Buffer.isBuffer(content) || hashOf(content) !== sha256)
    throw new Refusal(`${shown} has changed since it was compared.`);
  return content;
}

/**
 * Examines the images in order, up to the limits of one call.
 * @returns One result for each image that the call took, so a shorter list than `images` says
 * where the limits or the time stopped it.
 * @throws A `Refusal` when the worker cannot start or fails for every image, or refuses the image
 * that goes before each batch, and the abort.
 */
export async function inBatches<Entry extends object>(
  worker: Pick<ImageWorker, 'run'>,
  { operation, options = {}, before, seen, hasAnswered = () => false, until = Infinity }: Work,
  images: Image[],
  limits: BatchLimits,
  signal: AbortSignal,
): Promise<Examination<Entry>[]> {
  const results: Examination<Entry>[] = [];
  const pending: Pending[] = [];
  let total = 0;
  for (const [index, image] of images.slice(0, limits.images).entries()) {
    signal.throwIfAborted();
    const size = await sizeOf(image, limits.file);
    if (typeof size !== 'number') {
      results[index] = size;
      continue;
    }
    // > The first image is always taken, so that every page of rows moves on.
    if (total > 0 && total + size > limits.total) break;
    total += size;
    pending.push({ ...image, index, size });
    results.length = index + 1;
  }

  /** How many images the next batch may hold. It shrinks to what the worker manages. */
  let cap = MOST_BATCH;
  let next = 0;
  let failures = 0;
  let answered = false;
  let first: InputImage | undefined;

  /** Reads the next batch and drops the files that cannot be read from what is pending. */
  const load = async (): Promise<Loaded[]> => {
    let end = next;
    let bytes = first?.bytes.length ?? 0;
    while (end < pending.length && end - next < cap) {
      const { size } = pending[end]!;
      if (end > next && bytes + size > limits.call) break;
      bytes += size;
      end++;
    }
    const loaded: Loaded[] = [];
    for (let start = next; start < end; start += AT_ONCE) {
      signal.throwIfAborted();
      const some = pending.slice(start, Math.min(end, start + AT_ONCE));
      const contents = await Promise.all(some.map(contentOf));
      for (const [at, content] of contents.entries()) {
        const image = some[at]!;
        if (Buffer.isBuffer(content)) loaded.push({ ...image, content });
        else results[image.index] = content;
      }
    }
    pending.splice(next, end - next, ...loaded.map(({ content: _, ...image }) => image));
    return loaded;
  };

  while (next < pending.length) {
    signal.throwIfAborted();
    // > The images from the next one on were not examined, whatever is known about later ones.
    if (next > 0 && Date.now() >= until) return results.slice(0, pending[next]!.index);
    let batch: Loaded[] = [];
    let started = false;
    try {
      const { result } = await worker.run<{ images: (Entry | Refused)[] }>(
        operation,
        options,
        // > The bytes are read only now, so that a call that waits for its turn holds none.
        async () => {
          first ??= await before?.();
          started = true;
          batch = await load();
          if (batch.length === 0) throw new NothingRead();
          const sent = batch.map(({ shown, content }) => ({ name: shown, bytes: content }));
          return first ? [first, ...sent] : sent;
        },
        signal,
      );
      seen?.(result);
      const entries = result.images.slice(0, batch.length);
      if (entries.length === 0) throw new Refusal('The image worker examined no image.');
      for (const [at, entry] of entries.entries()) {
        const { index, content } = batch[at]!;
        const facts = { bytes: content.length, sha256: hashOf(content) };
        results[index] = {
          ...('problem' in entry
            ? { state: entry.broken ? 'damaged' : 'undecoded', problem: entry.problem }
            : { state: 'readable', entry }),
          ...facts,
        };
      }
      next += entries.length;
      answered = true;
      cap =
        entries.length < batch.length
          ? entries.length
          : Math.min(MOST_BATCH, cap + Math.ceil(cap / 4));
    } catch (error) {
      if (error instanceof NothingRead) continue;
      // > A refusal before the read is about the worker, not about these images.
      if (signal.aborted || !(error instanceof Refusal) || !started) throw error;
      if (first && error.message.startsWith(`${first.name}: `)) throw error;
      const isProven = answered || hasAnswered();
      // > Smaller batches could take as long once more, each of them.
      if (Date.now() >= until) {
        if (!isProven) throw error;
        return results.slice(0, pending[next]!.index);
      }
      if (batch.length > 1) {
        cap = Math.floor(batch.length / 2);
        continue;
      }
      if (!isProven && ++failures >= MOST_FAILURES) throw error;
      const { index, shown, content } = batch[0]!;
      const named = `${shown}: `;
      const { message } = error;
      results[index] = {
        state: 'skipped',
        problem: message.startsWith(named) ? message.slice(named.length) : message,
        ...{ bytes: content.length, sha256: hashOf(content) },
      };
      next++;
      cap = 1;
    }
  }
  return results;
}
