/** Compares and names folders by the rules of the system that they belong to. */
import { lstat, stat } from 'node:fs/promises';
import path from 'node:path';
import { hostPath, type Place } from './run.js';

/** The path rules of the place, which may be a Linux distribution below this Windows. */
export function rules(place: Place) {
  return place.distro ? path.posix : path;
}

/** Whether two folders belong to the same system. Windows ignores the case of a distribution. */
export function samePlace(one: Place, other: Place): boolean {
  return one.distro?.toLowerCase() === other.distro?.toLowerCase();
}

/** Whether `directory` is `folder` or lies inside it. Both need the same spelling. */
export function within(place: Place, directory: string, folder: string): boolean {
  const { relative, isAbsolute, sep } = rules(place);
  const way = relative(folder, directory);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/**
 * Why a place cannot be read, or nothing when it is a folder. An agent can mistype a checkout.
 * Nothing also when only a program inside WSL can tell, because a link is on the way.
 */
export async function missingFolder(place: Place): Promise<string | undefined> {
  // > `/home/cook` alone does not say whose folder it is.
  const where = place.distro ? ` in WSL (${place.distro})` : '';
  const found = await stat(hostPath(place)).catch((error: NodeJS.ErrnoException) => error);
  if (!(found instanceof Error))
    return found.isDirectory() ? undefined : `${place.directory} is a file and no folder.`;
  if (found.code === 'ENOENT' || found.code === 'ENOTDIR')
    return (await isBehindLink(place)) ? undefined : `${place.directory} does not exist${where}.`;
  return `${place.directory} cannot be read${found.code ? ` (${found.code})` : ''}.`;
}

/**
 * Whether a link of WSL is on the way to a folder. Windows does not follow it through the share, and
 * calls the folder missing. Git inside WSL still finds it.
 */
async function isBehindLink(place: Place): Promise<boolean> {
  if (!place.distro) return false;
  const names = place.directory.split('/').filter(Boolean);
  for (const index of names.keys()) {
    const directory = `/${names.slice(0, index + 1).join('/')}`;
    // > Node cannot read such a link either, and fails with EISDIR.
    const problem = await lstat(hostPath({ ...place, directory })).then(
      (found) => (found.isSymbolicLink() ? 'link' : undefined),
      (error: NodeJS.ErrnoException) => error.code ?? 'unknown',
    );
    if (problem) return problem !== 'ENOENT' && problem !== 'ENOTDIR';
  }
  return false;
}

/** How a Windows session opens the files of a repository in WSL. */
export function windowsPath(place: Place) {
  return place.distro ? { windowsPath: hostPath(place) } : {};
}
