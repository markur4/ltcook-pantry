/**
 * The `image_compare_set` tool. It pairs the images of two folders by their names, and shows one
 * page of the pairs as a single PNG, with an empty place where an image is missing. The names are
 * paired here, and the Python worker draws the page.
 */
import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import type { Place } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { ImageAnswer, Refusal, type Tool } from '../tools/tool.js';
import {
  aheadOf,
  listed,
  oneLine,
  overviewOf,
  pageLines,
  type Cell,
  type Cells,
  type CompareResult,
} from './compare-report.js';
import {
  rowsOfFolders,
  rowsOfList,
  SIDES,
  type NamedPair,
  type Picture,
  type Row,
  type Side,
} from './compare-rows.js';
import {
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  path_,
  pictureOf,
  resolved,
  type ImageLimits,
} from './files.js';
import { codeOf, MOST_ENTRIES, walkFolder, type Found } from './folder.js';
import { contentOf, sizeOf } from './inventory-examine.js';
import type { ImageWorker, InputImage } from './worker.js';

/** Two panels for each row, and `image_montage` shows up to 24 panels too. */
const MOST_ROWS_SHOWN = 12;
const ROWS_SHOWN = 8;
const MOST_PAIRS = 500;
const MOST_ROWS = 5_000;
/** The worker takes labels of up to this many characters. */
const MOST_LABEL = 300;
/** So many files are asked for their size and time at once. */
const AT_ONCE = 64;

const input = z.strictObject({
  left: path_.optional().describe('Path of the folder whose images stand at the left.'),
  right: path_.optional().describe('Path of the folder whose images stand at the right.'),
  pairs: z
    .array(
      z
        .strictObject({
          left: path_.optional(),
          right: path_.optional(),
          key: z.string().min(1).max(200).optional().describe('The name of the row.'),
        })
        .refine(({ left, right }) => left !== undefined || right !== undefined, {
          error: 'A pair names at least one image.',
        }),
    )
    .min(1)
    .max(MOST_PAIRS)
    .optional()
    .describe(
      'Images that belong together under different names, as paths below the two folders. ' +
        'Without the folders, only these pairs are shown.',
    ),
  pageSize: z
    .int()
    .min(1)
    .max(MOST_ROWS_SHOWN)
    .default(ROWS_SHOWN)
    .describe(
      `Pairs on one page, 1 to ${MOST_ROWS_SHOWN}. Defaults to ${ROWS_SHOWN}. Fewer are larger.`,
    ),
  cursor: z
    .string()
    .regex(/^[1-9][0-9]{0,5}-[1-9][0-9]?-[0-9a-f]{12}$/, 'A cursor comes from an earlier answer.')
    .optional()
    .describe(
      'The mark of a later page, from the answer of the first one. It holds the size of the pages, ' +
        'so `pageSize` has no effect beside it.',
    ),
  checkout: checkoutField,
});

const isBelow = (key: string, root: string) => {
  const way = path.relative(root, key);
  return way !== '' && !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
};

interface Listing {
  rows: Row[];
  /** What the walk passed, for the end of the first answer. */
  notes: string[];
  /** The folders that could not be listed. Then the rows may be incomplete. */
  unread: string[];
}

/** Walks both folders. An outer folder leaves out the other one when that lies below it. */
async function listFolders(
  named: Record<Side, string>,
  pairs: NamedPair[],
  home: Place,
  entries: number,
  signal: AbortSignal,
): Promise<Listing> {
  const roots = { left: resolved(named.left, home), right: resolved(named.right, home) };
  // > A named folder may be a link, so only the real paths tell whether one holds the other.
  const real = await Promise.all([realpath(roots.left), realpath(roots.right)]).then(
    ([left, right]) => ({ left, right }),
    () => roots, // < The walk says what is wrong with a folder.
  );
  if (path.relative(real.left, real.right) === '')
    throw new Refusal('left and right are the same folder. Give two folders.');
  const walk = (side: Side) =>
    walkFolder(roots[side], named[side], {
      ...{ recursive: true, exclude: [], suffixes: [], most: entries, signal },
    });
  const found = { left: await walk('left'), right: await walk('right') };
  const notes: string[] = [];
  const unread: string[] = [];
  const images = (side: Side, other: Side): Picture[] => {
    const { images, links, stopped, unread: closed }: Found = found[side];
    if (stopped)
      throw new Refusal(
        `${named[side]} has more than ${count(entries)} entries. Compare one of its subfolders.`,
      );
    if (links.length > 0) notes.push(`Links in ${named[side]}, not followed: ${listed(links)}.`);
    unread.push(...closed.map(({ shown, code }) => `${named[side]}/${shown} (${code})`));
    if (!isBelow(real[other], real[side])) return images;
    notes.push(`${named[other]} lies in ${named[side]} and is left out there.`);
    return images.filter(({ shown }) => !isBelow(path.join(real[side], shown), real[other]));
  };
  const rows = rowsOfFolders(
    { left: images('left', 'right'), right: images('right', 'left') },
    pairs,
  );
  return { rows, notes, unread };
}

/**
 * A mark of everything that decides the pages: the rows, and the size and times of every file. An
 * image that changed gives another mark, so that no one compares pages of two states.
 * @throws A `Refusal` for a named file that does not exist.
 */
async function markOf(rows: Row[], signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256').update(JSON.stringify(rows));
  const pictures = rows.flatMap(({ left, right }) => [...left, ...right]);
  for (let start = 0; start < pictures.length; start += AT_ONCE) {
    signal.throwIfAborted();
    const facts = await Promise.all(
      pictures.slice(start, start + AT_ONCE).map(({ shown, key }) =>
        stat(key).then(
          // > A copy may keep the time of its content, but not the time of its last change.
          ({ size, mtimeMs, ctimeMs }) => [size, mtimeMs, ctimeMs],
          (error: unknown) => {
            if (codeOf(error) === 'ENOENT') throw new Refusal(`There is no file at ${shown}.`);
            return codeOf(error);
          },
        ),
      ),
    );
    hash.update(JSON.stringify(facts));
  }
  return hash.digest('hex').slice(0, 12);
}

/** The end of a path tells more than its middle, so a label that is too long loses the middle. */
function shortened(label: string): string {
  if (label.length <= MOST_LABEL) return label;
  const half = Math.floor((MOST_LABEL - 3) / 2);
  return `${label.slice(0, half)}...${label.slice(-half)}`;
}

interface Page extends Cells {
  images: InputImage[];
}

/**
 * Reads the images of one page. What cannot be read becomes the text of a placeholder.
 * @param smaller Names the input that asks for a page of so many rows.
 * @throws A `Refusal` when the files of the page are too large together.
 */
async function readPage(
  page: Row[],
  limits: ImageLimits,
  smaller: (rows: number) => string,
): Promise<Page> {
  const images: InputImage[] = [];
  const same: boolean[] = [];
  const cells: Record<Side, Cell>[] = [];
  const sizes = await Promise.all(
    page.map((row) =>
      Promise.all(
        SIDES.map(async (side) => {
          const [only, ...others] = row[side];
          return only && others.length === 0 ? sizeOf(only, limits.file) : undefined;
        }),
      ),
    ),
  );
  let total = 0;
  for (const [index, pair] of sizes.entries()) {
    for (const size of pair) total += typeof size === 'number' ? size : 0;
    if (total > limits.call)
      throw new Refusal(
        `The images of this page have more than ${mebibytes(limits.call)}. ` +
          `Call again with \`${smaller(Math.max(1, index))}\`.`,
      );
  }
  for (const [index, row] of page.entries()) {
    const contents: Buffer[] = [];
    const cellOf = async (side: Side, at: number): Promise<Cell> => {
      const [only, ...others] = row[side];
      if (!only) return { image: 'missing', note: 'missing' };
      if (others.length > 0) {
        const names = row[side].map(({ shown }) => oneLine(shown));
        return { image: `${names.length} files`, note: `unclear, ${names.join(' or ')}` };
      }
      const size = sizes[index]![at]!;
      const content = typeof size === 'number' ? await contentOf({ ...only, size }) : size;
      if (!Buffer.isBuffer(content))
        return {
          image: content.state === 'skipped' ? 'too large' : 'unreadable',
          note: 'problem' in content ? `not shown. ${content.problem}` : 'not shown',
        };
      contents.push(content);
      images.push({ name: only.shown, bytes: content });
      return { image: images.length - 1 };
    };
    cells.push({ left: await cellOf('left', 0), right: await cellOf('right', 1) });
    same.push(contents.length === 2 && contents[0]!.equals(contents[1]!));
  }
  return { cells, images, same };
}

/** The option `limits` is for tests, and so are `entries` and `most`, which shorten them. */
export function createImageCompareSetTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES },
  entries = MOST_ENTRIES,
  most = MOST_ROWS,
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: ImageLimits;
  entries?: number;
  most?: number;
}): Tool {
  return {
    name: 'image_compare_set',
    description:
      'Shows the images of two folders side by side, such as two versions of a set of ' +
      'illustrations, in place of a script that makes contact sheets and a Read of each image. ' +
      'It pairs them by their path below `left` and `right`, then by the path without suffix and ' +
      'case. One call returns one PNG with a page of pairs, left beside right, each under its ' +
      'name, and an empty place where an image is missing, so no pair ever shifts. The text ' +
      'counts the matched images, names those that only one folder has, and lists the pairs of ' +
      'the page with their original sizes. The first answer gives a `cursor` for every further ' +
      'page, and those calls can run at once. Each picture is fitted into its place, never ' +
      'cropped or stretched, and transparent pixels are white. It does not judge or measure: to compare the pixels of one pair use ' +
      '`image_diff`, and to see one pair or a detail larger `image_montage`. `pairs` joins ' +
      'images with different names. Links below the folders are not followed, and no file is ' +
      `changed. Limits: ${MOST_ROWS_SHOWN} pairs per page, ${count(most)} rows, ` +
      `${mebibytes(limits.file)} per file and ${mebibytes(limits.call)} per page. It reads PNG, ` +
      'JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel. Relative paths start in the ' +
      'workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { left, right, pairs = [], cursor, checkout, ...asked } = input.parse(raw);
      if ((left === undefined) !== (right === undefined))
        throw new Refusal('Give both folders, left and right.');
      if (left === undefined && pairs.length === 0)
        throw new Refusal('Give the folders left and right, or pairs of images.');
      const names = left === undefined ? pairs.flatMap((pair) => [pair.left, pair.right]) : [];
      const session = await sessionPlace(workspace, [checkout, left, right, ...names]);
      const home = checkout === undefined ? session : placeOf(checkout, session);

      const { rows, notes, unread }: Listing =
        left !== undefined && right !== undefined
          ? await listFolders({ left, right }, pairs, home, entries, signal)
          : { rows: rowsOfList(pairs, (name) => resolved(name, home)), notes: [], unread: [] };
      const sides = { left: left ?? 'left', right: right ?? 'right' };
      const partial =
        unread.length > 0
          ? [`Partial result, because these folders could not be read: ${listed(unread)}.`]
          : [];
      if (rows.length === 0)
        return [
          ...partial,
          `There are no images in ${sides.left} and ${sides.right}.`,
          ...notes,
        ].join('\n');
      if (rows.length > most)
        throw new Refusal(
          `There are ${count(rows.length)} rows, above the limit of ${count(most)}. ` +
            'Compare two subfolders.',
        );
      const mark = await markOf(rows, signal);
      // > Agents repeat a cursor and forget the page size, and would then skip rows unnoticed.
      const [first, size, seen] = cursor?.split('-') ?? ['1', asked.pageSize, mark];
      const [start, pageSize] = [Number(first) - 1, Number(size)];
      if (seen !== mark || start >= rows.length || pageSize > MOST_ROWS_SHOWN)
        throw new Refusal(
          'The images or the inputs have changed since the answer with this cursor. ' +
            'Call again without `cursor`, and use the new ones.',
        );
      const page = rows.slice(start, start + pageSize);
      const pageMark = await markOf(page, signal);
      // > The labels carry the number of the row, because the text names the same number.
      const labels = page.map(({ label }, index) => `${start + index + 1}. ${label}`);
      let sent: Page | undefined;
      // > The worker takes the options after `read`, which finds out what stands in each cell.
      const options: { rows: object[] } = { rows: [] };
      const { result, images } = await worker.run<CompareResult>(
        'compare',
        options,
        async () => {
          // > A cursor holds its page size, so beside one only another cursor makes the page smaller.
          sent = await readPage(page, limits, (rows) =>
            cursor === undefined ? `pageSize: ${rows}` : `cursor: ${first}-${rows}-${mark}`,
          );
          // > The call may have waited for its turn, and the cursors name the state before that.
          if ((await markOf(page, signal)) !== pageMark)
            throw new Refusal(
              'An image of this page changed before it was read. Call again without `cursor`.',
            );
          options.rows = sent.cells.map((cells, index) => ({
            label: shortened(labels[index]!),
            ...{ left: cells.left.image, right: cells.right.image },
          }));
          return sent.images;
        },
        signal,
      );
      const lines = [...partial];
      if (cursor === undefined) lines.push(overviewOf(rows, sides), ...notes);
      const end = start + page.length;
      lines.push(...pageLines(sent!, result, { labels, sides, start, end, total: rows.length }));
      const ahead: string[] = [];
      for (let next = end; next < rows.length; next += pageSize)
        ahead.push(`${next + 1}-${pageSize}-${mark}`);
      lines.push(aheadOf(ahead, cursor === undefined));
      return new ImageAnswer(lines.join('\n'), [pictureOf(images)]);
    },
  };
}
