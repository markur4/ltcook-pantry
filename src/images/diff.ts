/**
 * The `image_diff` tool. It reads two image files and an optional mask on the server's side, sends
 * their bytes to the Python worker, and turns the worker's numbers into a short text report.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { ImageAnswer, Refusal, type Tool } from '../tools/tool.js';
import {
  bounds,
  boxSchema,
  checkImages,
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  noteLines,
  notesOf,
  path_,
  pictureOf,
  pixels,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import type { ImageWorker } from './worker.js';

const input = z.strictObject({
  before: path_.describe('Path of the image before the edit.'),
  after: path_.describe('Path of the image after the edit. It has the size of `before`.'),
  allowedBox: boxSchema
    .optional()
    .describe(
      'Where changes are allowed: `[left, top, right, bottom]` in pixels, right and bottom ' +
        'exclusive. Not together with `allowedMask`.',
    ),
  allowedMask: path_
    .optional()
    .describe(
      'Path of a grayscale image of the size of `before`, with 255 where changes are allowed ' +
        'and 0 elsewhere. Not together with `allowedBox`.',
    ),
  threshold: z
    .int()
    .min(0)
    .max(255)
    .default(0)
    .describe('Counts the pixels whose largest channel difference is above this. Defaults to 0.'),
  heatmap: z
    .boolean()
    .default(false)
    .describe('Adds an image of the changes, in gray. Defaults to false.'),
  heatmapBox: boxSchema
    .optional()
    .describe(
      'The part of the image that the heatmap shows: `[left, top, right, bottom]`, right and ' +
        'bottom exclusive. Only with `heatmap`. It defaults to the whole image.',
    ),
  checkout: checkoutField,
});

type Box = [left: number, top: number, right: number, bottom: number];

/** What the worker's `diff` operation measured, with the keys that it sends. */
export interface DiffSummary {
  size: [width: number, height: number];
  /** The mode in which the images were compared. */
  mode: string;
  changed_pixels: number;
  changed_bounds: Box | null;
  worst_delta: number;
  worst_position: [x: number, y: number] | null;
  inside_changed_pixels: number | null;
  outside_changed_pixels: number | null;
  outside_changed_bounds: Box | null;
  threshold: number;
  above_threshold_pixels: number;
  mae: number;
  rmse: number;
  psnr: number | null;
}

/** `inputs` has one entry for each image that was sent, the mask included. */
export interface DiffResult {
  summary: DiffSummary;
  inputs: InputFacts[];
  /** The part of the image that the heatmap shows. Only a call with `heatmap` has it. */
  heatmap_box?: Box;
}

/** What the agent was told about each input beyond the numbers. */
function diffNotes(
  { summary, inputs }: DiffResult,
  names: { path: string; role: 'image' | 'mask' }[],
): string[] {
  return notesOf(
    names.map(({ path, role }, index) => {
      const facts = inputs[index];
      // > The worker brings a mask to gray, and the two images to one common mode.
      const compared = role === 'mask' ? 'L' : summary.mode;
      const converted =
        facts && facts.mode !== compared
          ? `${path} has the mode ${facts.mode} and was compared in ${compared}.`
          : undefined;
      return { path, facts, converted };
    }),
  );
}

/** The text that the agent reads, with every number that the worker measured. */
export function reportOf(
  result: DiffResult,
  names: { path: string; role: 'image' | 'mask' }[],
  region: { box?: readonly number[] | undefined; mask?: string | undefined } = {},
): string {
  const { summary: s } = result;
  const size = `${count(s.size[0])} × ${count(s.size[1])} pixels`;
  const notes = noteLines(diffNotes(result, names));
  if (s.changed_pixels === 0)
    return [`The images are identical: ${size}, ${s.mode}.`, ...notes].join('\n');

  const where = s.changed_bounds ? `, within ${bounds(s.changed_bounds)}` : '';
  const lines = [
    `${size}, compared in ${s.mode}.`,
    `Changed: ${pixels(s.changed_pixels)}${where} ` +
      '(left, top, right, bottom; right and bottom are exclusive).',
  ];
  if (s.worst_position)
    lines.push(
      `Largest change: ${count(s.worst_delta)} of 255 in one channel, ` +
        `at x=${s.worst_position[0]}, y=${s.worst_position[1]}.`,
    );
  if (s.inside_changed_pixels !== null && s.outside_changed_pixels !== null) {
    const allowed = region.box ? `box ${bounds(region.box)}` : `mask (${region.mask ?? ''})`;
    const outside =
      s.outside_changed_pixels === 0
        ? 'Outside it: nothing changed.'
        : `Outside it: ${pixels(s.outside_changed_pixels)} changed` +
          (s.outside_changed_bounds ? `, within ${bounds(s.outside_changed_bounds)}.` : '.');
    lines.push(
      `Inside the allowed ${allowed}: ${pixels(s.inside_changed_pixels)} changed. ${outside}`,
    );
  }
  lines.push(
    `Above the threshold ${s.threshold} (a channel differs by more than that): ` +
      `${pixels(s.above_threshold_pixels)}.`,
  );
  const figures = [
    `MAE ${s.mae.toLocaleString('en-US', { maximumSignificantDigits: 4 })}`,
    `RMSE ${s.rmse.toLocaleString('en-US', { maximumSignificantDigits: 4 })}`,
    ...(s.psnr === null
      ? []
      : [`PSNR ${s.psnr.toLocaleString('en-US', { maximumFractionDigits: 2 })} dB`]),
  ];
  lines.push(`${figures.join(', ')}.`, ...notes);
  return lines.join('\n');
}

/** The line that says which part of the image the heatmap shows, and how to read its grays. */
function heatmapLine({ heatmap_box: shown }: DiffResult): string {
  if (!shown) throw new Refusal('The image worker gave no heatmap box.');
  const size = `${count(shown[2] - shown[0])} × ${count(shown[3] - shown[1])} pixels`;
  return (
    `Heatmap: the box ${bounds(shown)}, ${size}. Black is unchanged. A changed pixel is ` +
    '64 + delta × 191 // 255, where delta is its largest channel change, so a change of 1 is ' +
    'dark gray (64) and a change of 255 is white.'
  );
}

/** The options are for tests: `limits` shortens the bytes that a call may read. */
export function createImageDiffTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
}): Tool {
  return {
    name: 'image_diff',
    description:
      'Compares two image files pixel for pixel and answers with a short text report. Use it ' +
      'in place of a script with PIL or NumPy to check whether an edit changed only the pixels ' +
      'that it should have changed. The report gives the size and the mode of the comparison, ' +
      'the number of changed pixels with their bounds, the largest change and its position, ' +
      'how many changes lie inside and outside an allowed region and where the outside ones ' +
      'are, the number of pixels above a threshold, and the MAE, RMSE and PSNR. A pixel counts ' +
      'as changed when any channel differs, alpha included. `before` and `after` are the paths ' +
      'of the two images, which need the same size. `allowedBox` is ' +
      '`[left, top, right, bottom]` in pixels, with right and bottom exclusive. `allowedMask` ' +
      'is the path of a grayscale image of the same size, with 255 where changes are allowed ' +
      'and 0 elsewhere. Give at most one of them. `threshold` is from 0 to 255 and defaults ' +
      'to 0. With `heatmap`, the answer also holds a gray PNG of the changes, in which black ' +
      'is unchanged and a changed pixel is brighter the larger its change, so that a change ' +
      'of 1 stays visible; `heatmapBox` limits it to a box and needs `heatmap`. The heatmap ' +
      'may have 1,568 pixels on its long side, and a larger one is refused with a box that ' +
      'fits. Relative paths start in the workspace, or in `checkout`. It reads PNG, JPEG, ' +
      'WebP, GIF, BMP and TIFF files with 8 bits per channel, takes the first frame of an ' +
      'animation, and turns an image upright by its EXIF orientation. Images in different ' +
      'modes are compared in the richer one, and the report says so. Limits: ' +
      `${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per call, and 64 million ` +
      'pixels per image. It never writes.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { before, after, allowedBox, allowedMask, threshold, heatmap, heatmapBox, checkout } =
        input.parse(raw);
      if (allowedBox && allowedMask)
        throw new Refusal('Give either allowedBox or allowedMask, not both.');
      if (heatmapBox && !heatmap) throw new Refusal('Give heatmapBox only together with heatmap.');
      const session = await sessionPlace(workspace, [checkout, before, after, allowedMask]);
      const home = checkout === undefined ? session : placeOf(checkout, session);
      const names = [
        { path: before, role: 'image' as const },
        { path: after, role: 'image' as const },
        ...(allowedMask === undefined ? [] : [{ path: allowedMask, role: 'mask' as const }]),
      ];
      const read = await checkImages(
        'image_diff',
        names.map(({ path }) => path),
        home,
        limits,
        signal,
      );
      // > Only the bytes go to the worker. It never sees a path, and it reads them in its turn.
      const options = {
        ...{ allowedBox: allowedBox ?? null, threshold },
        ...{ heatmap, heatmapBox: heatmapBox ?? null },
      };
      const { result, images } = await worker.run<DiffResult>('diff', options, read, signal);
      const report = reportOf(result, names, { box: allowedBox, mask: allowedMask });
      if (!heatmap) return report;
      return new ImageAnswer(`${report}\n${heatmapLine(result)}`, [pictureOf(images)]);
    },
  };
}
