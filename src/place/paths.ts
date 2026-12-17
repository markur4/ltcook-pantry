/** Compares and names folders by the rules of the system that they belong to. */
import path from 'node:path';
import { type Place, windowsDrive } from './run.js';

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

/** How a Windows session opens the files of a repository in WSL. */
export function windowsPath({ distro, directory }: Place) {
  if (!distro) return {};
  const share = `\\\\wsl.localhost\\${distro}${directory.replaceAll('/', '\\')}`;
  return { windowsPath: windowsDrive(directory) ?? share };
}
