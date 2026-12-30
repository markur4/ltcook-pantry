/**
 * The `image_montage` tool. It reads image files on the server's side, sends their bytes to the
 * Python worker with the panels that name them by index, and answers with one sheet as a PNG and
 * a short text that says where each panel lies. With two or more panels it also writes a page for
 * a person, and the text ends with the page's path. With `output` it also saves the sheet as a new
 * PNG file.
 */
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { ImageAnswer, Refusal, type Tool } from '../tools/tool.js';
import {
  checkOutput,
  OTHER_NAME,
  writeNew,
  writeRefusal,
  writtenName,
  type EditTarget,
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
  noteLines,
  notesOf,
  path_,
  pictureOf,
  resolved,
  type ImageLimits,
  type InputFacts,
} from './files.js';
import { pageOf, writePage } from './page.js';
import type { ImageWorker } from './worker.js';

const MOST_PANELS = 24;
const MOST_LABEL = 200;

const input = z.strictObject({
  panels: z
    .array(
      z.strictObject({
        file: path_.describe('Path of the image file.'),
        label: z
          .string()
          .max(MOST_LABEL)
          .optional()
          .describe(`A caption on one line, up to ${MOST_LABEL} characters.`),
        box: boxSchema
          .optional()
          .describe(
            'The region of this image: `[left, top, right, bottom]` in pixels, right and ' +
              'bottom exclusive. It wins over `box`. Defaults to the whole image.',
          ),
      }),
    )
    .min(1)
    .max(MOST_PANELS)
    .describe(`The regions to show, in order. 1 to ${MOST_PANELS}.`),
  layout: z
    .enum(['row', 'column', 'grid'])
    .default('row')
    .describe('How the panels lie on the sheet. Defaults to `row`.'),
  columns: z
    .int()
    .min(1)
    .optional()
    .describe('The columns of a grid, up to the number of panels. Only with `grid`.'),
  box: boxSchema.optional().describe('One region for every panel that has no `box` of its own.'),
  scale: z
    .number()
    .positive()
    .default(1)
    .describe('Size factor of every panel. Defaults to 1. Above 1 enlarges, below 1 shrinks.'),
  page: z
    .boolean()
    .default(true)
    .describe(
      'Writes a page for a person that shows one panel at a time and steps to the next with ' +
        'a click or a tap. Needs two or more panels.',
    ),
  output: path_
    .optional()
    .describe(
      'Path of a new PNG file for this picture. It gets the bytes that the answer shows, and ' +
        'never replaces a file. Relative paths start in the workspace, or in `checkout`. ' +
        'Missing folders are created.',
    ),
  checkout: checkoutField,
});

/** What the worker's `montage` operation made, with the keys that it sends. */
export interface MontageResult {
  /** The width and the height of the sheet. */
  size: [width: number, height: number];
  scale: number;
  /** One entry for each panel, in the order of the request. */
  panels: { label: string; source_box: Box; output_box: Box }[];
  /** One entry for each distinct file that was sent. */
  inputs: InputFacts[];
}

export type Box = [left: number, top: number, right: number, bottom: number];

/** The modes that the worker keeps as they are. Any other mode became an 8-bit image. */
const KEPT_MODES = new Set(['L', 'RGB', 'RGBA']);

/** The text that the agent reads: the sheet, then each panel, then the notes about the files. */
function textOf(result: MontageResult, panels: { file: string }[], files: string[]): string {
  const [width, height] = result.size;
  const placed = result.panels.map(({ label, source_box, output_box }, index) => {
    const { file } = panels[index]!;
    const name = label ? `"${label}" (${file})` : file;
    return `${index + 1}. ${name}: source ${bounds(source_box)}, output ${bounds(output_box)}`;
  });
  const notes = notesOf(
    files.map((path, index) => {
      const facts = result.inputs[index];
      const converted =
        facts && !KEPT_MODES.has(facts.mode)
          ? `${path} has the mode ${facts.mode} and was converted to an 8-bit image.`
          : undefined;
      return { path, facts, converted };
    }),
  );
  return [
    `The sheet is ${count(width)} × ${count(height)} pixels, at scale ${result.scale}.`,
    'Panels (boxes are [left, top, right, bottom]; right and bottom are exclusive):',
    ...placed,
    ...noteLines(notes),
  ].join('\n');
}

/**
 * Saves the picture of the answer as the new file of `output`.
 * @returns The line that names the file, as the other image tools write it.
 * @throws A `Refusal` when it cannot be written, so that no answer looks as if the file were there.
 */
async function saveSheet(
  target: EditTarget,
  [width, height]: MontageResult['size'],
  png: Uint8Array,
): Promise<string> {
  try {
    await writeNew(target, png, false);
  } catch (error) {
    throw writeRefusal(target.name, error, OTHER_NAME);
  }
  return `Wrote ${writtenName(target)}: ${count(width)} × ${count(height)}, RGBA.`;
}

/**
 * The option `pages` is the folder of the pages. Without it no page is written. The other option
 * is for tests: `limits` shortens the bytes that a call may read.
 */
export function createImageMontageTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
  pages,
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
  pages?: string;
}): Tool {
  return {
    name: 'image_montage',
    description:
      'Shows regions of one or more image files, enlarged and side by side, as one PNG image ' +
      'in the answer. Use it to look closely at small text or fine details, and to compare ' +
      'the same region in several images: give the region as `box` and a `scale` above 1. ' +
      'One call replaces a script that crops or enlarges images and a Read of each crop. ' +
      '`panels` has 1 to ' +
      `${MOST_PANELS} entries. Each names a \`file\`, and may have a \`label\`, which is drawn ` +
      'as a caption, and a `box`, which is `[left, top, right, bottom]` in pixels with right ' +
      'and bottom exclusive. The same file may appear in several panels, and is read once. ' +
      '`box` applies to every panel without its own. `layout` is `row`, `column` or `grid`, ' +
      'and defaults to `row`; `columns` sets the columns of a grid. `scale` is a positive ' +
      'factor, defaults to 1, and enlarges or shrinks every panel. The text gives the size ' +
      'of the sheet and the scale, then for each panel its number, label, file, source box ' +
      'and output box, and notes about inputs that were converted, turned upright by their ' +
      'EXIF orientation, or cut to their first frame. The sheet may have 1,568 pixels on its ' +
      'long side. A larger sheet is refused with the largest scale that fits, or with advice ' +
      'to use fewer panels, a smaller box or shorter labels. Relative paths start in the ' +
      'workspace, or in `checkout`. It reads PNG, JPEG, WebP, GIF, BMP and TIFF files with ' +
      'a depth of 8 bits per channel. Limits: ' +
      `${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per call, and 64 million ` +
      'pixels per image. With two or more panels it also writes a page for a person, which ' +
      'flips between the panels with a click or a tap, and the text ends with its path; ' +
      '`page: false` leaves it out. When a person wants to compare the images, give them that ' +
      'page, for example by sending the file. To save the picture itself, such as for a ' +
      'document or a person who needs a file, give `output`: that new PNG file gets exactly ' +
      'this picture, and no file is ever replaced. Without `output` it changes no file of the ' +
      "workspace, because the page goes to the pantry's data folder, which keeps it for at " +
      'least a day.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,
    // > With `output` it writes a new file, and nothing else of the user's. So no host need ask.
    addsOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { panels, layout, columns, box, scale, page, output, checkout } = input.parse(raw);
      if (columns !== undefined && layout !== 'grid')
        throw new Refusal('Give columns only together with the layout grid.');
      const named = [checkout, ...panels.map(({ file }) => file), output];
      const session = await sessionPlace(workspace, named, { writes: output !== undefined });
      const home = checkout === undefined ? session : placeOf(checkout, session);
      // > A file is distinct by its resolved path, so that two spellings of one path read once.
      const files: string[] = [];
      const indexes = new Map<string, number>();
      const imageOf = panels.map(({ file }) => {
        const key = resolved(file, home);
        let index = indexes.get(key);
        if (index === undefined) {
          index = files.length;
          indexes.set(key, index);
          files.push(file);
        }
        return index;
      });
      // > Checked before any image is read, so that a file that cannot be written costs nothing.
      const target =
        output === undefined ? undefined : await checkOutput(output, files, home, 'never');
      const read = await checkImages('image_montage', files, home, limits, signal);
      // > Only the bytes go to the worker. It never sees a path, and it reads them in its turn.
      const options = {
        panels: panels.map(({ label, box: own }, number) => ({
          image: imageOf[number]!,
          ...(label !== undefined && { label }),
          box: own ?? null,
        })),
        ...{ layout, columns: columns ?? null, box: box ?? null, scale },
      };
      const { result, images } = await worker.run<MontageResult>('montage', options, read, signal);
      const picture = pictureOf(images);
      let text = textOf(result, panels, files);
      // > Saved before the page is written, so that a page that fails never affects the file.
      if (target) text = `${await saveSheet(target, result.size, picture.data)}\n${text}`;
      if (!page || pages === undefined || result.panels.length < 2)
        return new ImageAnswer(text, [picture]);
      // > A page is an extra for the person. When it fails, the sheet is answered all the same.
      const html = pageOf(
        images[0]!.bytes,
        result.size,
        result.panels.map(({ label, output_box }, index) => ({
          name: label || path.basename(panels[index]!.file),
          box: output_box,
        })),
      );
      const note = await writePage(pages, html).then(
        (file) => `Page: ${file}`,
        (error: NodeJS.ErrnoException) =>
          `No page: it could not be written (${error.code ?? 'unknown error'}).`,
      );
      return new ImageAnswer(`${text}\n${note}`, [picture]);
    },
  };
}
