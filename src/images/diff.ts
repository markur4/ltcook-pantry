/**
 * The `image_diff` tool. It reads two image files and an optional mask on the server's side, sends
 * their bytes to the Python worker, and turns the worker's numbers into a short text report.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { DiskFile, MEGABYTE } from '../files/source.js';
import { hostPath, locate, type Place } from '../place/run.js';
import { Refusal, type Tool } from '../tools/tool.js';
import type { ImageWorker, InputImage } from './worker.js';

/** One file may have this many bytes, and so may all files of one call together. */
export const MOST_FILE_BYTES = 64 * MEGABYTE;
export const MOST_CALL_BYTES = 200 * MEGABYTE;

const path_ = z.string().min(1).max(4_096);

const input = z.strictObject({
  before: path_.describe('Path of the image before the edit.'),
  after: path_.describe('Path of the image after the edit. It has the size of `before`.'),
  allowedBox: z
    .array(z.int().min(0))
    .length(4)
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
  checkout: path_
    .optional()
    .describe('Absolute path of another checkout or worktree. Relative paths then belong to it.'),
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

/** What the worker found out about one input file. `mode` is the mode before any conversion. */
export interface InputFacts {
  format: string;
  mode: string;
  frames: number;
  oriented: boolean;
}

/** `inputs` has one entry for each image that was sent, the mask included. */
export interface DiffResult {
  summary: DiffSummary;
  inputs: InputFacts[];
}

export interface ImageDiffLimits {
  /** Bytes for one file. */
  file: number;
  /** Bytes for all files of one call. */
  call: number;
}

const count = (value: number) => value.toLocaleString('en-US');
const pixels = (value: number) => `${count(value)} ${value === 1 ? 'pixel' : 'pixels'}`;
/** Coordinates stay plain digits, because `[1,024, 0]` could read as five numbers. */
const bounds = (box: readonly number[]) => `[${box.join(', ')}]`;
const mebibytes = (bytes: number) => `${bytes / MEGABYTE} MiB`;

/**
 * Checks the files as the `file_inspect` tool does, so that a path means the same in both tools.
 * The sizes come first, so that no byte is read for a call that would be refused.
 * @returns A function that reads the bytes, for the worker to call once the call has its place.
 * @throws A `Refusal` for a missing file, one that is no file, or one beyond a limit.
 */
async function checkImages(
  names: string[],
  home: Place,
  limits: ImageDiffLimits,
  signal: AbortSignal,
): Promise<() => Promise<InputImage[]>> {
  const files = names.map((name) => new DiskFile(name, hostPath(placeOf(name, home))));
  const sizes = await Promise.all(files.map((file) => file.size()));
  let total = 0;
  for (const [index, size] of sizes.entries()) {
    const name = names[index]!;
    if (size > limits.file)
      throw new Refusal(
        `${name} has ${count(size)} bytes. ` +
          `image_diff reads up to ${mebibytes(limits.file)} per file.`,
      );
    total += size;
    if (total > limits.call)
      throw new Refusal(
        `${name} brings the images to ${count(total)} bytes. ` +
          `image_diff reads up to ${mebibytes(limits.call)} per call.`,
      );
  }
  return async () => {
    signal.throwIfAborted();
    const read = await Promise.all(files.map((file) => file.bytes(limits.file)));
    return read.map(({ bytes }, index) => ({ name: names[index]!, bytes }));
  };
}

/** What the agent was told about each input beyond the numbers. */
function notesOf(
  { summary, inputs }: DiffResult,
  names: { path: string; role: 'image' | 'mask' }[],
): string[] {
  return names.flatMap(({ path, role }, index) => {
    const facts = inputs[index];
    if (!facts) return [];
    // > The worker brings a mask to gray, and the two images to one common mode.
    const compared = role === 'mask' ? 'L' : summary.mode;
    const notes: string[] = [];
    if (facts.mode !== compared)
      notes.push(`${path} has the mode ${facts.mode} and was compared in ${compared}.`);
    if (facts.oriented) notes.push(`${path} was turned upright by its EXIF orientation.`);
    if (facts.frames > 1) notes.push(`${path} used its first of ${count(facts.frames)} frames.`);
    return notes;
  });
}

/** The text that the agent reads, with every number that the worker measured. */
export function reportOf(
  result: DiffResult,
  names: { path: string; role: 'image' | 'mask' }[],
  region: { box?: readonly number[] | undefined; mask?: string | undefined } = {},
): string {
  const { summary: s } = result;
  const size = `${count(s.size[0])} × ${count(s.size[1])} pixels`;
  const notes = notesOf(result, names);
  const noteLines = notes.length > 0 ? ['Notes:', ...notes.map((note) => `- ${note}`)] : [];
  if (s.changed_pixels === 0)
    return [`The images are identical: ${size}, ${s.mode}.`, ...noteLines].join('\n');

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
  lines.push(`${figures.join(', ')}.`, ...noteLines);
  return lines.join('\n');
}

/** The options are for tests: `limits` shortens the bytes that a call may read. */
export function createImageDiffTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageDiffLimits;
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
      'to 0. Relative paths start in the workspace, or in `checkout`. It reads PNG, JPEG, ' +
      'WebP, GIF, BMP and TIFF files with 8 bits per channel, takes the first frame of an ' +
      'animation, and turns an image upright by its EXIF orientation. Images in different ' +
      'modes are compared in the richer one, and the report says so. Limits: ' +
      `${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per call, and 64 million ` +
      'pixels per image. It never writes.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { before, after, allowedBox, allowedMask, threshold, checkout } = input.parse(raw);
      if (allowedBox && allowedMask)
        throw new Refusal('Give either allowedBox or allowedMask, not both.');
      const session = locate(workspace);
      const home = checkout === undefined ? session : placeOf(checkout, session);
      const names = [
        { path: before, role: 'image' as const },
        { path: after, role: 'image' as const },
        ...(allowedMask === undefined ? [] : [{ path: allowedMask, role: 'mask' as const }]),
      ];
      const read = await checkImages(
        names.map(({ path }) => path),
        home,
        limits,
        signal,
      );
      // > Only the bytes go to the worker. It never sees a path, and it reads them in its turn.
      const { result } = await worker.run<DiffResult>(
        'diff',
        { allowedBox: allowedBox ?? null, threshold },
        read,
        signal,
      );
      return reportOf(result, names, { box: allowedBox, mask: allowedMask });
    },
  };
}
