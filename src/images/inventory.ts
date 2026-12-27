/**
 * The `image_inventory` tool. It examines a folder of images, or a list of image files, in one
 * call and reports damaged images, copies, and images and companion files that do not match up. The
 * names are paired here, and the Python worker decodes the images.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import {
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  path_,
  resolved,
} from './files.js';
import { byName, MOST_ENTRIES, namedFiles, walkFolder } from './folder.js';
import {
  examine,
  MOST_IMAGES,
  MOST_TOTAL_BYTES,
  type InventoryLimits,
} from './inventory-examine.js';
import { pair } from './inventory-pairs.js';
import { ROW_HEADER, rowOf, summaryOf } from './inventory-report.js';
import type { ImageWorker } from './worker.js';

const MOST_FILES = 500;
const MOST_EXCLUDED = 50;
const MOST_SUFFIXES = 10;
const MOST_ROWS = 200;

const input = z.strictObject({
  folder: path_
    .optional()
    .describe('Path of the folder to examine. Give either `folder` or `files`.'),
  files: z
    .array(path_)
    .min(1)
    .max(MOST_FILES)
    .optional()
    .describe(`Paths of image files, in place of \`folder\`. 1 to ${MOST_FILES}.`),
  recursive: z
    .boolean()
    .optional()
    .describe('Whether subfolders are examined too. Defaults to true. Only with `folder`.'),
  exclude: z
    .array(z.string().min(1).max(255))
    .max(MOST_EXCLUDED)
    .optional()
    .describe(
      'Names of folders to leave out, such as `["drafts"]`, at any depth and in any case. ' +
        'Names, not paths. Only with `folder`.',
    ),
  companions: z
    .array(z.string().regex(/^\.[^\\/]+$/, 'A suffix begins with a dot and has no slash.'))
    .max(MOST_SUFFIXES)
    .optional()
    .describe(
      'Suffixes of the files that belong to an image by its name, such as `[".txt"]` or ' +
        '`[".caption.txt", ".json"]`. Without it nothing is paired.',
    ),
  rows: z
    .int()
    .min(0)
    .max(MOST_ROWS)
    .default(0)
    .describe(
      `How many images to list in detail, as CSV. 0 to ${MOST_ROWS}. Defaults to 0, because the ` +
        'answer names every finding without it.',
    ),
  after: path_
    .optional()
    .describe(
      'The path of the last image of the previous page, to list the rows behind it. Needs ' +
        '`rows` above 0.',
    ),
  checkout: checkoutField,
});

/** Suffixes that differ only in case are one suffix, as it was written first. */
const distinct = (suffixes: string[]) => {
  const lower = suffixes.map((suffix) => suffix.toLowerCase());
  return suffixes.filter((_, index) => lower.indexOf(lower[index]!) === index);
};

/** The options `limits` and `entries` are for tests, which shorten them. */
export function createImageInventoryTool({
  worker,
  limits = {
    file: MOST_FILE_BYTES,
    call: MOST_CALL_BYTES,
    images: MOST_IMAGES,
    total: MOST_TOTAL_BYTES,
  },
  entries = MOST_ENTRIES,
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: InventoryLimits;
  entries?: number;
}): Tool {
  return {
    name: 'image_inventory',
    description:
      'Checks a folder of images, or a list of image files, in one call, in place of a script ' +
      'with find, sha256sum and Pillow. It decodes every image completely, of an animation the ' +
      'first frame, and names the damaged ones, also those that a viewer still opens. It names ' +
      'copies, by bytes and by pixels, such as a file that was saved again with other metadata, ' +
      'and files whose suffix names another format. With `companions` such as `[".txt"]` it ' +
      'names the images without their file, the empty files, the files without an image or with ' +
      'several, and names that differ only in case. Image and companion pair by name within one ' +
      'folder. It counts the images of each folder and gives their formats, upright sizes and modes, ' +
      'with the names of the few that differ from the rest. `rows` also lists images as CSV ' +
      'with format, size, mode, frames, bytes and SHA-256, and `after` gives the next page. ' +
      'For a single image use `file_inspect`, for two images ' +
      'whose pixels differ `image_diff`, and to look at images `image_montage`. Give `folder` ' +
      `or 1 to ${MOST_FILES} \`files\`. \`exclude\` names folders to leave out, ` +
      '`recursive: false` stays in the folder itself, and links below it are not followed. ' +
      'It reads PNG, JPEG, WebP, GIF, BMP and TIFF, never opens a companion, and changes no ' +
      `file. Limits: ${mebibytes(limits.file)} per file, and ${count(limits.images)} images ` +
      `and ${mebibytes(limits.total)} per call; a partial result says so in its first line. ` +
      'Relative paths start in the workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      const { folder, files, recursive, exclude, rows, after, checkout } = request;
      if ((folder === undefined) === (files === undefined))
        throw new Refusal('Give exactly one of folder and files.');
      if (files && (recursive !== undefined || exclude !== undefined))
        throw new Refusal('Give recursive and exclude only together with folder.');
      const slashed = exclude?.find((name) => /[\\/]/.test(name));
      if (slashed !== undefined)
        throw new Refusal(`exclude takes folder names, such as drafts, and no path: ${slashed}`);
      if (after !== undefined && rows === 0)
        throw new Refusal('Give after only together with rows above 0.');
      const suffixes = distinct(request.companions ?? []);
      const session = await sessionPlace(workspace, [checkout, folder, ...(files ?? [])]);
      const home = checkout === undefined ? session : placeOf(checkout, session);

      const found =
        folder !== undefined
          ? await walkFolder(resolved(folder, home), folder, {
              ...{ recursive: recursive ?? true, exclude: exclude ?? [] },
              ...{ suffixes, most: entries, signal },
            })
          : await namedFiles(
              files!.map((shown) => ({ shown, key: resolved(shown, home) })),
              suffixes,
              signal,
            );
      const names = found.images.map(({ shown }) => shown);
      const pairs = await pair(
        found.folders,
        suffixes,
        new Set(names),
        folder !== undefined,
        signal,
      );

      // > A later page reads only its own images, and repeats no finding.
      const behind = after === undefined ? 0 : names.findIndex((name) => byName(name, after) > 0);
      const start = behind < 0 ? names.length : behind;
      const taken = after === undefined ? found.images : found.images.slice(start, start + rows);
      const results = await examine(worker, taken, limits, signal);

      const title = folder?.replace(/(?<=.)[\\/]+$/, '');
      const lines =
        after === undefined ? summaryOf({ title, found, pairs, suffixes, results }) : [];
      if (rows > 0 && (after !== undefined || names.length > 0)) {
        const listed = results.slice(0, rows);
        lines.push(
          ROW_HEADER,
          ...listed.map((result, index) => {
            const name = names[start + index]!;
            return rowOf(name, result, pairs.states.get(name), suffixes);
          }),
        );
        const end = start + listed.length;
        const left = names.length - end;
        if (left > 0)
          lines.push(
            `${count(left)} more ${left === 1 ? 'row' : 'rows'}. For the next page, call again ` +
              `with \`after: ${JSON.stringify(names[end - 1])}\`.`,
          );
      } else if (rows === 0 && names.length > 0)
        lines.push(
          '`rows: 50` lists each image with format, size, mode, frames, bytes and SHA-256.',
        );
      return lines.join('\n');
    },
  };
}
