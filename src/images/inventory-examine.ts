/**
 * The examination of `image_inventory`: it reads the images in order, hashes them, and has the
 * worker decode them in batches that stay within its limits.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Refusal } from '../tools/tool.js';
import { count, mebibytes, type ImageLimits } from './files.js';
import { codeOf } from './folder.js';
import type { ImageWorker } from './worker.js';

/** One batch has at most this many images, and one call examines at most so many and so much. */
const MOST_BATCH = 500;
export const MOST_IMAGES = 2_000;
export const MOST_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

/** So many files are read at once. macOS allows few open files. */
const AT_ONCE = 16;

/**
 * So many images in a row may fail alone before the first answer. Then the worker itself is broken,
 * and each further image would only start it once more in vain.
 */
const MOST_FAILURES = 5;

/** `file` and `call` bound one image and one batch, `images` and `total` one call of the tool. */
export interface InventoryLimits extends ImageLimits {
  images: number;
  total: number;
}

/** What the worker's `inventory` operation says about one image, with the keys that it sends. */
export type InventoryEntry =
  | {
      format: string;
      mode: string;
      frames: number;
      oriented: boolean;
      /** The upright size. */
      size: [width: number, height: number];
      /** A digest of the pixels, absent for an animation, of which only one frame is decoded. */
      pixels?: string | null;
    }
  | { problem: string; broken: boolean };

/** One entry for each image in the order sent, or only for the first ones of them. */
export interface InventoryResult {
  images: InventoryEntry[];
}

/**
 * What became of one image. `damaged` is a file with a fault, or no image, `undecoded` one that the
 * worker does not read and that need not be damaged, `unreadable` a file that could not be read, and
 * `skipped` one not examined.
 */
export type Examined = (
  | {
      state: 'readable';
      format: string;
      mode: string;
      frames: number;
      size: [number, number];
      /** The file stores the image turned, and says so. */
      turned: boolean;
      pixels?: string;
    }
  | { state: 'damaged' | 'undecoded' | 'unreadable' | 'skipped'; problem: string }
) & { bytes?: number; sha256?: string };

interface Image {
  shown: string;
  key: string;
}

interface Pending extends Image {
  index: number;
  size: number;
}

type Loaded = Pending & { content: Buffer };

/** Says that no file of a batch could be read, so that the worker is not started for nothing. */
class NothingRead extends Error {}

const hash = (content: Buffer) => createHash('sha256').update(content).digest('hex');

const unreadable = (problem: string): Examined => ({ state: 'unreadable', problem });
const cannotRead = (error: unknown) => unreadable(`It cannot be read (${codeOf(error)}).`);

/** The size of a file that may be examined, or what is wrong with it. */
export async function sizeOf({ key }: Image, largest: number): Promise<number | Examined> {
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
}: Pick<Pending, 'key' | 'size'>): Promise<Buffer | Examined> {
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

function examinedOf(entry: InventoryEntry): Examined {
  if ('problem' in entry)
    return { state: entry.broken ? 'damaged' : 'undecoded', problem: entry.problem };
  const { format, mode, frames, size, oriented: turned, pixels } = entry;
  return { state: 'readable', format, mode, frames, size, turned, ...(pixels ? { pixels } : {}) };
}

/**
 * Examines the images in order, up to the limits of one call.
 * @returns One result for each image that the call took, so a shorter list than `images` says
 * where the limits stopped it.
 * @throws A `Refusal` when the worker cannot start or fails for every image, and the abort.
 */
export async function examine(
  worker: Pick<ImageWorker, 'run'>,
  images: Image[],
  limits: InventoryLimits,
  signal: AbortSignal,
): Promise<Examined[]> {
  const results: Examined[] = [];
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

  /** Reads the next batch and drops the files that cannot be read from what is pending. */
  const load = async (): Promise<Loaded[]> => {
    let end = next;
    let bytes = 0;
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
    let batch: Loaded[] = [];
    let started = false;
    try {
      const { result } = await worker.run<InventoryResult>(
        'inventory',
        {},
        // > The bytes are read only now, so that a call that waits for its turn holds none.
        async () => {
          started = true;
          batch = await load();
          if (batch.length === 0) throw new NothingRead();
          return batch.map(({ shown, content }) => ({ name: shown, bytes: content }));
        },
        signal,
      );
      const entries = result.images.slice(0, batch.length);
      if (entries.length === 0) throw new Refusal('The image worker examined no image.');
      for (const [at, entry] of entries.entries()) {
        const { index, content } = batch[at]!;
        const facts = { bytes: content.length, sha256: hash(content) };
        results[index] = { ...examinedOf(entry), ...facts };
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
      if (batch.length > 1) {
        cap = Math.floor(batch.length / 2);
        continue;
      }
      if (!answered && ++failures >= MOST_FAILURES) throw error;
      const { index, shown, content } = batch[0]!;
      const named = `${shown}: `;
      const { message } = error;
      results[index] = {
        state: 'skipped',
        problem: message.startsWith(named) ? message.slice(named.length) : message,
        ...{ bytes: content.length, sha256: hash(content) },
      };
      next++;
      cap = 1;
    }
  }
  return results;
}
