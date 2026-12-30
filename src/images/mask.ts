/**
 * The `image_mask` tool. It draws shapes on the size of a reference image and writes the edit
 * weights as a new gray PNG, and on request the allowed area in black and white. The server reads
 * the image and checks the outputs, and the Python worker draws.
 */
import { rm } from 'node:fs/promises';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import {
  checkOutput,
  editFields,
  isOneNewFile,
  OTHER_NAME,
  regionSchema,
  withPicture,
  writeNew,
  writeRefusal,
  writtenName,
  type EditTarget,
} from './edits.js';
import {
  bounds,
  checkImages,
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  noteLines,
  notesOf,
  path_,
  pixels,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import type { ImageWorker, OutputImage } from './worker.js';

const input = z.strictObject({
  image: path_.describe(
    'Path of the reference image. Only its upright size counts, and it is not changed.',
  ),
  regions: z
    .array(regionSchema)
    .min(1)
    .max(64)
    .describe(
      'What the mask selects: boxes `[left, top, right, bottom]` in pixels, right and bottom ' +
        'exclusive, or polygons `[[x, y], ...]` in pixel indices, which cover their outline and ' +
        'inside. They are united.',
    ),
  expand: z
    .int()
    .min(0)
    .max(256)
    .default(0)
    .describe(
      'Widens the united regions: adds every pixel whose center is at most this many pixels ' +
        'from the center of a selected one. It never enters `protect`. Defaults to 0.',
    ),
  protect: editFields.protect.describe(
    'Regions that are 0 in both masks, written as in `regions`. The weights fade out before ' +
      'them when `feather` is set.',
  ),
  feather: editFields.feather.describe(
    'Softens the edge of the selection over this many pixels, inside it, so no pixel outside ' +
      'gets a weight. Defaults to 0, a hard edge.',
  ),
  output: path_.describe(
    'Path of the new PNG with the gray weights. An existing file is refused. Relative paths ' +
      'start in the workspace, or in `checkout`. Missing folders are created.',
  ),
  binaryOutput: path_
    .optional()
    .describe(
      'Path of a second new PNG: 255 where the gray mask is above 0 and 0 elsewhere, as ' +
        '`allowedMask` of `image_diff` takes it.',
    ),
  checkout: checkoutField,
});

/** What the worker's `mask` operation counted, with the keys that it sends. */
export interface MaskResult {
  size: [width: number, height: number];
  allowed_pixels: number;
  full_pixels: number;
  partial_pixels: number;
  bounds: number[];
  /** Selected pixels that `protect` took out. */
  protected_pixels: number;
  picture: { size: [width: number, height: number]; factor: number };
  inputs: InputFacts[];
}

interface NewMask {
  target: EditTarget;
  image: OutputImage;
}

/**
 * Writes the masks, all of them or none. A file that appeared meanwhile is not overwritten.
 * @throws A `Refusal` that names the file that could not be written.
 */
async function writeAll(masks: NewMask[]): Promise<void> {
  const written: EditTarget[] = [];
  for (const { target, image } of masks) {
    try {
      await writeNew(target, image.bytes, false);
      written.push(target);
    } catch (error) {
      // < Only what this call wrote is removed.
      const left: string[] = [];
      for (const { name, file } of written)
        await rm(file, { force: true }).catch(() => left.push(name));
      const kept =
        left.length > 0
          ? `${left.join(' and ')} could not be removed again.`
          : 'No mask was written.';
      throw new Refusal(`${writeRefusal(target.name, error, OTHER_NAME).message} ${kept}`);
    }
  }
}

/** The option `limits` is for tests: it shortens the bytes that a call may read. */
export function createImageMaskTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_mask',
    description:
      'Writes an edit mask of boxes and polygons as a new gray PNG of the size of `image`: 255 ' +
      'takes an edit fully, 0 keeps the pixel, and values between lie in a feathered edge. ' +
      'With `binaryOutput` it also writes the allowed area, 255 exactly where the gray mask ' +
      'is above 0. The answer counts the allowed pixels of the saved masks, gives their bounds ' +
      'and shows the gray mask, so no script needs to count or check them. Use it instead of a PIL script when one region serves both an edit, as ' +
      '`mask` of `image_composite`, and its check, as `allowedMask` of `image_diff`, so that ' +
      'both agree to the pixel. It unites `regions`, widens them by `expand`, takes `protect` ' +
      'out, then feathers inward. The box [2,2,6,6] and the polygon ' +
      '[[2,2],[5,2],[5,5],[2,5]] both select 16 pixels, because a box ends before its right ' +
      'and bottom and a polygon covers its outline. A single edit that the `box`, `polygon`, ' +
      '`protect` and `feather` of an editing tool already describe needs no mask file. It ' +
      'only writes new files. Relative paths start in the workspace, or in `checkout`. ' +
      `Limits: ${mebibytes(limits.file)} and 64 million pixels for the image.`,
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const { image, regions, expand, protect, feather, output, binaryOutput, checkout } =
        input.parse(raw);
      const session = await sessionPlace(workspace, [checkout, image, output, binaryOutput], {
        writes: true,
      });
      const home = checkout === undefined ? session : placeOf(checkout, session);
      const target = await checkOutput(output, [image], home, 'never');
      const second =
        binaryOutput === undefined
          ? undefined
          : await checkOutput(binaryOutput, [image], home, 'never');
      if (second && (await isOneNewFile(target.file, second.file)))
        throw new Refusal(
          `\`binaryOutput\` ${second.name} is the same file as \`output\`. ` +
            'Give each mask a name of its own.',
        );
      const read = await checkImages('image_mask', [image], home, limits, signal);
      // > Only the bytes and the numbers go to the worker. It never sees a path.
      const options = {
        ...{ regions, expand, protect: protect ?? [], feather },
        binary: second !== undefined,
      };
      const { result, images } = await worker.run<MaskResult>('mask', options, read, signal);

      const [gray, ...others] = images;
      const black = second ? others.shift() : undefined;
      const [picture] = others;
      if (!gray || !picture || (second && !black))
        throw new Refusal('The image worker gave no image.');
      signal.throwIfAborted();
      await writeAll([
        { target, image: gray },
        ...(second && black ? [{ target: second, image: black }] : []),
      ]);

      const [width, height] = result.size;
      const text = [
        `Wrote ${writtenName(target)}: ${count(width)} × ${count(height)}, gray weights.`,
        ...(second
          ? [`Wrote ${writtenName(second)}: 255 where the weight is above 0, 0 elsewhere.`]
          : []),
        `Allowed: ${pixels(result.allowed_pixels)} within ${bounds(result.bounds)}, ` +
          `${count(result.full_pixels)} with full weight and ` +
          `${count(result.partial_pixels)} with a part of it.`,
        ...(result.partial_pixels > 0
          ? [
              // > Without this, an agent compares the weights with a straight line and mistrusts them.
              `The weight rises over ${feather} pixels from the edge inward in a smooth S-curve, as ` +
                `image_composite blends: half of it ${feather / 2} pixels inside, all of it beyond ` +
                `${feather}.`,
            ]
          : []),
        ...(protect?.length
          ? [`\`protect\` took ${pixels(result.protected_pixels)} out of the selection.`]
          : []),
        ...noteLines(notesOf([{ path: image, facts: result.inputs[0], converted: undefined }])),
      ];
      return withPicture(text, result.picture, picture);
    },
  };
}
