/**
 * The `image_similarity` tool. It ranks the images of a folder by how much they look like one
 * reference image. The Python worker measures the distance of each one, and the ranking, the copies
 * and the text are made here.
 */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { ImageAnswer, Refusal, type Tool, type ToolImage } from '../tools/tool.js';
import {
  contentOf,
  hashOf,
  inBatches,
  MOST_IMAGES,
  MOST_TOTAL_BYTES,
  type BatchLimits,
  type Examination,
  type Image,
} from './batches.js';
import {
  bounds,
  checkImages,
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  oneLine,
  path_,
  pictureOf,
  resolved,
  type InputFacts,
} from './files.js';
import { byName, isSameFile, MOST_ENTRIES } from './folder.js';
import { listOf } from './inventory-pairs.js';
import {
  checkSelection,
  findSelected,
  othersOf,
  partialOf,
  passedOf,
  selectionFields,
  several,
  titleOf,
} from './selection.js';
import type { ImageWorker, InputImage } from './worker.js';

const MOST_SHOWN = 50;
const SHOWN = 10;
/** The picture shows the reference and at most so many images, which stay large enough to read. */
const MOST_DRAWN = 11;
/** A failed image is named with its reason, and so many of them. */
const MOST_FAILED = 10;
/**
 * How the worker measures a distance. A change that moves the numbers gets the next version, so that
 * nobody compares the numbers of two methods.
 */
const METHOD = 'method 1, shapes at 32 × 32 and colors at 8 × 8';
/** Two sizes whose sides differ in proportion by more than this are not the same shape. */
const ASPECT = 0.02;

const input = z.strictObject({
  file: path_.describe('Path of the reference, the image whose other versions are looked for.'),
  ...selectionFields,
  mirror: z
    .boolean()
    .default(false)
    .describe(
      'Whether each image is also compared as its mirror image. Defaults to false. The answer ' +
        'names the images that were closer that way.',
    ),
  top: z
    .int()
    .min(1)
    .max(MOST_SHOWN)
    .default(SHOWN)
    .describe(`How many of the closest images to list, 1 to ${MOST_SHOWN}. Defaults to ${SHOWN}.`),
  picture: z
    .boolean()
    .default(true)
    .describe(
      'Whether the answer also shows the reference and the closest images in one picture. ' +
        'Defaults to true.',
    ),
  checkout: checkoutField,
});

/** What the worker's `similarity` operation says about one image, with the keys that it sends. */
export interface Likeness extends InputFacts {
  /** The upright size. */
  size: [width: number, height: number];
  /** 0 for the same picture. It adds the difference of the shapes and the one of the colors. */
  distance: number;
  /** The largest difference within one small field, from 0 to 1. */
  local: number;
  /** That field, in pixels of the reference. */
  place: [left: number, top: number, right: number, bottom: number];
  mirrored: boolean;
}

interface Compared extends Image {
  result: Examination<Likeness> & { entry: Likeness };
}

/** The path of an image as the agent can use it again. Joining would shorten `//server/share`. */
const below = (title: string | undefined, shown: string) =>
  title === undefined || title === '.'
    ? shown
    : `${title}${/[\\/]$/.test(title) ? '' : '/'}${shown}`;

/** The closest first. Equal ones stand in the order of their names, so that each call agrees. */
const closest = (a: Compared, b: Compared) =>
  a.result.entry.distance - b.result.entry.distance ||
  a.result.entry.local - b.result.entry.local ||
  byName(a.shown, b.shown);

/** What the numbers do not show about an image, of which one frame was compared, upright. */
const remarksOf = ({ oriented, frames = 1 }: Partial<InputFacts>) => [
  ...(oriented ? ['turned upright'] : []),
  ...(frames > 1 ? [`first of ${count(frames)} frames`] : []),
];

function lineOf(
  { shown, result }: Compared,
  index: number,
  [wide, high]: [width: number, height: number],
): string {
  const { distance, local, place, size, mirrored } = result.entry;
  const [width, height] = size;
  const isOther = Math.abs(Math.log((width * high) / (height * wide))) > ASPECT;
  return [
    `${index + 1}. ${shown}: distance ${distance.toFixed(4)}`,
    `local ${(local * 100).toFixed(1)} %${local > 0 ? ` at ${bounds(place)}` : ''}`,
    `${count(width)} × ${count(height)}`,
    ...(mirrored ? ['mirrored'] : []),
    ...(isOther ? ['other proportions'] : []),
    ...remarksOf(result.entry),
  ].join(', ');
}

/**
 * Draws the reference and the closest images in places of one size, so that the agent need not open
 * them one by one. Two stand side by side in each row, because the worker draws pairs.
 * @throws A `Refusal` when an image changed or cannot be drawn, so that no place stays empty unsaid.
 */
async function drawn(
  worker: Pick<ImageWorker, 'run'>,
  reference: InputImage,
  closest: Compared[],
  most: number,
  signal: AbortSignal,
): Promise<{ picture: ToolImage; count: number }> {
  const images = [reference];
  let bytes = reference.bytes.length;
  const options: { rows: object[] } = { rows: [] };
  const { result, images: made } = await worker.run<{
    problems?: { image: number; problem: string }[];
  }>(
    'compare',
    options,
    async () => {
      for (const { shown, key, result } of closest) {
        bytes += result.bytes!;
        if (bytes > most) break;
        const content = await contentOf({ key, size: result.bytes! });
        if (!Buffer.isBuffer(content) || hashOf(content) !== result.sha256)
          throw new Refusal(`${shown} has changed since it was compared.`);
        images.push({ name: shown, bytes: content });
      }
      const nameOf = (index: number) => {
        if (index === 0) return 'reference';
        return `${index}${closest[index - 1]!.result.entry.mirrored ? ' (mirrored)' : ''}`;
      };
      for (let left = 0; left < images.length; left += 2) {
        const right = left + 1 < images.length ? left + 1 : undefined;
        options.rows.push({
          label: right === undefined ? nameOf(left) : `${nameOf(left)} | ${nameOf(right)}`,
          ...{ left, right: right ?? 'no image' },
        });
      }
      return images;
    },
    signal,
  );
  const [missing] = result.problems ?? [];
  if (missing) throw new Refusal(`${images[missing.image]!.name}: ${missing.problem}`);
  return { picture: pictureOf(made), count: images.length - 1 };
}

/** The options `limits` and `entries` are for tests, which shorten them. */
export function createImageSimilarityTool({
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
  limits?: BatchLimits;
  entries?: number;
}): Tool {
  return {
    name: 'image_similarity',
    description:
      'Finds the images that look most like one reference image, in a folder or a list of files, ' +
      'in place of a script that computes hashes or thumbnails. It finds versions that were ' +
      'resized, saved again in another format or quality, or stored turned, and with ' +
      '`mirror: true` also mirrored ones. Files with the same bytes are named apart. The others ' +
      'are ranked: `distance` grows from 0 as shapes and colors differ, ' +
      'and `local` is the largest difference within one small field, with its place, so that a ' +
      'changed word or corner shows although the rest is the same. Every image is compared as a ' +
      'whole, so a crop, a turned copy or one in another frame ranks low. The numbers suggest ' +
      'candidates and prove nothing, so the answer also has one picture with the reference and up ' +
      `to ${MOST_DRAWN} of the closest images. Judge by it, and you need not open the files one by one; ` +
      '`picture: false` leaves it out. To see a detail larger use `image_montage`. To ' +
      'compare two images of one size pixel for pixel use `image_diff`, and to find copies ' +
      'within a folder `image_inventory`. Give `file` and either `folder` or 1 to 500 `files`. ' +
      '`exclude` names folders to leave out, `recursive: false` stays in the folder itself, and ' +
      'links below it are not followed. It reads PNG, JPEG, WebP, GIF, BMP and TIFF, and changes ' +
      `no file. Limits: ${mebibytes(limits.file)} per file, and ${count(limits.images)} images ` +
      `and ${mebibytes(limits.total)} per call; a partial result says so in its first line. ` +
      'Relative paths start in the workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      const { file, folder, files, mirror, top, picture, checkout } = request;
      checkSelection(request);
      const session = await sessionPlace(workspace, [checkout, file, folder, ...(files ?? [])]);
      const home = checkout === undefined ? session : placeOf(checkout, session);

      const read = await checkImages('image_similarity', [file], home, limits, signal);
      const options = { suffixes: [], most: entries };
      const found = await findSelected(request, home, options, signal);
      const own = resolved(file, home);
      // > The reference may be a link with another name than its file. Only an image with one of the
      // > two names is looked up on the disk, and each one of a list, which may hold links too.
      const target = await realpath(own).catch(() => own);
      const ownNames = [own, target].map((each) => path.basename(each).toLowerCase());
      const isOwn = await Promise.all(
        found.images.map(async ({ key }) => {
          const alike = files !== undefined || ownNames.includes(path.basename(key).toLowerCase());
          return alike && (path.relative(key, own) === '' || (await isSameFile(key, [own])));
        }),
      );
      const title = titleOf(request);
      const images: Image[] = found.images
        .filter((_, index) => !isOwn[index])
        .map(({ shown, key }) => ({
          // > The whole path, so that it can go into the next call as it stands.
          shown: oneLine(below(title, shown)),
          key,
        }));
      const where = oneLine(title ?? 'the list');
      const named = oneLine(file);
      const passed = [
        ...(folder !== undefined && found.unread.length > 0
          ? [
              `Not read: ${several(found.unread.length, 'folder')} ` +
                `(${listOf(found.unread.map(({ shown, code }) => `${shown}: ${code}`))}).`,
            ]
          : []),
        ...passedOf(found),
        ...(found.others.length > 0 ? [`Other files: ${othersOf(found.others)}.`] : []),
      ];
      if (images.length === 0)
        return [
          `${partialOf({ ...found, images }, title, 0)}There is no other image in ${where}.`,
          ...passed,
        ].join('\n');

      let reference: InputImage | undefined;
      let facts: Partial<InputFacts> & Pick<Likeness, 'size'> = { size: [1, 1] };
      const results = await inBatches<Likeness>(
        worker,
        {
          operation: 'similarity',
          options: { mirror },
          before: async () => {
            [reference] = await read();
            return reference!;
          },
          seen: (result) => {
            facts = (result as { reference: typeof facts }).reference;
          },
        },
        images,
        limits,
        signal,
      );

      const taken = results.map((result, index) => ({ ...images[index]!, result }));
      const compared = taken.filter((image): image is Compared => image.result.entry !== undefined);
      const failed = taken.filter(({ result }) => result.entry === undefined);
      if (compared.length === 0 && failed.length > 0) {
        const [{ shown, result }] = failed as [(typeof failed)[0]];
        throw new Refusal(
          `None of the ${several(failed.length, 'image')} could be compared. ` +
            `${shown}: ${'problem' in result ? result.problem : ''}`,
        );
      }
      const hash = hashOf(reference!.bytes);
      const copies = compared.filter(({ result }) => result.sha256 === hash);
      const others = compared.filter(({ result }) => result.sha256 !== hash).sort(closest);
      const shown = others.slice(0, top);
      const reasons = failed
        .slice(0, MOST_FAILED)
        .map((image) => `${image.shown}: ${'problem' in image.result ? image.result.problem : ''}`);

      const lines = [
        `${partialOf({ ...found, images }, title, results.length)}Compared ${named}, ` +
          `${[facts.size.map(count).join(' × '), ...remarksOf(facts)].join(', ')}, with ${count(compared.length)} of ` +
          `${several(images.length, 'image')} in ${where}${mirror ? ', each also mirrored' : ''}.`,
        ...(failed.length > 0
          ? [
              `Not compared: ${count(failed.length)} (${reasons.join(' ')}` +
                `${failed.length > MOST_FAILED ? ' and more' : ''})`,
            ]
          : []),
        ...passed,
        `The same bytes, by SHA-256: ${count(copies.length)}` +
          `${copies.length > 0 ? ` (${listOf(copies.map((copy) => copy.shown))})` : ''}.`,
        ...(shown.length > 0
          ? [
              `The closest ${count(shown.length)} of the other ${count(others.length)}. distance ` +
                `(${METHOD}) grows from 0 as shapes and colors differ, and a small one proves nothing. ` +
                'local is the largest difference within one small ' +
                `field, with that field in pixels of ${named}:`,
              ...shown.map((image, index) => lineOf(image, index, facts.size)),
            ]
          : []),
        ...(mirror ? [] : ['Mirrored versions were not looked for. `mirror: true` finds them.']),
      ];
      if (!picture || shown.length === 0) return lines.join('\n');
      try {
        const sheet = await drawn(
          worker,
          reference!,
          shown.slice(0, MOST_DRAWN),
          limits.call,
          signal,
        );
        lines.push(
          `The picture shows ${named} first and then ${sheet.count === 1 ? 'number 1' : `1 to ${sheet.count}`}, ` +
            'each fitted into a place of the same size' +
            `${shown.slice(0, sheet.count).some(({ result }) => result.entry.mirrored) ? '. The mirrored ones are shown as they are stored' : ''}.`,
        );
        return new ImageAnswer(lines.join('\n'), [sheet.picture]);
      } catch (error) {
        // > The picture is an extra. Without it, the ranking is still the answer.
        if (signal.aborted || !(error instanceof Refusal)) throw error;
        return [...lines, `There is no picture: ${error.message}`].join('\n');
      }
    },
  };
}
