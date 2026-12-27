/**
 * The `image_composite` tool. It places a patch image into a box of a base image and writes the
 * result to a new PNG. The server reads the files and checks the output, the Python worker does
 * the pixels, and the answer says what was placed and what changed.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import type { Tool } from '../tools/tool.js';
import {
  answerEdit,
  checkOutput,
  editFields,
  maskField,
  polygonField,
  remember,
  type EditResult,
} from './edits.js';
import {
  bounds,
  boxSchema,
  checkImages,
  checkoutField,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  notesOf,
  path_,
  resolved,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import type { ImageWorker } from './worker.js';

const input = z.strictObject({
  base: path_.describe('Path of the image that the patch goes into. It is not changed.'),
  patch: path_.describe('Path of the image to place. It may be the same file as `base`.'),
  box: boxSchema.describe(
    'Destination in the base: `[left, top, right, bottom]` in pixels, right and bottom ' +
      'exclusive. The patch is resized to it.',
  ),
  patchBox: boxSchema
    .optional()
    .describe('The part of the patch to place, as a box. Defaults to the whole patch.'),
  rotate: z
    .number()
    .min(-360)
    .max(360)
    .default(0)
    .describe('Degrees counterclockwise about the center of `box`. Defaults to 0.'),
  polygon: polygonField,
  mask: maskField,
  opacity: z
    .number()
    .min(0)
    .max(1)
    .default(1)
    .describe('How much of the patch to take, from 0 to 1. Defaults to 1.'),
  stretch: z
    .boolean()
    .default(false)
    .describe('Allows a `box` whose shape differs from the shape of the patch.'),
  blend: z
    .enum(['over', 'replace'])
    .default('over')
    .describe(
      '`over` lets the base show through transparent parts of the patch. `replace` takes the ' +
        "patch's pixels, alpha included on an RGBA base, as for a crop of the base that goes back; it needs " +
        '`rotate` 0. Defaults to `over`.',
    ),
  ...editFields,
  show: z
    .boolean()
    .default(false)
    .describe('Also answers with a picture: the result around the box, beside the weights.'),
  checkout: checkoutField,
});

/** What the worker's `composite` operation made, with the keys that it sends. */
export interface CompositeResult extends EditResult {
  placement: {
    source_box: number[];
    box: number[];
    scale: [x: number, y: number];
    rotate: number;
    resampled: boolean;
    clipped: boolean;
    blend: 'over' | 'replace';
  };
  patch_converted: boolean;
  /** The region that the picture of `show` covers. */
  shown_box?: number[];
  /** One entry for each image that was sent: base, patch and the mask. */
  inputs: InputFacts[];
}

/** The modes that the worker keeps as they are. Any other mode became an 8-bit image. */
const KEPT_MODES = new Set(['L', 'RGB', 'RGBA']);

const factor = (value: number) => Number(value.toFixed(4));

/** The lines about where the patch went, and what the picture shows. */
function linesOf(patch: string, result: CompositeResult): string[] {
  const { source_box, box, scale, rotate, resampled } = result.placement;
  const turned = rotate === 0 ? '' : `, rotated ${rotate}° counterclockwise`;
  const replaced = result.placement.blend === 'replace' ? ', replacing alpha' : '';
  const lines = [
    `Placed ${patch} ${bounds(source_box)} into box ${bounds(box)}: ` +
      `scale ${factor(scale[0])} × ${factor(scale[1])}, ` +
      `${resampled ? 'resampled' : 'exact pixels'}${turned}${replaced}.`,
  ];
  if (result.shown_box)
    lines.push(
      `The picture shows ${bounds(result.shown_box)} of the result on the left and its weights ` +
        'on the right: white takes the patch, black keeps the base.',
    );
  return lines;
}

/** What changed an input or cut the patch, each said once. */
function notesFor(files: string[], result: CompositeResult): string[] {
  const [base, patch] = files;
  const notes: string[] = [];
  if (result.patch_converted)
    notes.push(`${patch} was converted to gray, because ${base} is gray.`);
  if (result.placement.clipped)
    notes.push(`The turned patch reaches beyond ${base}. The part outside was cut off.`);
  const inputs = files.map((path, index) => {
    const facts = result.inputs[index];
    const converted =
      facts && !KEPT_MODES.has(facts.mode)
        ? `${path} has the mode ${facts.mode} and was converted to an 8-bit image.`
        : undefined;
    return { path, facts, converted };
  });
  // < One file may be both the base and the patch.
  return [...notes, ...new Set(notesOf(inputs))];
}

/** The option `limits` is for tests: it shortens the bytes that a call may read. */
export function createImageCompositeTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_composite',
    description:
      'Places a patch image into a box of a base image and writes the result to a new PNG. ' +
      'The answer says what was placed, how many pixels changed within which bounds and ' +
      'whether any changed outside the region, and with `show` it has a picture of the result ' +
      'beside its weights. Use it instead of a PIL script to paste an edited or generated crop ' +
      'back into the original, to add a cut-out or logo, or to copy a region within an image. ' +
      'A patch of the size of `box` is copied without resampling, pixels outside the region ' +
      'and in `protect` keep their exact bytes, and a transparent part of the patch lets the ' +
      'base show through unless `blend` is `replace`. Any other size is resized to `box`; a change of shape is refused ' +
      'unless `stretch` is true, with the box that keeps the shape. `patchBox` takes a part ' +
      'of the patch, `rotate` turns it counterclockwise, `polygon` and `mask` limit what ' +
      'changes, `feather` softens the edge inward and `opacity` mixes. The result has the mode ' +
      'of the base. Then look closely with `image_montage`, or verify the change with ' +
      '`image_diff`. Relative paths start in the workspace, or in `checkout`. It reads PNG, ' +
      'JPEG, WebP, GIF, BMP and TIFF files with a depth of 8 bits per channel. Limits: ' +
      `${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per call and 64 million ` +
      'pixels per image.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      const { base, patch, mask, output, overwrite, record, checkout } = request;
      const session = await sessionPlace(workspace, [checkout, base, patch, mask, output], {
        writes: true,
      });
      const home = checkout === undefined ? session : placeOf(checkout, session);
      // > The order of the worker's images: base, patch and the mask.
      const files = [base, patch, ...(mask === undefined ? [] : [mask])];
      const target = await checkOutput(output, files, home, overwrite, record);
      // > A file that has two parts, as in a copy within one image, is read and counted once.
      const keys: string[] = [];
      const distinct: string[] = [];
      const imageOf = files.map((file) => {
        const key = resolved(file, home);
        const known = keys.indexOf(key);
        if (known >= 0) return known;
        distinct.push(file);
        return keys.push(key) - 1;
      });
      const read = await checkImages('image_composite', distinct, home, limits, signal);
      const inputs = remember(async () => {
        const images = await read();
        return imageOf.map((index, part) => ({ name: files[part]!, bytes: images[index]!.bytes }));
      });
      // > Only the bytes and the numbers go to the worker. It never sees a path.
      const { box, patchBox, rotate, polygon, protect, feather, opacity, stretch, blend, show } =
        request;
      const options = {
        ...{ box, rotate, feather, opacity, stretch, blend, show },
        patchBox: patchBox ?? null,
        polygon: polygon ?? null,
        protect: protect ?? [],
      };
      const { result, images } = await worker.run<CompositeResult>(
        'composite',
        options,
        inputs.read,
        signal,
      );
      return answerEdit({
        tool: 'image_composite',
        target,
        overwrite,
        record: record ? request : undefined,
        inputs: inputs.seen(),
        result,
        images,
        lines: linesOf(patch, result),
        notes: notesFor(files, result),
      });
    },
  };
}
