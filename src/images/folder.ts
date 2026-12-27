/**
 * The files behind `image_inventory`: it walks a folder without following a link, or looks beside
 * the named files. It knows images and companion files only by their suffixes, and opens none.
 */
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { Refusal } from '../tools/tool.js';

const IMAGE_SUFFIXES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']);

/** The walk opens no further folder once it has seen this many entries. */
export const MOST_ENTRIES = 50_000;

/** The order of every list: by code units and not by locale, so that each computer gives one. */
export const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A file by its name in its folder, and by what the answer calls it. */
export interface Named {
  name: string;
  shown: string;
}

/** A companion file, with the path under which this process asks for its size. */
export interface Companion extends Named {
  key: string;
}

/** The images and companions of one folder. A pair never spans two folders. */
export interface Folder {
  images: Named[];
  companions: Companion[];
}

/** What the names told, before any image is read. */
export interface Found {
  /** Every image to examine, in order, with the path under which this process reads it. */
  images: { shown: string; key: string }[];
  folders: Folder[];
  /** The names of the files that are neither an image nor a companion. */
  others: string[];
  /** The links that were passed and not followed. */
  links: string[];
  /** The folders that `exclude` named. */
  leftOut: string[];
  /** The subfolders that a call without `recursive` did not open. */
  unopened: string[];
  /** The folders that could not be listed. */
  unread: { shown: string; code: string }[];
  /** The walk reached the limit of entries, so folders are missing from it. */
  stopped: boolean;
}

export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error';

const isImage = (name: string) => IMAGE_SUFFIXES.has(path.posix.extname(name).toLowerCase());

/** The longest of the suffixes that ends the name behind at least one character. */
export function companionSuffix(name: string, suffixes: string[]): string | undefined {
  const lower = name.toLowerCase();
  return suffixes
    .filter((suffix) => lower.length > suffix.length && lower.endsWith(suffix.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
}

const listed = async (directory: string): Promise<Dirent[]> =>
  (await readdir(directory, { withFileTypes: true })).sort((a, b) => byName(a.name, b.name));

const nothing = (): Found => ({
  ...{ images: [], folders: [], others: [], links: [], leftOut: [], unopened: [], unread: [] },
  stopped: false,
});

const sorted = (found: Found): Found => {
  found.images.sort((a, b) => byName(a.shown, b.shown));
  found.links.sort(byName);
  found.leftOut.sort(byName);
  found.unread.sort((a, b) => byName(a.shown, b.shown));
  return found;
};

/**
 * Walks a folder. The named folder may be a link. Below it no link is followed, so that no cycle
 * can occur. Node lists a Windows junction as a link too.
 * @param root The path under which this process reads the folder. @param shown How the agent names it.
 * @throws A `Refusal` when the named folder is missing, is no folder or cannot be read.
 */
export async function walkFolder(
  root: string,
  shown: string,
  {
    recursive,
    exclude,
    suffixes,
    most,
    signal,
  }: {
    recursive: boolean;
    exclude: string[];
    suffixes: string[];
    most: number;
    signal: AbortSignal;
  },
): Promise<Found> {
  const top = await stat(root).catch((error: unknown) => {
    const code = codeOf(error);
    throw new Refusal(
      code === 'ENOENT' || code === 'ENOTDIR'
        ? `There is no folder at ${shown}.`
        : `${shown} cannot be read (${code}).`,
    );
  });
  if (!top.isDirectory())
    throw new Refusal(`${shown} is not a folder. Give image files in \`files\`.`);
  const found = nothing();
  const excluded = new Set(exclude.map((name) => name.toLowerCase()));
  // > The folders still to read, as prefixes of their files. The next one is the last.
  const ahead = [''];
  let entries = 0;
  while (ahead.length > 0) {
    signal.throwIfAborted();
    // > A folder is always taken whole, so that no image loses its companion at the limit.
    if (entries >= most) {
      found.stopped = true;
      break;
    }
    const prefix = ahead.pop()!;
    let list: Dirent[];
    try {
      list = await listed(path.join(root, prefix));
    } catch (error) {
      if (prefix === '') throw new Refusal(`${shown} cannot be read (${codeOf(error)}).`);
      found.unread.push({ shown: prefix.slice(0, -1), code: codeOf(error) });
      continue;
    }
    entries += list.length;
    const folder: Folder = { images: [], companions: [] };
    const below: string[] = [];
    for (const entry of list) {
      const named = { name: entry.name, shown: prefix + entry.name };
      if (entry.isSymbolicLink()) found.links.push(named.shown);
      else if (entry.isDirectory()) {
        if (excluded.has(entry.name.toLowerCase())) found.leftOut.push(named.shown);
        else if (!recursive) found.unopened.push(named.shown);
        else below.push(`${named.shown}/`);
      } else if (companionSuffix(entry.name, suffixes) !== undefined)
        folder.companions.push({ ...named, key: path.join(root, named.shown) });
      else if (isImage(entry.name)) {
        folder.images.push(named);
        found.images.push({ shown: named.shown, key: path.join(root, named.shown) });
      } else found.others.push(entry.name);
    }
    for (const next of below.reverse()) ahead.push(next);
    found.folders.push(folder);
  }
  return sorted(found);
}

/**
 * Whether one of the paths leads to the same file. They differ only in case, which some file systems
 * ignore, and one file named twice must not look like two identical ones.
 */
export async function isSameFile(key: string, others: string[]): Promise<boolean> {
  if (others.includes(key)) return true;
  const [own, ...rest] = await Promise.all(
    [key, ...others].map((each) => realpath(each).catch(() => undefined)),
  );
  return own !== undefined && rest.includes(own);
}

/**
 * The files that the agent named, each one once, and with `suffixes` what lies beside them. The
 * folders also hold the other images there, because those may share a companion.
 * @throws A `Refusal` for a file that has a companion suffix, because a companion is never opened.
 */
export async function namedFiles(
  files: { shown: string; key: string }[],
  suffixes: string[],
  signal: AbortSignal,
): Promise<Found> {
  const found = nothing();
  const parents = new Map<string, Map<string, { shown: string; key: string }>>();
  const spellings = new Map<string, string[]>();
  for (const file of files) {
    const base = path.basename(file.key);
    if (companionSuffix(base, suffixes) !== undefined)
      throw new Refusal(
        `${file.shown} has a companion suffix. Give only image files in \`files\`.`,
      );
    const alike = spellings.get(file.key.toLowerCase()) ?? [];
    if (alike.length > 0 && (await isSameFile(file.key, alike))) continue;
    spellings.set(file.key.toLowerCase(), [...alike, file.key]);
    const parent = path.dirname(file.key);
    const beside = parents.get(parent) ?? new Map<string, { shown: string; key: string }>();
    parents.set(parent, beside);
    beside.set(base, file);
    found.images.push(file);
  }
  for (const [parent, asked] of parents) {
    signal.throwIfAborted();
    if (suffixes.length === 0) {
      const images = [...asked].map(([name, { shown }]) => ({ name, shown }));
      found.folders.push({ images, companions: [] });
      continue;
    }
    const [base, first] = [...asked][0]!;
    const prefix = first.shown.slice(0, first.shown.length - base.length);
    let list: Dirent[];
    try {
      list = await listed(parent);
    } catch (error) {
      // > A missing folder needs no line of its own: its files are reported as unreadable.
      if (!['ENOENT', 'ENOTDIR'].includes(codeOf(error)))
        found.unread.push({
          shown: prefix.replace(/(?<=.)[\\/]$/, '') || '.',
          code: codeOf(error),
        });
      continue;
    }
    // > A file system that ignores case may give a file under another spelling than the asked one.
    const real = new Map<string, string>();
    for (const [name, file] of asked) {
      const alike = list.filter((entry) => entry.name.toLowerCase() === name.toLowerCase());
      const exact = alike.find((entry) => entry.name === name);
      const isThere = exact ?? (await stat(file.key).catch(() => undefined));
      const entry = exact ?? (isThere && alike.length === 1 ? alike[0] : undefined);
      if (entry) real.set(entry.name, file.shown);
    }
    const folder: Folder = { images: [], companions: [] };
    for (const entry of list) {
      const own = real.get(entry.name);
      const named = { name: entry.name, shown: own ?? prefix + entry.name };
      if (entry.isDirectory()) continue;
      const isCompanion = companionSuffix(entry.name, suffixes) !== undefined;
      if (own !== undefined) folder.images.push(named);
      else if (entry.isSymbolicLink()) {
        // > Only a link that could have been a companion matters here.
        if (isCompanion) found.links.push(named.shown);
      } else if (isCompanion)
        folder.companions.push({ ...named, key: path.join(parent, entry.name) });
      else if (isImage(entry.name)) folder.images.push(named);
    }
    found.folders.push(folder);
  }
  return sorted(found);
}
