/** The names of the files in a new folder, and how a manifest names a file outside of it. */
import path from 'node:path';

/** The names that Windows keeps for devices, with any suffix. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

/** Whether a name is a path inside a folder that Linux, macOS and Windows can all write. */
export const isPortable = (name: string) =>
  name
    .split('/')
    .every(
      (part) =>
        /^[^<>:"\\|?*\u0000-\u001f]+$/.test(part) && !/[. ]$/.test(part) && !DEVICE.test(part),
    );

/** Names that differ only in case, or in how a letter is composed, are one file on some systems. */
export const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

export interface Clash {
  /** `file`: both are one file. `folder`: `other` would also be a folder of `name`. */
  kind: 'file' | 'folder';
  name: string;
  other: string;
}

/**
 * The names that cannot both be in one folder: first those of one file, then those that would be a
 * file and a folder. Windows and macOS ignore the case of a name.
 * @param reserved Names that are taken already.
 */
export function* clashesOf(
  names: readonly string[],
  reserved: readonly string[],
): Generator<Clash> {
  const keys = new Map(reserved.map((name) => [nameKey(name), name]));
  for (const name of names) {
    const key = nameKey(name);
    const other = keys.get(key);
    if (other === undefined) keys.set(key, name);
    else yield { kind: 'file', name, other };
  }
  for (const [key, name] of keys)
    for (let end = key.indexOf('/'); end >= 0; end = key.indexOf('/', end + 1)) {
      const other = keys.get(key.slice(0, end));
      if (other !== undefined) yield { kind: 'folder', name, other };
    }
}

/**
 * How a manifest names a file: from the manifest's own folder, so that both can move together. A
 * path that leads out of the workspace could name a private folder, so only the file name remains.
 */
export function nameInManifest(file: string, folder: string, workspace: string): string {
  const isBelow = (one: string) => {
    const way = path.relative(workspace, one);
    return !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
  };
  return isBelow(file) && isBelow(folder)
    ? path.relative(folder, file).split(path.sep).join('/')
    : path.basename(file);
}
