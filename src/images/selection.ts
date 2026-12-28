/**
 * How the image tools take many images: a folder, with what to leave out of it, or a list of files.
 * It also words what such a call did not look at, so that no partial result reads as a complete one.
 */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import type { Place } from '../place/run.js';
import { Refusal } from '../tools/tool.js';
import type { Image } from './batches.js';
import { count, oneLine, path_, resolved } from './files.js';
import { byName, isSameFile, namedFiles, walkFolder, type Found } from './folder.js';
import { listOf } from './inventory-pairs.js';

const MOST_FILES = 500;
const MOST_EXCLUDED = 50;
const MOST_SUFFIXES = 5;
/** A failed image is named with its reason, and so many of them. */
const MOST_FAILED = 10;

export const selectionFields = {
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
};

/** The images that a call names, as it was parsed. */
export type Selection = z.infer<z.ZodObject<typeof selectionFields>>;

export const several = (value: number, one: string, many = `${one}s`) =>
  `${count(value)} ${value === 1 ? one : many}`;

/** @throws A `Refusal` for fields that do not go together. */
export function checkSelection({ folder, files, recursive, exclude }: Selection): void {
  if ((folder === undefined) === (files === undefined))
    throw new Refusal('Give exactly one of folder and files.');
  if (files && (recursive !== undefined || exclude !== undefined))
    throw new Refusal('Give recursive and exclude only together with folder.');
  const slashed = exclude?.find((name) => /[\\/]/.test(name));
  if (slashed !== undefined)
    throw new Refusal(`exclude takes folder names, such as drafts, and no path: ${slashed}`);
}

/**
 * Finds the images by their names and opens none.
 * @param suffixes The suffixes of the companion files that belong to an image.
 * @param most The walk stops after so many entries.
 */
export async function findSelected(
  { folder, files, recursive, exclude }: Selection,
  home: Place,
  { suffixes, most }: { suffixes: string[]; most: number },
  signal: AbortSignal,
): Promise<Found> {
  if (folder !== undefined)
    return walkFolder(resolved(folder, home), folder, {
      ...{ recursive: recursive ?? true, exclude: exclude ?? [] },
      ...{ suffixes, most, signal },
    });
  const named = files!.map((shown) => ({ shown, key: resolved(shown, home) }));
  return namedFiles(named, suffixes, signal);
}

/** The path of an image as the agent can use it again. Joining would shorten `//server/share`. */
const below = (title: string | undefined, shown: string) =>
  title === undefined || title === '.'
    ? shown
    : `${title}${/[\\/]$/.test(title) ? '' : '/'}${shown}`;

/**
 * The images to search for something in one file, without that file itself.
 * @param own The path of the file on this computer.
 * @returns The images by the whole path, so that it can go into the next call as it stands.
 */
export async function imagesBeside(
  own: string,
  { images }: Found,
  request: Selection,
): Promise<Image[]> {
  // > The file may be a link with another name than its target. Only an image with one of the two
  // > names is looked up on the disk, and each one of a list, which may hold links too.
  const target = await realpath(own).catch(() => own);
  const ownNames = [own, target].map((each) => path.basename(each).toLowerCase());
  const isOwn = await Promise.all(
    images.map(async ({ key }) => {
      const alike =
        request.files !== undefined || ownNames.includes(path.basename(key).toLowerCase());
      return alike && (path.relative(key, own) === '' || (await isSameFile(key, [own])));
    }),
  );
  const title = titleOf(request);
  return images
    .filter((_, index) => !isOwn[index])
    .map(({ shown, key }) => ({ shown: oneLine(below(title, shown)), key }));
}

/** The folder as an answer calls it, or nothing for a list of files. */
export const titleOf = ({ folder }: Selection) => folder?.replace(/(?<=.)[\\/]+$/, '');

/**
 * The start of an answer that did not reach every image, or nothing.
 * @param taken So many of the images were examined, in their order.
 */
export function partialOf(
  { images, unread, stopped }: Found,
  title: string | undefined,
  taken: number,
): string {
  const partial: string[] = [];
  if (stopped)
    partial.push(
      'the walk reached its limit of entries, so folders are missing; give a subfolder as ' +
        '`folder`',
    );
  // > With `files`, only the companions beside an image are unknown then, and no image is missing.
  if (title !== undefined && unread.length > 0)
    partial.push(`${several(unread.length, 'folder')} could not be read`);
  const left = images.length - taken;
  if (left > 0)
    partial.push(
      `${several(left, 'image is', 'images are')} not examined, from ${images[taken]!.shown} on`,
    );
  return partial.length > 0 ? `Partial result: ${partial.join(', and ')}. ` : '';
}

/** What the walk passed and did not look into. */
export const passedOf = ({ leftOut, unopened, links }: Found): string[] => [
  ...(leftOut.length > 0
    ? [`Left out: ${several(leftOut.length, 'folder')} (${listOf(leftOut)}).`]
    : []),
  ...(unopened.length > 0
    ? [`Not searched: ${several(unopened.length, 'subfolder')} (${listOf(unopened)}).`]
    : []),
  ...(links.length > 0
    ? [`Not followed: ${several(links.length, 'link')} (${listOf(links)}).`]
    : []),
];

/** Everything about a selection that a search did not look into, and the files that are no images. */
export const besidesOf = (found: Found, { folder }: Selection): string[] => [
  ...(folder !== undefined && found.unread.length > 0
    ? [
        `Not read: ${several(found.unread.length, 'folder')} ` +
          `(${listOf(found.unread.map(({ shown, code }) => `${shown}: ${code}`))}).`,
      ]
    : []),
  ...passedOf(found),
  ...(found.others.length > 0 ? [`Other files: ${othersOf(found.others)}.`] : []),
];

/** The images that failed, each with its reason. The first ones stand for many. */
export function failuresOf(failed: { shown: string; problem: string }[]): string {
  const reasons = failed.slice(0, MOST_FAILED).map(({ shown, problem }) => `${shown}: ${problem}`);
  return `${count(failed.length)} (${reasons.join(' ')}${failed.length > MOST_FAILED ? ' and more' : ''})`;
}

/** The other files by their most frequent suffixes, so that an unknown kind of image shows. */
export function othersOf(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) {
    const suffix = path.posix.extname(name).toLowerCase() || 'without suffix';
    counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  }
  const ranked = [...counts].sort(([a, m], [b, n]) => n - m || byName(a, b));
  const shown = ranked.slice(0, MOST_SUFFIXES).map(([suffix, n]) => `${count(n)} ${suffix}`);
  const rest = ranked.slice(MOST_SUFFIXES).reduce((sum, [, n]) => sum + n, 0);
  if (rest > 0) shown.push(`${count(rest)} more`);
  return `${count(names.length)}${names.length > 0 ? ` (${shown.join(', ')})` : ''}`;
}
