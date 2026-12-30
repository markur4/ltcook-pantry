/**
 * What the image tools that edit share: the fields for regions, protected pixels and the output
 * file, the check of the output before the worker runs, the write of the new PNG with its record,
 * and the lines of the answer that report the change. `image_mask` shares the fields, the check,
 * the write and the picture.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import type { Place } from '../place/run.js';
import { ImageAnswer, Refusal } from '../tools/tool.js';
import { boxSchema, bounds, count, path_, pixels, resolved } from './files.js';
import type { InputImage, OutputImage } from './worker.js';

/** `[x, y]` in pixel indices: `[8, 4]` is the center of the pixel in column 8 and row 4. */
export const pointSchema = z.array(z.number().min(-10_000_000).max(10_000_000)).length(2);
export const polygonSchema = z.array(pointSchema).min(3).max(1_000);
/** A box `[left, top, right, bottom]` or a polygon `[[x, y], ...]`. */
export const regionSchema = z.union([boxSchema, polygonSchema]);

/** The fields that every editing tool has, with the same meaning. */
export const editFields = {
  output: path_.describe(
    'Path of the new PNG file. Relative paths start in the workspace, or in `checkout`. ' +
      'Missing folders are created.',
  ),
  overwrite: z
    .boolean()
    .default(false)
    .describe('Replaces an existing `output`. An input is never replaced.'),
  protect: z
    .array(regionSchema)
    .max(64)
    .optional()
    .describe(
      'Regions whose pixels keep their exact bytes: boxes `[left, top, right, bottom]` or ' +
        'polygons `[[x, y], ...]`. The edit fades out before them when `feather` is set.',
    ),
  feather: z
    .number()
    .min(0)
    .max(256)
    .default(0)
    .describe(
      'Softens the edge of the region over this many pixels, inside the region, so no pixel ' +
        'outside it changes. Defaults to 0, a hard edge.',
    ),
  record: z
    .boolean()
    .default(false)
    .describe(
      'Also writes `<output>.json` with the arguments and the SHA-256 of each file, so the ' +
        'same call repeats the edit exactly.',
    ),
};

export const polygonField = polygonSchema
  .optional()
  .describe(
    'Limits the edit to a polygon `[[x, y], ...]` in pixel indices. It covers the pixels on ' +
      'its outline and inside it.',
  );

export const maskField = path_
  .optional()
  .describe(
    'Path of a gray image of the same size as the image that is edited: 0 keeps a pixel, ' +
      '255 takes the edit fully, and values between mix them. A mask with alpha is ' +
      'multiplied by it, so a shape on a transparent ground cuts itself out.',
  );

/** What the worker counted for every edit, with the keys that it sends. */
export interface ChangeReport {
  changed_pixels: number;
  changed_bounds: number[] | null;
  outside_changed_pixels: number;
  allowed_pixels: number;
  protected_pixels: number;
}

/** What every editing operation answers, beside its own facts. */
export interface EditResult {
  size: [width: number, height: number];
  mode: string;
  change: ChangeReport;
  picture?: { size: [width: number, height: number]; factor: number };
}

/** Where the new file goes, as the agent named it and as this process writes it. */
export interface EditTarget {
  name: string;
  file: string;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Windows treats names without regard to case, so two spellings of one file compare equal. */
const sameName = (one: string, other: string) =>
  process.platform === 'win32'
    ? path.resolve(one).toLowerCase() === path.resolve(other).toLowerCase()
    : path.resolve(one) === path.resolve(other);

/** The device and inode of a file, which name it however it is spelled, or nothing. */
async function identity(file: string): Promise<string | undefined> {
  try {
    const { dev, ino } = await stat(file, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/** Whether the name is taken, also by a link that leads nowhere. */
const isTaken = (file: string) =>
  lstat(file).then(
    () => true,
    () => false,
  );

/**
 * Whether a path has a colon after its root. On a Windows drive `a.png:b.png` is no file of its own.
 * It names a second stream of data inside `a.png`, so a write would change that file.
 */
export const namesStream = (file: string) =>
  file.slice(path.win32.parse(file).root.length).includes(':');

/** What a refusal of an existing file says where the tool has `overwrite`, and where it has none. */
const OR_OVERWRITE = 'Choose another name, or pass overwrite: true.';
export const OTHER_NAME = 'Choose another name.';

/**
 * A key for a file that need not exist yet: the real path of the deepest folder that exists and
 * the rest of the name, all without regard to case.
 */
async function newKey(file: string): Promise<string> {
  let folder = path.resolve(file);
  const rest: string[] = [];
  while (path.dirname(folder) !== folder) {
    rest.unshift(path.basename(folder));
    folder = path.dirname(folder);
    const real = await realpath(folder).catch(() => undefined);
    if (real !== undefined) return path.join(real, ...rest).toLowerCase();
  }
  return path.join(folder, ...rest).toLowerCase();
}

/**
 * Whether two new files would be one, also through a linked folder or a name in other letters.
 * Names that differ only in case count as one everywhere, because they are one on macOS and Windows.
 */
export async function isOneNewFile(one: string, other: string): Promise<boolean> {
  return (await newKey(one)) === (await newKey(other));
}

/**
 * Checks the output before any image is read, so that a call that cannot write costs nothing.
 * @param inputs The files that the call reads, as the agent named them.
 * @param overwrite `'never'` for a tool without that field, which then also refuses a link that
 * leads nowhere.
 * @param record Whether the call writes `<output>.json` too, which then must not exist either.
 * @throws A `Refusal` for a name without `.png`, on Windows for one with a colon, for an input, and for
 * an existing file without `overwrite`.
 */
export async function checkOutput(
  output: string,
  inputs: string[],
  home: Place,
  overwrite: boolean | 'never',
  record = false,
): Promise<EditTarget> {
  if (!/\.png$/i.test(output))
    throw new Refusal(`${output} must end in .png. It is written as a lossless PNG file.`);
  const file = resolved(output, home);
  if (process.platform === 'win32' && namesStream(file))
    throw new Refusal(`${output} contains a colon. On Windows it would write into another file.`);
  // > The same device and inode is the same file, also through a link, a hard link or a name
  // > in other letters on a folder that ignores case, such as a Windows drive in WSL.
  const existing = await identity(file);
  for (const input of inputs) {
    const source = resolved(input, home);
    if (sameName(source, file) || (existing && existing === (await identity(source))))
      throw new Refusal(`${output} is an input. Write the result to a new file.`);
  }
  if (overwrite === 'never') {
    if (await isTaken(file)) throw new Refusal(`${output} exists. ${OTHER_NAME}`);
  } else if (existing && !overwrite) throw new Refusal(`${output} exists. ${OR_OVERWRITE}`);
  if (record && overwrite !== true && (await identity(`${file}.json`)))
    throw new Refusal(`${output}.json exists. ${OR_OVERWRITE}`);
  return { name: output, file };
}

/**
 * Writes bytes to a file, so that no half-written file remains. Without `overwrite` the write
 * fails where a file appeared meanwhile, and a file that this call began is removed when the
 * write fails. With it, a temporary file is renamed over the old one.
 */
export async function writeNew(target: EditTarget, bytes: Uint8Array, overwrite: boolean) {
  await mkdir(path.dirname(target.file), { recursive: true });
  if (!overwrite) {
    // > A failed open created nothing, so its error goes out as it is and no file is removed.
    const handle = await open(target.file, 'wx');
    try {
      await handle.writeFile(bytes);
      await handle.close();
    } catch (error) {
      // < This call created the file, so it removes what it began and reports the write.
      await handle.close().catch(() => undefined);
      await rm(target.file, { force: true }).catch(() => undefined);
      throw error;
    }
    return;
  }
  const temporary = `${target.file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, target.file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** A refusal that names why a file could not be written. */
export function writeRefusal(name: string, error: unknown, remedy = OR_OVERWRITE): Refusal {
  const { code, syscall } = error as NodeJS.ErrnoException;
  // > `mkdir` answers EEXIST for a file where a folder should be. The output does not exist then.
  if (code === 'EEXIST' && syscall !== 'mkdir') return new Refusal(`${name} exists. ${remedy}`);
  return new Refusal(`${name} could not be written (${code ?? 'unknown error'}).`);
}

/** The name of a written file, with its Windows path where a session would not find it. */
export function writtenName({ name, file }: EditTarget): string {
  // > For `/tmp/new.png` in WSL, a session on Windows would look on its own drive.
  return name.startsWith('/') && file.startsWith('\\\\') ? `${name} (on Windows ${file})` : name;
}

/** The text with a last line about the picture, and the picture itself. */
export function withPicture(
  text: string[],
  { size, factor }: NonNullable<EditResult['picture']>,
  picture: OutputImage,
): ImageAnswer {
  const scale = factor === 1 ? 'at full size' : `shrunk by ${factor}`;
  const last = `The picture is ${count(size[0])} × ${count(size[1])}, ${scale}.`;
  return new ImageAnswer([...text, last].join('\n'), [
    { data: picture.bytes, mimeType: 'image/png' },
  ]);
}

/**
 * Wraps the function that reads the inputs, so that the record can name what was read.
 * @returns The wrapped function, and one that returns the images after the worker read them.
 */
export function remember(read: () => Promise<InputImage[]>) {
  let seen: InputImage[] = [];
  return {
    read: async () => (seen = await read()),
    seen: () => seen,
  };
}

/** What an editing tool hands over once the worker has answered. */
export interface EditAnswer {
  tool: string;
  target: EditTarget;
  overwrite: boolean;
  /** The arguments of the call, as the record keeps them. Undefined without `record`. */
  record: Record<string, unknown> | undefined;
  inputs: InputImage[];
  result: EditResult;
  images: OutputImage[];
  /** The tool's own lines, after the line about the output and before the line about the change. */
  lines: string[];
  /** Notes about the inputs, which close the text. */
  notes: string[];
}

/**
 * Writes the new PNG and its record, and answers with the text and the picture of `show`.
 * @throws A `Refusal` when the worker sent no image or a file cannot be written.
 */
export async function answerEdit(edit: EditAnswer): Promise<ImageAnswer | string> {
  const [output, picture] = edit.images;
  if (!output) throw new Refusal('The image worker gave no image.');
  try {
    await writeNew(edit.target, output.bytes, edit.overwrite);
  } catch (error) {
    throw writeRefusal(edit.target.name, error);
  }
  const [width, height] = edit.result.size;
  const text = [
    `Wrote ${writtenName(edit.target)}: ${count(width)} × ${count(height)}, ${edit.result.mode}.`,
    ...edit.lines,
    changeLine(edit.result.change),
  ];
  if (edit.record) {
    const name = `${edit.target.name}.json`;
    const record = {
      tool: edit.tool,
      arguments: edit.record,
      inputs: edit.inputs.map(({ name, bytes }) => ({ file: name, sha256: sha256(bytes) })),
      output: { file: edit.target.name, sha256: sha256(output.bytes) },
    };
    const target = { name, file: `${edit.target.file}.json` };
    try {
      // < `checkOutput` refused an existing record unless the call may overwrite.
      await writeNew(target, Buffer.from(`${JSON.stringify(record, null, 2)}\n`), true);
      text.push(`Record: ${name}`);
    } catch (error) {
      text.push(`No record: ${writeRefusal(name, error).message}`);
    }
  }
  if (edit.notes.length > 0) text.push('Notes:', ...edit.notes.map((note) => `- ${note}`));
  if (!picture || !edit.result.picture) return text.join('\n');
  return withPicture(text, edit.result.picture, picture);
}

/** The line that says what changed, and that nothing changed outside the region. */
export function changeLine(change: ChangeReport): string {
  const where = change.changed_bounds ? ` within ${bounds(change.changed_bounds)}` : '';
  const outside =
    change.outside_changed_pixels === 0
      ? 'none outside the region'
      : `${pixels(change.outside_changed_pixels)} outside the region`;
  const kept = change.protected_pixels > 0 ? `, ${pixels(change.protected_pixels)} protected` : '';
  return (
    `Changed ${pixels(change.changed_pixels)}${where}, ${outside} ` +
    `(region: ${pixels(change.allowed_pixels)}${kept}).`
  );
}
