/**
 * The pairing of `image_inventory`: which images and companion files of one folder belong together
 * by their stem, and which do not match up. It reads names only.
 */
import path from 'node:path';
import { byName, companionSuffix, type Folder, type Named } from './folder.js';

/** How an image stands to one companion suffix. */
export type State = 'ok' | 'missing' | 'shared' | 'case';

/** One kind of mismatch. `inRows` says whether the rows of images show it too. */
export interface Group {
  title: string;
  lines: string[];
  inRows: boolean;
}

export interface Pairs {
  /** For each image that was paired, its state for each suffix, in their order. */
  states: Map<string, State[]>;
  groups: Group[];
}

function grouped<Item>(items: Item[], key: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const shownOf = (files: Named[]) => files.map(({ shown }) => shown);

/** The names of a line. A very long one is cut, as a list of lines is. */
export function listOf(names: string[], most = 50): string {
  const rest = names.length - most;
  return `${names.slice(0, most).join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`;
}

/** Pairs the images and companions of one folder by their stem, for one suffix. */
function pairFolder(folder: Folder, suffix: string, suffixes: string[]) {
  const images = folder.images.map((file) => ({
    ...file,
    stem: file.name.slice(0, -path.posix.extname(file.name).length),
    isImage: true,
  }));
  const companions = folder.companions
    .filter(({ name }) => companionSuffix(name, suffixes) === suffix)
    .map((file) => ({ ...file, stem: file.name.slice(0, -suffix.length), isImage: false }));
  const pairs: { images: Named[]; companions: Named[]; state: State }[] = [];
  // > Equal stems pair first. What is left and differs only in case is a pair of its own kind.
  for (const alike of grouped([...images, ...companions], ({ stem }) =>
    stem.toLowerCase(),
  ).values()) {
    const rest: typeof alike = [];
    for (const same of grouped(alike, ({ stem }) => stem).values()) {
      const own = same.filter((file) => file.isImage);
      const others = same.filter((file) => !file.isImage);
      if (own.length === 0 || others.length === 0) rest.push(...same);
      else {
        const state = own.length > 1 || others.length > 1 ? 'shared' : 'ok';
        pairs.push({ images: own, companions: others, state });
      }
    }
    const own = rest.filter((file) => file.isImage);
    const others = rest.filter((file) => !file.isImage);
    if (own.length > 0 && others.length > 0)
      pairs.push({ images: own, companions: others, state: 'case' });
    else if (own.length > 0) pairs.push({ images: own, companions: [], state: 'missing' });
    else pairs.push({ images: [], companions: others, state: 'ok' });
  }
  return pairs;
}

/**
 * Pairs every folder for every suffix, and finds the images of one folder that only case tells
 * apart.
 * @param asked The images that the call is about. A finding names at least one of them.
 * @param orphans Whether a companion without an image can be told, which needs a whole folder.
 */
export function pair(
  folders: Folder[],
  suffixes: string[],
  asked: Set<string>,
  orphans: boolean,
): Pairs {
  const states = new Map<string, State[]>();
  const groups: Group[] = [];
  const add = (title: string, lines: string[], inRows = true) => {
    if (lines.length > 0) groups.push({ title, lines: lines.sort(byName), inRows });
  };
  for (const [index, suffix] of suffixes.entries()) {
    const missing: string[] = [];
    const alone: string[] = [];
    const shared: string[] = [];
    const doubled: string[] = [];
    const cased: string[] = [];
    for (const pairs of folders.map((folder) => pairFolder(folder, suffix, suffixes)))
      for (const { images, companions, state } of pairs) {
        if (images.length === 0) {
          if (orphans) alone.push(...shownOf(companions));
          continue;
        }
        const own = shownOf(images).filter((shown) => asked.has(shown));
        if (own.length === 0) continue;
        for (const shown of own) {
          const list = states.get(shown) ?? [];
          list[index] = state;
          states.set(shown, list);
        }
        const names = listOf(shownOf(images));
        const others = listOf(shownOf(companions));
        if (state === 'missing') missing.push(...own);
        else if (state === 'case') cased.push(listOf(shownOf([...images, ...companions])));
        else if (state === 'shared' && images.length > 1) shared.push(`${others}: ${names}`);
        else if (state === 'shared') doubled.push(`${names}: ${others}`);
      }
    add(`Without ${suffix}`, missing);
    add(`${suffix} without an image`, alone, false);
    add(`Several images for one ${suffix}`, shared);
    add(`Several ${suffix} for one image`, doubled);
    add(`Only the case differs between image and ${suffix}`, cased);
  }
  const collisions = folders.flatMap((folder) =>
    [...grouped(folder.images, ({ name }) => name.toLowerCase()).values()]
      .filter((same) => same.length > 1 && same.some(({ shown }) => asked.has(shown)))
      .map((same) => listOf(shownOf(same).sort(byName))),
  );
  add('Image names that differ only in case', collisions);
  return { states, groups };
}
