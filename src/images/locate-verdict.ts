/**
 * Judges the places that the search for a crop found, and words them. A place is the origin of the
 * crop only when it matches well, shows enough to be recognized, and has no rival that matches
 * nearly as well, in any of the images.
 */
import type { Examination, Image } from './batches.js';
import { bounds, count, type InputFacts } from './files.js';
import { byName } from './folder.js';
import { listOf } from './inventory-pairs.js';
import { several } from './selection.js';

/**
 * How the worker searches and measures. A change that moves the numbers gets the next version, so
 * that nobody compares the numbers of two methods.
 */
export const METHOD = 'method 1';

// -- The limits, from random crops of photographs and drawings (docs/Design.md).
/** The least correlation of the colors, and of the fine detail alone, that a find needs. */
export const NEEDED = 0.8;
const NEEDED_DETAIL = 0.6;
/**
 * The colors of a find differ by no more than this on average. A picture that only became brighter
 * or darker may differ more, but then its pattern matches almost completely.
 */
export const MOST_DIFFERENT = 0.04;
const NEEDED_RECOLORED = 0.97;
/** A corner may be uncertain by this share of the side of the place. */
const MOST_SPREAD = 0.05;
/** The least share of the crop that lies inside the image. */
const LEAST_COVERAGE = 0.9;
/** The part that does not match must be so many times larger at the next place. */
const RIVAL_FACTOR = 3;
/** Whole pixel values never agree better than this, so a smaller difference says nothing. */
const ROUNDING = 5e-4;

/**
 * An image shows another version of the crop, and no source, when no edge of it lies further from
 * the place, in pixels of the coarser of the two. An export has rounding errors below this. A
 * border of one pixel is above it, because then somebody cut the crop out of the image.
 */
const MOST_MARGIN = 0.75;
const MOST_LISTED = 5;
/** The worker names so many places of an image at most, so an image may have more of them. */
const MOST_FOUND = 5;
/** An edge that sticks out by less than this is a rounding, and takes no further pixel. */
const EDGE = 0.25;

type Size = [width: number, height: number];

/** A place in an image, with the keys that the worker sends. */
export interface Match {
  /** `[a, b, left, top]`: x = a·u − b·v + left and y = b·u + a·v + top. */
  placement: [a: number, b: number, left: number, top: number];
  /** The correlation of the colors, 1 for the same picture. */
  score: number;
  detail: number;
  /** The mean difference of the colors, from 0 to 1. */
  difference: number;
  coverage: number;
  /** How far a corner could move, in source pixels, before the mismatch doubles. */
  spread: number;
  identical: boolean;
}

/** What the worker's `locate` operation says about one image, with the keys that it sends. */
export interface Found extends InputFacts {
  size: Size;
  /** Distinct places, the best first. */
  matches: Match[];
  /**
   * How many places have exactly the pixels of the crop, and whether there are more. With none and
   * more, too many positions had to be compared, and the image was not searched for equal pixels.
   */
  identical: number;
  moreIdentical: boolean;
  /** The scales that were tried. Null when the crop does not fit, or the image is too large. */
  scales: [smallest: number, largest: number] | null;
  /** Whether the image was too large to try the smallest scales in it. */
  isCoarse: boolean;
}

export interface Searched extends Image {
  result: Examination<Found>;
  found: Found;
  /** Other images with the same bytes. */
  copies?: string[];
}

interface Place {
  image: Searched;
  match: Match;
}

export interface Verdict {
  kind: 'unique' | 'ambiguous' | 'unclear' | 'none';
  /** The places to describe, the best first. */
  listed: Place[];
  /** How many places fit about equally well, or have exactly the pixels of the crop. */
  rivals: number;
  isIdentical: boolean;
  hasMore: boolean;
  /** Images that show nothing but the crop itself, such as another export of it. */
  versions: Place[];
}

/** The scales and angles that the worker can look for. */
export const LEAST_SCALE = 0.05;
export const MOST_SCALE = 20;
export const MOST_ANGLE = 30;

/** An image as a place in itself. */
const WHOLE: Pick<Match, 'placement'> = { placement: [1, 0, 0, 0] };

const cornersOf = (
  { placement: [a, b, left, top] }: Pick<Match, 'placement'>,
  [width, height]: Size,
) =>
  (
    [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ] as const
  ).map(([u, v]) => [a * u - b * v + left, b * u + a * v + top] as const);

/** The smallest box of whole source pixels around a place, cut at the edges of the image. */
export function boxOf(match: Match, size: Size, [width, height]: Size): number[] {
  const corners = cornersOf(match, size);
  const across = corners.map(([x]) => x);
  const down = corners.map(([, y]) => y);
  const within = (value: number, most: number) => Math.min(most, Math.max(0, value));
  return [
    within(Math.floor(Math.min(...across) + EDGE), width),
    within(Math.floor(Math.min(...down) + EDGE), height),
    within(Math.ceil(Math.max(...across) - EDGE), width),
    within(Math.ceil(Math.max(...down) - EDGE), height),
  ];
}

const scaleOf = ({ placement: [a, b] }: Match) => Math.hypot(a, b);
/** An angle that moves no corner by half a pixel is within the error of the measurement. */
const isLevel = ({ placement: [, b] }: Match, size: Size) => Math.abs(b) * Math.max(...size) < 0.5;
const sideOf = (match: Match, [width, height]: Size) => scaleOf(match) * Math.sqrt(width * height);

/**
 * The places of all images, the best first. Images with the same bytes count as one. Equal places
 * stand in the order of their names, so that the order of the candidates changes nothing.
 */
export function placesOf(images: Searched[]): Place[] {
  const byHash = new Map<string, Searched>();
  for (const image of images.toSorted((one, other) => byName(one.shown, other.shown))) {
    const first = byHash.get(image.result.sha256!);
    if (first) first.copies = [...(first.copies ?? []), image.shown];
    else byHash.set(image.result.sha256!, { ...image });
  }
  return [...byHash.values()]
    .flatMap((image) => image.found.matches.map((match) => ({ image, match })))
    .sort(
      (one, other) =>
        Number(other.match.identical) - Number(one.match.identical) ||
        other.match.score - one.match.score,
    );
}

/** The options with which the worker looks only for copies of a place, at its size and angle. */
export function copiesOf(match: Match, size: Size) {
  const [a, b] = match.placement;
  const scale = Math.min(MOST_SCALE, Math.max(LEAST_SCALE, scaleOf(match)));
  const angle = isLevel(match, size) ? 0 : Math.abs((Math.atan2(b, a) * 180) / Math.PI);
  return { smallest: scale, largest: scale, angle: Math.min(MOST_ANGLE, angle), copies: true };
}

/**
 * Takes over what a second look at the images found, where that is better.
 * @param again What the second look says about each image, or nothing where it did not come.
 */
export const improved = (images: Searched[], again: (Examination<Found> | undefined)[]) =>
  images.map((image, at) => {
    const { entry, sha256 } = again[at] ?? {};
    const [first, second] = [image.found, entry].map((found) => found?.matches[0]?.score ?? -1);
    return entry && sha256 === image.result.sha256 && second! > first!
      ? { ...image, found: { ...image.found, matches: entry.matches } }
      : image;
  });

/** Whether a place fills its image, so that the image shows the crop and nothing around it. */
function isVersion({ image, match }: Place, size: Size): boolean {
  const margin = MOST_MARGIN * Math.max(1, scaleOf(match));
  const edges = cornersOf(WHOLE, image.found.size);
  return cornersOf(match, size).every(([x, y], at) => {
    const [across, down] = edges[at]!;
    return Math.abs(x - across) <= margin && Math.abs(y - down) <= margin;
  });
}

const unexplained = ({ match }: Place) => 1 - match.score;

/** Whether the colors of a place differ so much that only its pattern is the same. */
const isRecolored = ({ difference }: Match) => difference > MOST_DIFFERENT;

/** Whether a place shows the same picture, so that the crop may come from it. */
const fits = ({ match }: Place) => match.score >= (isRecolored(match) ? NEEDED_RECOLORED : NEEDED);

/** Whether a place looks the same in an image that was not searched for equal pixels. */
const mayBeIdentical = (place: Place) =>
  !place.match.identical &&
  place.image.found.moreIdentical &&
  place.image.found.identical === 0 &&
  unexplained(place) < RIVAL_FACTOR * ROUNDING;

/** Decides what the places say about the origin of the crop. */
export function judge(places: Place[], size: Size): Verdict {
  const versions = places.filter((place) => fits(place) && isVersion(place, size));
  const parts = places.filter((place) => !versions.includes(place));
  // > An export of the crop is no rival of the sheet that it was cut from. Without such a sheet,
  // > the other version is the best answer.
  const hasPart = parts.some(fits);
  const all = hasPart ? parts : [...versions, ...parts];
  const besides = { versions: hasPart ? versions : [], hasMore: false, isIdentical: false };
  const best = all.find(fits);
  if (!best) return { kind: 'none', listed: all.slice(0, 1), rivals: 0, ...besides };

  const rest = all.filter((place) => place !== best);
  if (best.match.identical && !rest.some(mayBeIdentical)) {
    const found = [...new Set(all.map(({ image }) => image))].map((image) => image.found);
    const rivals = found.reduce((sum, { identical }) => sum + identical, 0);
    const hasMore = found.some(({ identical, moreIdentical }) => identical > 0 && moreIdentical);
    const isOnly = rivals === 1 && !hasMore;
    const alike = [best, ...rest].filter(({ match }) => match.identical);
    return {
      kind: isOnly ? 'unique' : 'ambiguous',
      listed: isOnly ? [best, ...rest.slice(0, 1)] : alike.slice(0, MOST_LISTED),
      ...{ rivals, ...besides, hasMore, isIdentical: true },
    };
  }
  // > A place in other colors that matches even better may be the origin of a brighter crop.
  const alike = rest.filter(
    (place) =>
      (fits(place) || place.match.score > best.match.score) &&
      unexplained(place) < RIVAL_FACTOR * (unexplained(best) + ROUNDING),
  );
  const isClear =
    best.match.detail >= NEEDED_DETAIL &&
    best.match.spread <= MOST_SPREAD * sideOf(best.match, size) &&
    best.match.coverage >= LEAST_COVERAGE;
  const similar = [best, ...alike];
  const hasMore = similar.some(
    ({ image }) => similar.filter((place) => place.image === image).length >= MOST_FOUND,
  );
  const kind = !isClear ? 'unclear' : alike.length > 0 ? 'ambiguous' : 'unique';
  return {
    kind,
    listed: alike.length > 0 ? similar.slice(0, MOST_LISTED) : [best, ...rest.slice(0, 1)],
    ...{ rivals: 1 + alike.length, ...besides, hasMore },
  };
}

const percent = (share: number, digits = 1) => `${(share * 100).toFixed(digits)} %`;
/** A share below 100 % never reads as 100 %, which only identical pixels are. */
const matchOf = ({ score }: Match) =>
  score > 0.9994 ? 'above 99.9 %' : percent(Math.max(0, score));

/** Why a place that looks alike is no proof. */
function doubtsOf(match: Match, size: Size): string {
  const doubts = [
    ...(match.detail < NEEDED_DETAIL
      ? [
          `its fine detail matches only ${percent(Math.max(0, match.detail), 0)}, and ` +
            `${percent(NEEDED_DETAIL, 0)} are needed`,
        ]
      : []),
    ...(match.spread > MOST_SPREAD * sideOf(match, size)
      ? [
          `its corners could lie up to ${count(Math.ceil(match.spread))} source pixels away, as ` +
            'with a crop of one straight edge',
        ]
      : []),
    ...(match.coverage < LEAST_COVERAGE
      ? [`only ${percent(match.coverage, 0)} of it lies inside the image`]
      : []),
  ];
  return doubts.join(', and ');
}

/** What a search covered. */
interface Reach {
  size: Size;
  /** Whether every image was searched. */
  isComplete: boolean;
  /** How many images were too large to try the smallest sizes in them. */
  coarse: number;
}

function headOf(
  { kind, listed: [best], rivals, hasMore, isIdentical }: Verdict,
  { size, isComplete, coarse }: Reach,
): string {
  const among = isComplete ? '' : ' among the images searched';
  // > Whoever reads only the first line must not take the search for more than it was.
  const gap =
    coarse > 0 ? ` The smallest sizes were not searched in ${several(coarse, 'large image')}.` : '';
  if (!best) return `No place fits${among}.${gap}`;
  const { image, match } = best;
  const place = `${image.shown}, box ${bounds(boxOf(match, size, image.found.size))}`;
  switch (kind) {
    case 'none':
      return (
        `No place fits${among}. The closest one, ${place}, matches ${matchOf(match)}` +
        (match.score < NEEDED
          ? `, and a find needs ${percent(NEEDED, 0)}.`
          : `, but its colors differ by ${percent(match.difference)} on average, and a find ` +
            `allows ${percent(MOST_DIFFERENT, 0)}.`) +
        gap
      );
    case 'unclear':
      return (
        `The crop shows too little to say where it comes from. The closest place, ${place}, ` +
        `matches ${matchOf(match)}, but ${doubtsOf(match, size)}.${gap}`
      );
    case 'ambiguous': {
      const least = !hasMore ? '' : isIdentical ? 'more than ' : 'at least ';
      return (
        `Ambiguous: ${least}${several(rivals, 'place')} ` +
        `${isIdentical ? 'have exactly the pixels of the crop' : 'fit about equally well'}, so ` +
        `the crop alone does not show which one it comes from.${gap}`
      );
    }
    case 'unique':
      return (
        `One place fits${among}${isRecolored(match) ? ', in other colors or brightness' : ''}: ${place}, ` +
        `${match.identical ? 'with exactly the pixels of the crop' : `match ${matchOf(match)}`}.` +
        (isComplete
          ? ''
          : ' The search is not complete, so this does not show that it is the only one.') +
        gap
      );
  }
}

const signed = (value: number) => `${value < 0 ? '−' : '+'} ${Math.abs(value)}`;
/** The first number of a formula, with the same minus sign as the others. */
const leading = (value: number) => `${value < 0 ? '−' : ''}${Math.abs(value)}`;
/** Rounded for reading: the error over the largest crop stays far below a pixel. */
const rounded = (value: number, digits: number) => Number(value.toFixed(digits)) + 0;

/** One place with all that is needed to use it. */
function describe({ image, match }: Place, index: number, size: Size): string {
  const { found, shown, copies = [] } = image;
  const [a, b, left, top] = match.placement;
  const [cosine, sine] = [rounded(a, 6), rounded(b, 6)];
  const degrees = rounded((Math.atan2(b, a) * 180) / Math.PI, 2);
  const turned = isLevel(match, size)
    ? 'not turned'
    : `turned ${Math.abs(degrees)}° ${degrees > 0 ? 'clockwise' : 'counterclockwise'}`;
  const corners = cornersOf(match, size).map(
    ([x, y]) => `(${rounded(x, 1).toFixed(1)}, ${rounded(y, 1).toFixed(1)})`,
  );
  return [
    `${index + 1}. ${[
      shown,
      found.size.map(count).join(' × '),
      ...(found.oriented ? ['turned upright'] : []),
      ...(found.frames > 1 ? [`first of ${count(found.frames)} frames`] : []),
    ].join(', ')}: box ${bounds(boxOf(match, size, found.size))}, ` +
      (match.identical
        ? 'identical pixels'
        : `match ${matchOf(match)}, fine detail ${percent(Math.max(0, match.detail), 0)}, ` +
          `mean color difference ${percent(match.difference)}, corners within ` +
          `${Math.max(0.1, match.spread).toFixed(1)} px`) +
      (match.coverage < 0.995 ? `, ${percent(match.coverage, 0)} of the crop inside` : ''),
    `   scale ${rounded(scaleOf(match), 4)}, ${turned}, corners ${corners.join(' ')}`,
    `   x = ${cosine}·u ${signed(rounded(-b, 6))}·v ${signed(rounded(left, 3))}, ` +
      `y = ${leading(sine)}·u ${signed(rounded(a, 6))}·v ${signed(rounded(top, 3))}`,
    ...(copies.length > 0 ? [`   The same bytes: ${listOf(copies)}`] : []),
  ].join('\n');
}

/** The verdict in one sentence, then the places with their geometry. */
export function answerOf(verdict: Verdict, reach: Reach): { head: string; places: string[] } {
  const { size } = reach;
  const { kind, listed, versions, rivals, hasMore } = verdict;
  const [best] = listed;
  const isPlaced = best !== undefined && kind !== 'none';
  const main = kind === 'none' ? [] : kind === 'ambiguous' ? listed : listed.slice(0, 1);
  const next = listed[main.length];
  return {
    head: headOf(verdict, reach),
    places: [
      ...(isPlaced
        ? [
            'Boxes are [left, top, right, bottom] in pixels of the upright image, right and ' +
              'bottom excluded. scale is source pixels per crop pixel, the angle is how the crop ' +
              'has to be turned to fit, and the formula leads from a point (u, v) of the crop to ' +
              '(x, y) in the image, with the center of the first pixel at 0.5.',
          ]
        : []),
      ...main.map((place, index) => describe(place, index, size)),
      ...(kind === 'ambiguous' && (hasMore || rivals > listed.length)
        ? [`These are the first ${listed.length}.`]
        : []),
      ...(next && kind !== 'none'
        ? [
            `The next distinct place, in ${next.image.shown} at ` +
              `${bounds(boxOf(next.match, size, next.image.found.size))}, matches ` +
              `${matchOf(next.match)}.`,
          ]
        : []),
      ...(isPlaced && isRecolored(best.match)
        ? [
            `The colors of place 1 differ by ${percent(best.match.difference)} on average, so it ` +
              'may be a version in other colors or brightness.',
          ]
        : []),
      ...(versions.length > 0
        ? [
            'Other versions of the crop itself, which fill their whole image and count as no ' +
              `source: ${listOf([...new Set(versions.map(({ image }) => image.shown))])}.`,
          ]
        : []),
    ],
  };
}
