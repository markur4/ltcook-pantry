/**
 * The `image_transfer_detail` tool. It reads a base image, an aligned source image and an
 * optional mask on the server's side, lets the Python worker move a band of fine detail from the
 * source into a region of the base, and writes the result as a new PNG.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import {
  answerEdit,
  checkOutput,
  editFields,
  maskField,
  pointSchema,
  polygonField,
  remember,
  type EditResult,
} from './edits.js';
import {
  bounds,
  boxSchema,
  checkImages,
  checkoutField,
  count,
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

const MOST_RADIUS = 64;
const MOST_STRENGTH = 4;

const input = z.strictObject({
  base: path_.describe('Path of the image to edit. It keeps its broad shading and colors.'),
  source: path_.describe(
    'Path of the image that has the detail, aligned with the base. May be the base itself.',
  ),
  offset: pointSchema
    .default([0, 0])
    .describe(
      '`[dx, dy]`: the source pixel for the base pixel (x, y) is (x + dx, y + dy). Fractions ' +
        'are sampled bilinearly. Defaults to `[0, 0]`.',
    ),
  box: boxSchema
    .optional()
    .describe(
      'Limits the edit to `[left, top, right, bottom]` of the base in pixels, right and ' +
        'bottom exclusive.',
    ),
  polygon: polygonField,
  mask: maskField,
  radius: z
    .number()
    .positive()
    .max(MOST_RADIUS)
    .default(2)
    .describe(
      'Blur sigma in pixels. Detail finer than this moves over. Larger takes coarser ' +
        'structure too. Defaults to 2.',
    ),
  fineRadius: z
    .number()
    .min(0)
    .default(0)
    .describe(
      'Above 0, only the band between this blur sigma and `radius` moves, which leaves the ' +
        'finest grain behind. Must be below `radius`. Defaults to 0.',
    ),
  strength: z
    .number()
    .min(0)
    .max(MOST_STRENGTH)
    .default(1)
    .describe("Factor on the source's detail. Defaults to 1."),
  mode: z
    .enum(['replace', 'add'])
    .default('replace')
    .describe(
      "`replace` swaps the base's own detail for the source's, so texture does not double. " +
        "`add` lays the source's detail on top. Defaults to `replace`.",
    ),
  channels: z
    .enum(['luminance', 'color'])
    .default('luminance')
    .describe(
      '`luminance` moves brightness detail only, so the base keeps its colors. `color` moves ' +
        "each channel's detail. Defaults to `luminance`.",
    ),
  show: z
    .boolean()
    .default(false)
    .describe('Also answers with a picture: the base and the result around the region.'),
  ...editFields,
  checkout: checkoutField,
});

/** How the small shifts of the source matched the base, as the worker measured it. */
interface Registration {
  best_shift: [x: number, y: number];
  best_correlation: number;
  given_correlation: number;
}

export interface DetailResult extends EditResult {
  detail: {
    offset: [dx: number, dy: number];
    radius: number;
    fine_radius: number;
    strength: number;
    mode: string;
    channels: string;
    texture_before: number;
    texture_after: number;
    texture_source: number;
    /** The source's detail finer than `fineRadius`, which stayed behind. 0 without it. */
    texture_left: number;
    drift: number;
    clipped_samples: number;
    registration: Registration | null;
  };
  /** One entry for each image that was sent: base, source and the mask when there is one. */
  inputs: InputFacts[];
}

/** The modes that the worker keeps as they are. Any other mode became an 8-bit image. */
const KEPT_MODES = new Set(['L', 'RGB', 'RGBA']);

/** What moved, from where and into which part of the base. */
function movedLine(result: DetailResult, args: z.infer<typeof input>): string {
  const { offset, radius, fine_radius, strength, mode, channels } = result.detail;
  const band =
    fine_radius > 0
      ? `detail between the blur radii ${fine_radius} and ${radius} px`
      : `detail finer than a blur radius of ${radius} px`;
  const limits = [
    ...(args.box ? [`box ${bounds(args.box)}`] : []),
    ...(args.polygon ? ['the polygon'] : []),
    ...(args.mask !== undefined ? [`mask ${args.mask}`] : []),
  ];
  const where = limits.length > 0 ? limits.join(' and ') : 'the whole image';
  return (
    `Moved ${band} from ${args.source} (offset ${bounds(offset)}) into ${where} of ` +
    `${args.base}: mode ${mode}, channels ${channels}, strength ${strength}.`
  );
}

/** The texture before and after, beside the source's, and what the broad shading did. */
function textureLine({ detail }: DetailResult): string {
  return (
    'Texture in the region (standard deviation of the detail brightness): ' +
    `${detail.texture_before} → ${detail.texture_after} (source: ${detail.texture_source}). ` +
    `Broad shading changed by ${detail.drift} of 255 levels on average.`
  );
}

/** From how many levels on a change of the texture shows as a border where it ends. */
const VISIBLE_TEXTURE = 1;

/** Whether a box or a polygon ends the new texture at once, inside the image. */
function endsHard({ size, detail }: DetailResult, args: z.infer<typeof input>): boolean {
  const { box, polygon, mask, feather } = args;
  // > A mask has soft edges of its own, or hard ones on purpose.
  if (feather > 0 || mask !== undefined) return false;
  const [width, height] = size;
  const [left = 0, top = 0, right = width, bottom = height] = box ?? [];
  const cut = left > 0 || top > 0 || right < width || bottom < height;
  const change = Math.abs(detail.texture_after - detail.texture_before);
  return (cut || polygon !== undefined) && change >= VISIBLE_TEXTURE;
}

/** Notes about a hard edge, clipped samples and a source that does not seem aligned. */
function warningsOf(result: DetailResult, args: z.infer<typeof input>): string[] {
  const { detail } = result;
  const { source } = args;
  const notes: string[] = [];
  if (endsHard(result, args))
    notes.push(
      'The new texture ends at a hard edge, which can show as a border. Pass feather, such ' +
        'as 8, to fade it out, unless the region ends where an object does.',
    );
  if (detail.clipped_samples > 0)
    notes.push(
      `Channel samples clipped at 0 or 255: ${count(detail.clipped_samples)}. ` +
        'Some detail is flattened there; a lower strength keeps it.',
    );
  // > Grain finer than the fine radius stays behind, and the texture line cannot show it.
  if (detail.fine_radius > 0 && detail.texture_left > detail.texture_source / 2)
    notes.push(
      `Detail finer than ${detail.fine_radius} px stayed behind: in the source its standard ` +
        `deviation is ${detail.texture_left}, against ${detail.texture_source} in the band that ` +
        'moved. Set fineRadius to 0 to bring the finest grain too.',
    );
  const found = detail.registration;
  if (!found) return notes;
  const [x, y] = found.best_shift;
  if ((x !== 0 || y !== 0) && found.best_correlation - found.given_correlation > 0.05) {
    const better = [detail.offset[0] + x, detail.offset[1] + y];
    notes.push(
      'Misaligned detail doubles edges; check the offset. The detail matches best at offset ' +
        `${bounds(better)} (correlation ${found.best_correlation}, at the given offset ` +
        `${found.given_correlation}).`,
    );
  }
  if (found.best_correlation < 0.1)
    notes.push(
      `The detail of ${source} hardly correlates with the base's (best ` +
        `${found.best_correlation}). Check that both are aligned, unless the source is meant ` +
        'to bring a new pattern.',
    );
  return notes;
}

export function createImageTransferDetailTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_transfer_detail',
    description:
      'Copies fine detail, such as a fabric weave, grain or pores, from an aligned source ' +
      'image into a region of a base image, and writes a new PNG. The base keeps its broad ' +
      'shading, colors, alpha and protected pixels: only detail finer than `radius` moves ' +
      'over. The source pixel (x + dx, y + dy) belongs to the base pixel (x, y) with ' +
      "`offset: [dx, dy]`. `mode: replace`, the default, swaps the base's own detail for the " +
      "source's, so texture does not double; `add` lays it on top. `channels: luminance`, the " +
      'default, moves brightness detail only. The text gives the texture before and after ' +
      'and how much the broad shading changed, and warns of a hard edge, clipped samples and ' +
      'detail that seems misaligned. `show: true` adds the base and the result side by side. ' +
      'Use it instead of a script or of blending: pasting or blending also moves the ' +
      "source's shadows and colors, and sharpening cannot invent a pattern that the base " +
      'lacks. Use `image_composite` for an ordinary masked patch that moves pixels as they ' +
      'are, and `image_montage` to look closely at a region. Without `box`, `polygon` or ' +
      '`mask` the whole image is edited. Relative paths start in the workspace, or in ' +
      '`checkout`. It reads PNG, JPEG, WebP, GIF, BMP and TIFF files with 8 bits per ' +
      `channel. Limits: ${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per ` +
      'call, and 64 million pixels per image.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const args = input.parse(raw);
      const { base, source, mask, output, overwrite, record, checkout, ...settings } = args;
      if (settings.fineRadius >= settings.radius)
        throw new Refusal(
          `fineRadius ${settings.fineRadius} must be below radius ${settings.radius}. ` +
            'Lower fineRadius or raise radius.',
        );
      const session = await sessionPlace(workspace, [checkout, base, source, mask, output], {
        writes: true,
      });
      const home = checkout === undefined ? session : placeOf(checkout, session);
      const names = [base, source, ...(mask !== undefined ? [mask] : [])];
      const target = await checkOutput(output, names, home, overwrite, record);
      // > A file that has two roles is read once, and its bytes are sent for each.
      const files: string[] = [];
      const indexes = new Map<string, number>();
      const imageOf = names.map((name) => {
        const key = resolved(name, home);
        let index = indexes.get(key);
        if (index === undefined) {
          index = files.length;
          indexes.set(key, index);
          files.push(name);
        }
        return index;
      });
      const readFiles = await checkImages('image_transfer_detail', files, home, limits, signal);
      const inputs = remember(async () => {
        const read = await readFiles();
        return names.map((name, role) => ({ name, bytes: read[imageOf[role]!]!.bytes }));
      });
      // > Only the bytes and these settings go to the worker. It never sees a path.
      const options = {
        ...{ offset: settings.offset, box: settings.box ?? null },
        ...{ polygon: settings.polygon ?? null, protect: settings.protect ?? [] },
        ...{ feather: settings.feather, radius: settings.radius },
        ...{ fineRadius: settings.fineRadius, strength: settings.strength },
        ...{ mode: settings.mode, channels: settings.channels, show: settings.show },
      };
      const { result, images } = await worker.run<DetailResult>(
        'transfer_detail',
        options,
        inputs.read,
        signal,
      );
      const notes = notesOf(
        files.map((name, index) => {
          const facts = result.inputs[imageOf.indexOf(index)];
          const converted =
            facts && !KEPT_MODES.has(facts.mode)
              ? `${name} has the mode ${facts.mode} and was converted to an 8-bit image.`
              : undefined;
          return { path: name, facts, converted };
        }),
      );
      return answerEdit({
        tool: 'image_transfer_detail',
        target,
        overwrite,
        record: record ? args : undefined,
        inputs: inputs.seen(),
        result,
        images,
        lines: [movedLine(result, args), textureLine(result)],
        notes: [...warningsOf(result, args), ...notes],
      });
    },
  };
}
