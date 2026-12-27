/**
 * The pairing of `image_inventory`: which images and companion files of one folder belong together
 * by their stem, and which do not match up. It reads names, and of a companion also its size.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { oneLine } from './files.js';
import { byName, companionSuffix, type Companion, type Folder, type Named } from './folder.js';

/** How an image stands to one companion suffix. */
export type State = 'ok' | 'missing' | 'shared' | 'case' | 'empty';

/** So many companions are asked for their size at once. */
const AT_ONCE = 64;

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
  return `${names.slice(0, most).map(oneLine).join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`;
}

/** Those of the companions that hold nothing. One that is gone by now is not among them. */
async function emptyOf(companions: Companion[], signal: AbortSignal): Promise<Set<string>> {
  const empty = new Set<string>();
  for (let start = 0; start < companions.length; start += AT_ONCE) {
    signal.throwIfAborted();
    const some = companions.slice(start, start + AT_ONCE);
    const sizes = await Promise.all(
      some.map(({ key }) =>
        stat(key).then(
          ({ size }) => size,
          () => undefined,
        ),
      ),
    );
    for (const [at, size] of sizes.entries()) if (size === 0) empty.add(some[at]!.shown);
  }
  return empty;
}

/** Pairs the images and companions of one folder by their stem, for one suffix. */
function pairFolder(folder: Folder, suffix: string, suffixes: string[]) {
  const images = folder.images.map((file) => ({
    ...file,
    // > A file that `files` names may have no suffix, and then the whole name is its stem.
    stem: file.name.slice(0, file.name.length - path.posix.extname(file.name).length),
    isImage: true,
  }));
  const companions = folder.companions
    .filter(({ name }) => companionSuffix(name, suffixes) === suffix)
    .map((file) => ({ ...file, stem: file.name.slice(0, -suffix.length), isImage: false }));
  const keys = new Map(folder.companions.map((file) => [file.shown, file]));
  const real = (files: Named[]) => files.map(({ shown }) => keys.get(shown)!);
  const pairs: { images: Named[]; companions: Companion[]; state: State }[] = [];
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
        pairs.push({ images: own, companions: real(others), state });
      }
    }
    const own = rest.filter((file) => file.isImage);
    const others = rest.filter((file) => !file.isImage);
    if (own.length > 0 && others.length > 0)
      pairs.push({ images: own, companions: real(others), state: 'case' });
    else if (own.length > 0) pairs.push({ images: own, companions: [], state: 'missing' });
    else pairs.push({ images: [], companions: real(others), state: 'ok' });
  }
  return pairs;
}

/**
 * Pairs every folder for every suffix, and finds the empty companions of images, and the images of
 * one folder that only case tells apart.
 * @param asked The images that the call is about. A finding names at least one of them.
 * @param orphans Whether a companion without an image can be told, which needs a whole folder.
 */
export async function pair(
  folders: Folder[],
  suffixes: string[],
  asked: Set<string>,
  orphans: boolean,
  signal: AbortSignal,
): Promise<Pairs> {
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
    const all = folders.flatMap((folder) => pairFolder(folder, suffix, suffixes));
    const used = all.filter(({ images }) => images.some(({ shown }) => asked.has(shown)));
    const empty = await emptyOf(
      used.flatMap(({ companions }) => companions),
      signal,
    );
    for (const { images, companions, state } of all) {
      if (images.length === 0) {
        if (orphans) alone.push(...shownOf(companions));
        continue;
      }
      const own = shownOf(images).filter((shown) => asked.has(shown));
      if (own.length === 0) continue;
      const isEmpty = state === 'ok' && empty.has(companions[0]!.shown);
      for (const shown of own) {
        const list = states.get(shown) ?? [];
        list[index] = isEmpty ? 'empty' : state;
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
    add(`Empty ${suffix}, 0 bytes`, [...empty]);
  }
  const collisions = folders.flatMap((folder) =>
    [...grouped(folder.images, ({ name }) => name.toLowerCase()).values()]
      .filter((same) => same.length > 1 && same.some(({ shown }) => asked.has(shown)))
      .map((same) => listOf(shownOf(same).sort(byName))),
  );
  add('Image names that differ only in case', collisions);
  return { states, groups };
}
