/**
 * What the readable images of `image_inventory` have in common: how many lie in each folder, and
 * their formats, sizes and modes, with the names of the few that differ from the rest.
 */
import { count } from './files.js';
import { byName } from './folder.js';
import type { Examined } from './inventory-examine.js';

/** An image by the name that the answer gives it, and what became of it. */
export interface Named {
  shown: string;
  result: Examined;
}

export type Readable = { shown: string; result: Extract<Examined, { state: 'readable' }> };

/** Above these numbers a list would tell less than it costs. */
const MOST_FOLDERS = 30;
const MOST_VALUES = 6;
/** A value that so few images have is an exception, and its images are named. */
const FEW = 3;

const folderOf = (shown: string) => shown.slice(0, Math.max(shown.lastIndexOf('/'), 0)) || '.';

/**
 * The images of each folder, so that nobody has to count again without one of them.
 * @param partial Whether the call did not reach every image, so that the counts are too low.
 */
export function foldersOf(images: Named[], partial: boolean): string {
  const folders = new Map<string, { all: number; readable: number }>();
  for (const { shown, result } of images) {
    const folder = folders.get(folderOf(shown)) ?? { all: 0, readable: 0 };
    folder.all++;
    if (result.state === 'readable') folder.readable++;
    folders.set(folderOf(shown), folder);
  }
  if (folders.size < 2 || folders.size > MOST_FOLDERS) return '';
  const each = [...folders]
    .sort(([a], [b]) => byName(a, b))
    .map(([name, { all, readable }]) => {
      const some = readable === all ? '' : ` (${count(readable)} readable)`;
      return `${name} ${count(all)}${some}`;
    });
  return `By folder${partial ? ', only as far as examined' : ''}: ${each.join(', ')}.`;
}

/** The values of one property by their frequency, and the names behind a rare one. */
function spread(title: string, images: Readable[], valueOf: (image: Readable) => string): string {
  const values = new Map<string, string[]>();
  for (const image of images) {
    const value = valueOf(image);
    const same = values.get(value);
    if (same) same.push(image.shown);
    else values.set(value, [image.shown]);
  }
  const ranked = [...values].sort(([a, m], [b, n]) => n.length - m.length || byName(a, b));
  const [[most, holders]] = ranked as [[string, string[]]];
  if (ranked.length === 1) return `${title}: all ${most}.`;
  if (ranked.length > MOST_VALUES)
    return `${title}: ${count(ranked.length)} different, most often ${most} (${count(holders.length)}).`;
  const shown = ranked.map(([value, names], index) => {
    const few = index > 0 && names.length <= FEW ? `: ${names.join(', ')}` : '';
    return `${value} (${count(names.length)}${few})`;
  });
  return `${title}: ${shown.join(', ')}.`;
}

/** The formats, sizes and modes of the readable images. */
export function kindsOf(images: Readable[]): string {
  if (images.length === 0) return '';
  const turned = images.filter(({ result }) => result.turned).map(({ shown }) => shown);
  const which = turned.length <= FEW ? ` (${turned.join(', ')})` : '';
  return [
    spread('Formats', images, ({ result }) => result.format),
    spread('Sizes as a viewer shows them', images, ({ result }) => result.size.join(' × ')),
    ...(turned.length > 0 ? [`Stored turned: ${count(turned.length)}${which}.`] : []),
    spread('Modes', images, ({ result }) => result.mode),
  ].join(' ');
}
