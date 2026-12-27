/** The examination of `image_inventory`: what the worker finds out about each image of a folder. */
import { inBatches, type BatchLimits, type Failure, type Image } from './batches.js';
import type { ImageWorker } from './worker.js';

/** What the worker's `inventory` operation says about one image, with the keys that it sends. */
export interface InventoryFacts {
  format: string;
  mode: string;
  frames: number;
  oriented: boolean;
  /** The upright size. */
  size: [width: number, height: number];
  /** A digest of the pixels, absent for an animation, of which only one frame is decoded. */
  pixels?: string | null;
}

/** What became of one image. */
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
  | Failure
) & { bytes?: number; sha256?: string };

/** Examines the images in order, up to the limits of one call, as `inBatches` describes. */
export async function examine(
  worker: Pick<ImageWorker, 'run'>,
  images: Image[],
  limits: BatchLimits,
  signal: AbortSignal,
): Promise<Examined[]> {
  const work = { operation: 'inventory' };
  const results = await inBatches<InventoryFacts>(worker, work, images, limits, signal);
  return results.map(({ entry, ...rest }) => {
    if (!entry) return rest as Examined;
    const { oriented: turned, pixels, ...facts } = entry;
    return { ...rest, ...facts, turned, ...(pixels ? { pixels } : {}) } as Examined;
  });
}
