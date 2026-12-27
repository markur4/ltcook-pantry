/**
 * The `image_warp` tool. It reads one image on the server's side, has the Python worker move the
 * chosen points while the rest stays in place, and writes the result as a new PNG.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import type { Tool } from '../tools/tool.js';
import {
  answerEdit,
  checkOutput,
  editFields,
  pointSchema,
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
  pixels,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import type { ImageWorker } from './worker.js';

const MOST_MOVES = 64;
const MOST_ANCHORS = 256;
/** Above this landmark error, in pixels, the answer says how to make the warp more exact. */
const LARGE_ERROR = 0.5;

const input = z.strictObject({
  file: path_.describe('Path of the image to warp.'),
  moves: z
    .array(
      z.strictObject({
        from: pointSchema.describe('Where the content is now, `[x, y]`.'),
        to: pointSchema.describe('Where it goes, `[x, y]`.'),
      }),
    )
    .min(1)
    .max(MOST_MOVES)
    .describe(
      `The points to move, 1 to ${MOST_MOVES}. A point is in pixel indices: \`[8, 4]\` is the ` +
        'center of the pixel in column 8 and row 4, and fractions lie between centers.',
    ),
  anchors: z
    .array(pointSchema)
    .max(MOST_ANCHORS)
    .optional()
    .describe(`Points whose content stays where it is, up to ${MOST_ANCHORS}.`),
  box: boxSchema
    .optional()
    .describe(
      'The region whose pixels may move, `[left, top, right, bottom]`, right and bottom ' +
        'exclusive. Its outer ring of pixels stays fixed. Defaults to the whole image.',
    ),
  protect: editFields.protect.describe(
    'Regions whose pixels keep their exact bytes: boxes `[left, top, right, bottom]` or ' +
      'polygons `[[x, y], ...]`. The warp is held still along their outlines.',
  ),
  method: z
    .enum(['smooth', 'mesh'])
    .default('smooth')
    .describe(
      '`smooth`, a thin-plate spline, bends evenly and is the default. `mesh` maps each ' +
        'triangle between the points affinely, so straight lines stay straight inside it.',
    ),
  interpolation: z
    .enum(['cubic', 'linear', 'nearest'])
    .default('cubic')
    .describe('How pixels are sampled. `nearest` mixes no colors, as for pixel art.'),
  output: editFields.output,
  overwrite: editFields.overwrite,
  record: editFields.record,
  show: z
    .boolean()
    .default(false)
    .describe(
      'Also shows the box before and after, with a grid that shows the deformation and marks ' +
        'at the points.',
    ),
  checkout: checkoutField,
});

/** What the worker's `warp` operation answers, with the keys that it sends. */
export interface WarpResult extends EditResult {
  warp: {
    method: 'smooth' | 'mesh';
    interpolation: 'cubic' | 'linear' | 'nearest';
    control_points: number;
    moves: number;
    largest_move: { length: number; to: [x: number, y: number] };
    landmark_error: number;
    out_of_image_samples: number;
    picture_scale?: number;
    picture_layout?: 'side' | 'stacked';
  };
  inputs: InputFacts[];
}

/** The modes that the worker keeps as they are. Any other mode became an 8-bit image. */
const KEPT_MODES = new Set(['L', 'RGB', 'RGBA']);

const length = (value: number) => `${Number(value.toFixed(2))} px`;
const error = (value: number) => (value < 0.001 ? 'below 0.001 px' : `${value.toFixed(3)} px`);

/** The tool's own lines: the moves, the method, what stays fixed and how exact it is. */
function linesOf(args: z.infer<typeof input>, result: WarpResult): string[] {
  const { warp, size } = result;
  const moves = args.moves.map(({ from, to }) => `${bounds(from)} → ${bounds(to)}`);
  const anchors = args.anchors?.length ?? 0;
  const lines = [
    `Moved ${count(warp.moves)} ${warp.moves === 1 ? 'point' : 'points'}: ${moves.join(', ')}.`,
    `Method ${warp.method}, ${warp.interpolation} sampling, ` +
      `${count(warp.control_points)} control points.`,
    `${count(anchors)} ${anchors === 1 ? 'anchor' : 'anchors'}. ` +
      `The edge of the box ${bounds(args.box ?? [0, 0, ...size])} stays fixed.`,
    `Largest move ${length(warp.largest_move.length)}, to ${bounds(warp.largest_move.to)}. ` +
      `Landmark error ${error(warp.landmark_error)}.`,
  ];
  if (warp.picture_scale !== undefined) {
    const places = warp.picture_layout === 'side' ? 'left and right' : 'above and below';
    lines.push(
      `The picture shows the box before and after, ${places}, at scale ${warp.picture_scale}. ` +
        'Circles mark the moves and squares the anchors.',
    );
  }
  return lines;
}

function notes(file: string, result: WarpResult): string[] {
  const { out_of_image_samples: outside, landmark_error: miss } = result.warp;
  const facts = result.inputs[0];
  const converted =
    facts && !KEPT_MODES.has(facts.mode)
      ? `${file} has the mode ${facts.mode} and was converted to an 8-bit image.`
      : undefined;
  const found = notesOf([{ path: file, facts, converted }]);
  if (outside > 0)
    found.push(`${pixels(outside)} took the color of the image border, from beyond it.`);
  if (miss > LARGE_ERROR)
    found.push('The points are not met exactly. A smaller `box` around them is more exact.');
  return found;
}

/** The option `limits` is for tests: it shortens the bytes that a call may read. */
export function createImageWarpTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_warp',
    description:
      'Moves chosen points of an image to new places and writes the result as a new PNG: ' +
      'each point in `moves` takes the content at `from` to `to`, while `anchors`, the edge ' +
      'of `box` and `protect` regions stay fixed, and no pixel outside the box changes. It ' +
      'answers with the changed pixels, the largest move and how exactly the points are met. ' +
      'Use it to shift or reshape part of a picture, such as to center a knob, straighten a ' +
      'bent line or nudge a shape, instead of a script: resizing a crop also moves and ' +
      'stretches its lettering, and one affine transform cannot hold three corners and move ' +
      'the center. Give a tight `box`, and anchor or protect what must not bend, such as ' +
      'lettering. `method` is `smooth` (default) or `mesh`, and `show: true` shows before ' +
      'and after with a grid. A warp that would fold the image over itself, and points that ' +
      'conflict, are refused with their place. To place a patch from another image use ' +
      '`image_composite`, and to look closely at a region use `image_montage`. Relative ' +
      'paths start in the workspace, or in `checkout`. Limits: ' +
      `${mebibytes(limits.file)} and 64 million pixels per image.`,
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const args = input.parse(raw);
      const { file, moves, anchors, box, protect, method, interpolation, show } = args;
      const session = await sessionPlace(workspace, [args.checkout, file, args.output], {
        writes: true,
      });
      const home = args.checkout === undefined ? session : placeOf(args.checkout, session);
      // > The output is checked first, so that a call that cannot write reads nothing.
      const target = await checkOutput(args.output, [file], home, args.overwrite, args.record);
      const source = remember(await checkImages('image_warp', [file], home, limits, signal));
      const options = {
        moves,
        anchors: anchors ?? [],
        box: box ?? null,
        protect: protect ?? [],
        ...{ method, interpolation, show },
      };
      const { result, images } = await worker.run<WarpResult>('warp', options, source.read, signal);
      return answerEdit({
        tool: 'image_warp',
        target,
        overwrite: args.overwrite,
        record: args.record ? args : undefined,
        inputs: source.seen(),
        result,
        images,
        lines: linesOf(args, result),
        notes: notes(file, result),
      });
    },
  };
}
