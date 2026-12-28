/**
 * The `image_locate_crop` tool. It finds the image, and the place in it, that a crop was taken from.
 * The Python worker looks for likely places in each image. Whether one of them is the origin is
 * judged here, because that takes the places in all images.
 */
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { sessionPlace } from '../place/session.js';
import { ImageAnswer, Refusal, type Tool, type ToolImage } from '../tools/tool.js';
import {
  contentAgain,
  hashOf,
  inBatches,
  MOST_IMAGES,
  MOST_TOTAL_BYTES,
  type BatchLimits,
  type Examination,
  type Image,
} from './batches.js';
import {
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
import { MOST_ENTRIES } from './folder.js';
import { listOf } from './inventory-pairs.js';
import {
  answerOf,
  copiesOf,
  improved,
  judge,
  LEAST_SCALE,
  METHOD,
  MOST_ANGLE,
  MOST_SCALE,
  placesOf,
  type Found,
  type Searched,
} from './locate-verdict.js';
import {
  besidesOf,
  checkSelection,
  failuresOf,
  findSelected,
  imagesBeside,
  partialOf,
  selectionFields,
  several,
  titleOf,
} from './selection.js';
import type { ImageWorker, InputImage } from './worker.js';

/** A search takes about half a second for each image, so two workers share the images. */
const AT_ONCE = 2;
/** Each turn of a worker takes at most so many images, so that other calls get their turn between. */
const SLICE = 16;
/** After this time no further batch is taken, and the answer says which images are left. */
const MOST_SECONDS = 240;
/** So often at most, a new best place makes the search for its copies start again. */
const MOST_LOOKS = 3;
/** The picture shows the best place, and with several that fit so many of them. */
const MOST_DRAWN = 3;
/** The picture of a place that hardly resembles the crop would show nothing. */
const LEAST_DRAWN = 0.5;

const SCALES = [0.25, 4] as const;
const ANGLE = 10;

const EQUAL_PIXELS = ', except for exactly the pixels of the crop';

const input = z.strictObject({
  file: path_.describe('Path of the crop, the image whose place is looked for in the others.'),
  ...selectionFields,
  scale: z
    .array(z.number().min(LEAST_SCALE).max(MOST_SCALE))
    .length(2)
    .default([...SCALES])
    .describe(
      'The sizes to try, as `[smallest, largest]` in source pixels per pixel of the crop. ' +
        `Defaults to [${SCALES.join(', ')}], so the crop may have been enlarged or reduced up to ` +
        '4 times. `[1, 1]` looks only for a crop in about its own size.',
    ),
  angle: z
    .number()
    .min(0)
    .max(MOST_ANGLE)
    .default(ANGLE)
    .describe(
      `The largest angle to try in both directions, 0 to 30 degrees. Defaults to ${ANGLE}. A ` +
        'larger one takes longer.',
    ),
  picture: z
    .boolean()
    .default(true)
    .describe(
      'Whether the answer also shows the crop, the found place in the same view and the outline ' +
        'on the whole image. Defaults to true.',
    ),
  checkout: checkoutField,
});

/** What the worker says about the crop, beside the images. */
interface CropFacts extends Partial<InputFacts> {
  size: [width: number, height: number];
  visible: number;
  /** Why no place could be told from another, such as a crop of one color. */
  unusable?: string;
}

/** Shows the crop beside each place, so that the agent need not open the images. */
async function drawn(
  worker: Pick<ImageWorker, 'run'>,
  crop: InputImage,
  places: { image: Searched; placement: number[]; label: string }[],
  signal: AbortSignal,
): Promise<ToolImage> {
  const images = [...new Set(places.map(({ image }) => image))];
  const { images: made } = await worker.run(
    'place',
    {
      places: places.map(({ image, placement, label }) => ({
        ...{ image: images.indexOf(image) + 1, placement, label },
      })),
    },
    async () => [
      crop,
      ...(await Promise.all(
        images.map(async (image) => ({
          name: image.shown,
          bytes: await contentAgain(image, image.result),
        })),
      )),
    ],
    signal,
  );
  return pictureOf(made);
}

/**
 * Searches the images in their order, two slices at a time.
 * @param isDone Whether the answer is known already, so that no further image is needed.
 * @returns One result for each image that was taken, always the first ones without a gap.
 */
async function searched(
  search: (images: Image[], limits: BatchLimits) => Promise<Examination<Searched['found']>[]>,
  images: Image[],
  limits: BatchLimits,
  until: number,
  isDone: () => boolean,
): Promise<Examination<Searched['found']>[]> {
  const slices: Examination<Searched['found']>[][] = [];
  const most = Math.min(images.length, limits.images);
  // > A few images are shared evenly, so that no worker waits for the other one.
  const size = Math.max(1, Math.min(SLICE, Math.ceil(most / AT_ONCE)));
  let next = 0;
  let total = 0;
  let isOver = false;
  const run = async () => {
    while (next < most && !isOver) {
      const start = next;
      if (start > 0 && Date.now() >= until) return;
      next = Math.min(start + size, limits.images);
      const slice = images.slice(start, next);
      try {
        const results = await search(slice, { ...limits, total: limits.total - total });
        slices[start / size] = results;
        total += results.reduce((sum, { bytes = 0 }) => sum + bytes, 0);
        isOver ||= results.length < slice.length || total >= limits.total || isDone();
      } catch (error) {
        // > The other worker finishes its slice and takes no further one.
        isOver = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, run));
  // > A slice that stopped early ends the row, so that the first image left out can be named.
  const end = slices.findIndex((results, at) => results.length < size && at < slices.length - 1);
  return slices.slice(0, end < 0 ? undefined : end + 1).flat();
}

/** The options `limits`, `entries` and `seconds` are for tests, which shorten them. */
export function createImageLocateCropTool({
  worker,
  limits = {
    file: MOST_FILE_BYTES,
    call: MOST_CALL_BYTES,
    images: MOST_IMAGES,
    total: MOST_TOTAL_BYTES,
  },
  entries = MOST_ENTRIES,
  seconds = MOST_SECONDS,
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: BatchLimits;
  entries?: number;
  seconds?: number;
}): Tool {
  return {
    name: 'image_locate_crop',
    description:
      'Finds which image a crop was taken from, and where it lies in it, in a folder or a list of ' +
      'files, in place of a script with template matching. The crop may have been resized, saved ' +
      'again in another format or quality, turned by a few degrees, or have transparent parts. ' +
      'The first line of the answer says whether one place fits, several fit equally well, the ' +
      'crop shows too little to tell, or none fits. Rivals count also within one image. Each ' +
      'place comes with its box in the source, the scale, the angle, the corners and the ' +
      'formula from crop to source pixels, so that `image_crop_set` can cut the region again and ' +
      '`image_composite` can put an edited crop back. A picture shows the crop beside the ' +
      'place and its outline on the whole image; `picture: false` leaves it out. Mirrored crops ' +
      'and ones turned further than `angle` are not found. To find other versions of a whole ' +
      'image use `image_similarity`. Give `file` and either `folder` or 1 to 500 `files`. ' +
      '`exclude` names folders to leave out, `recursive: false` stays in the folder itself, and ' +
      'links below it are not followed. It reads PNG, JPEG, WebP, GIF, BMP and TIFF, and changes ' +
      `no file. Limits: ${mebibytes(limits.file)} per file, and ${count(limits.images)} images, ` +
      `${mebibytes(limits.total)} and ${seconds / 60} minutes per call; a partial result says so ` +
      'in its first line. Relative paths start in the workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      const { file, folder, files, scale, angle, picture, checkout } = request;
      checkSelection(request);
      const [smallest, largest] = scale as [number, number];
      if (smallest > largest) throw new Refusal('Give scale as [smallest, largest].');
      const session = await sessionPlace(workspace, [checkout, file, folder, ...(files ?? [])]);
      const home = checkout === undefined ? session : placeOf(checkout, session);

      const read = await checkImages('image_locate_crop', [file], home, limits, signal);
      const found = await findSelected(request, home, { suffixes: [], most: entries }, signal);
      const title = titleOf(request);
      const images = await imagesBeside(resolved(file, home), found, request);
      const where = oneLine(title ?? 'the list');
      const named = oneLine(file);
      const passed = besidesOf(found, request);
      if (images.length === 0)
        return [
          `${partialOf({ ...found, images }, title, 0)}There is no other image in ${where}.`,
          ...passed,
        ].join('\n');

      let crop: InputImage | undefined;
      let facts: CropFacts | undefined;
      const until = Date.now() + seconds * 1_000;
      const look = (options: object, at: Image[]) =>
        searched(
          (slice, rest) =>
            inBatches<Searched['found']>(
              worker,
              {
                operation: 'locate',
                options,
                before: async () => (crop ??= (await read())[0]!),
                seen: (result) => {
                  facts = (result as { crop: CropFacts }).crop;
                },
                hasAnswered: () => facts !== undefined,
                until,
              },
              slice,
              rest,
              signal,
            ),
          at,
          limits,
          until,
          () => facts?.unusable !== undefined,
        );
      const results = await look({ smallest, largest, angle }, images);
      if (facts?.unusable !== undefined)
        return `${named} cannot be looked for. ${facts.unusable} No image was searched.`;

      const taken = results.map((result, index) => ({ ...images[index]!, result }));
      const failed = taken.flatMap(({ shown, result }) =>
        'problem' in result ? [{ shown, problem: result.problem }] : [],
      );
      const done: Searched[] = taken.flatMap(({ shown, key, result }) =>
        result.entry ? [{ shown, key, result, found: result.entry }] : [],
      );
      // > Later images may have been searched, but a result has no gap at its start.
      if (taken.length === 0)
        throw new Refusal(`The time was over before ${images[0]!.shown} could be searched.`);
      if (done.length === 0)
        throw new Refusal(
          `None of the ${several(failed.length, 'image')} could be searched. ` +
            `${failed[0]!.shown}: ${failed[0]!.problem}`,
        );
      const hash = hashOf(crop!.bytes);
      const same = done.filter(({ result }) => result.sha256 === hash);
      let others = done.filter(({ result }) => result.sha256 !== hash);
      const { size } = facts!;
      let verdict = judge(placesOf(others), size);
      // > Among many similar places, a copy in another image can be missed as long as its size is
      // > not known. Now it is, so the other images are searched once more at exactly that size.
      // > When that finds a better place, its size is the one to look for.
      let missing = 0;
      let lookedFor = '';
      for (let round = 0; verdict.kind === 'unique' && !verdict.isIdentical; round++) {
        const [{ image, match }] = verdict.listed as [(typeof verdict.listed)[0]];
        const winner = image.result.sha256!;
        if (winner === lookedFor) break;
        lookedFor = winner;
        const rest = others.filter(
          ({ result: { sha256 }, found }, at) =>
            sha256 !== winner &&
            !isTooLarge(found) &&
            others.findIndex(({ result }) => result.sha256 === sha256) === at,
        );
        const again =
          round < MOST_LOOKS
            ? await secondLook(() => look(copiesOf(match, size), rest), until, signal)
            : [];
        // > A file that changed since the first search counts as one that was not searched again,
        // > and so does one that is too large for this size, unless the answer says so already.
        missing = rest.filter(({ result, found }, at) => {
          const { entry, sha256 } = again[at] ?? {};
          return !entry || sha256 !== result.sha256 || (isTooLarge(entry) && !found.isCoarse);
        }).length;
        // > Files with the same bytes were searched once, and the result counts for all of them.
        const better = new Map(
          improved(rest, again).map(({ result, found }) => [result.sha256, found]),
        );
        others = others.map((one) => ({
          ...one,
          found: better.get(one.result.sha256) ?? one.found,
        }));
        verdict = judge(placesOf(others), size);
      }
      const partial = partialOf({ ...found, images }, title, results.length);
      const isComplete =
        partial === '' &&
        failed.length === 0 &&
        missing === 0 &&
        !others.some(({ found }) => isTooLarge(found));

      const coarse = others.filter(({ found }) => found.isCoarse && !isTooLarge(found));
      const { head, places } = answerOf(verdict, { size, isComplete, coarse: coarse.length });
      const lines = [
        `${partial}${head}`,
        ...places,
        `Searched ${count(done.length)} of ${several(images.length, 'image')} in ${where} for ` +
          `${named}, ${[
            size.map(count).join(' × '),
            ...(facts!.oriented ? ['turned upright'] : []),
            ...((facts!.frames ?? 1) > 1 ? [`first of ${count(facts!.frames!)} frames`] : []),
            ...(facts!.visible < 1 ? [`${Math.round(facts!.visible * 100)} % visible`] : []),
          ].join(', ')}, at ${smallest} to ${largest} source pixels per crop pixel and up to ` +
          `${angle}° either way (${METHOD}).`,
        ...limitsOf(others, coarse, smallest <= 1 && largest >= 1),
        ...(missing > 0 && verdict.kind === 'unique'
          ? [
              `Not searched once more at exactly the size of place 1: ${several(missing, 'image')}. ` +
                'Among many similar places, a copy there could have been missed.',
            ]
          : []),
        ...(failed.length > 0 ? [`Not searched: ${failuresOf(failed)}`] : []),
        ...(same.length > 0
          ? [`The same bytes as the crop: ${listOf(same.map(({ shown }) => shown))}.`]
          : []),
        ...passed,
      ];
      const shown = verdict.listed
        .filter(({ match }) => match.score >= LEAST_DRAWN)
        .slice(0, verdict.kind === 'ambiguous' ? MOST_DRAWN : 1);
      if (!picture || shown.length === 0) return lines.join('\n');
      try {
        const sheet = await drawn(
          worker,
          crop!,
          shown.map(({ image, match }, index) => ({
            ...{ image, placement: match.placement, label: `${index + 1}` },
          })),
          signal,
        );
        lines.push(
          `The picture shows ${shown.length === 1 ? 'place 1' : `places 1 to ${shown.length}, one in each row`}: the ` +
            'crop, the same part of the source fitted to it, and the outline on the whole source.',
        );
        return new ImageAnswer(lines.join('\n'), [sheet]);
      } catch (error) {
        // > The picture is an extra. Without it, the places are still the answer.
        if (signal.aborted || !(error instanceof Refusal)) throw error;
        return [...lines, `There is no picture: ${error.message}`].join('\n');
      }
    },
  };
}

/** Searches for a copy of the only place. Without it, that place is still the best answer. */
async function secondLook<Result>(
  look: () => Promise<Result[]>,
  until: number,
  signal: AbortSignal,
): Promise<Result[]> {
  if (Date.now() >= until) return [];
  try {
    return await look();
  } catch (error) {
    if (signal.aborted || !(error instanceof Refusal)) throw error;
    return [];
  }
}

/** Whether an image is so large that it was searched for no more than equal pixels. */
const isTooLarge = ({ scales, isCoarse }: Found) => scales === null && isCoarse;

/**
 * What the size of an image kept the search from trying, so that no gap stays unsaid.
 * @param coarse Those of them in which the smallest sizes were left out.
 * @param hasOwnSize Whether the crop's own size is among the wanted ones.
 */
function limitsOf(images: Searched[], coarse: Searched[], hasOwnSize: boolean): string[] {
  const unfit = images.filter(({ found }) => found.scales === null && !found.isCoarse);
  const tooLarge = images.filter(({ found }) => isTooLarge(found));
  // > A place of less than 16 × 16 pixels is never looked for, which the References say.
  const least = Math.max(...coarse.map(({ found }) => found.scales![0]));
  // > Above scale 2, the image is too large to try the crop's own size apart (`_coarse.py`).
  const own = least <= 2 ? ", except in the crop's own size" : EQUAL_PIXELS;
  return [
    ...(tooLarge.length > 0
      ? [
          `Too large to search for so small a place${hasOwnSize ? EQUAL_PIXELS : ''}: ` +
            `${listOf(tooLarge.map(({ shown }) => shown))}.`,
        ]
      : []),
    ...(unfit.length > 0
      ? [
          `The crop does not fit into ${several(unfit.length, 'image')} at these sizes: ` +
            `${listOf(unfit.map(({ shown }) => shown))}.`,
        ]
      : []),
    ...(coarse.length > 0
      ? [
          `Not searched in ${several(coarse.length, 'large image')}: places below ` +
            `${least.toFixed(2)} source pixels per crop pixel${hasOwnSize ? own : ''}.`,
        ]
      : []),
  ];
}
