/** Finds the checkout around a folder, and names paths as seen from its root. */
import { access } from 'node:fs/promises';
import path from 'node:path';
import { hostPath, type Place } from './run.js';

/** The folder with the `.git` entry at or above a place. Looking for it starts no program. */
export async function checkoutRoot(place: Place): Promise<Place | undefined> {
  const { dirname } = place.distro ? path.posix : path;
  let { directory } = place;
  for (;;) {
    const here = { ...place, directory };
    const isRoot = await access(hostPath(here, '.git')).then(
      () => true,
      () => false,
    );
    if (isRoot) return here;
    if (dirname(directory) === directory) return undefined;
    directory = dirname(directory);
  }
}

/** A path as seen from a place, with slashes and without a leading `./`. */
export function relative(place: Place, target: string): string {
  return (place.distro ? path.posix : path)
    .relative(place.directory, target)
    .replaceAll(path.sep, '/');
}

/** Whether a file or folder is simply not there, rather than unreadable. */
export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}
