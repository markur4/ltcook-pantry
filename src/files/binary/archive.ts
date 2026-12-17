/** Lists an archive and gives the files inside it. */
import { gunzipSync } from 'node:zlib';
import { InspectParseError } from '../inspect/parse-error.js';
import { holdsSecrets, pathFilter } from '../../code/sources.js';
import { fitted } from '../../code/outline.js';
import { plural } from '../../tools/words.js';
import { invalid, sizeText } from './converted.js';
import type { ZipEntry } from './zip.js';

const MOST_UNPACKED = 400 * 1024 * 1024;
const BLOCK = 512;
/** A search reads files up to this size, and up to this much in total. */
const LARGEST_SEARCHED = 512 * 1024;
const MOST_SEARCHED = 20 * 1024 * 1024;

export type Archive = ReadonlyMap<string, ZipEntry>;

export function unpackGzip(bytes: Buffer): Buffer {
  try {
    return gunzipSync(bytes, { maxOutputLength: MOST_UNPACKED });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE')
      throw new InspectParseError('structure-limit', 'The file is too large after unpacking.');
    throw invalid('gzip file');
  }
}

export const isTar = (bytes: Buffer) => bytes.toString('latin1', 257, 262) === 'ustar';

/** The files and links of a tar archive by name. Folders and devices hold nothing to read. */
export function readTar(bytes: Buffer): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  let named: Named = {};
  for (let at = 0; at + BLOCK <= bytes.length;) {
    const head = bytes.subarray(at, at + BLOCK);
    if (head[0] === 0) break; // < Two empty blocks end the archive.
    const text = (from: number, length: number) =>
      head.toString('utf8', from, from + length).replace(/\0[\s\S]*$/, '');
    const kind = String.fromCharCode(head[156]!);
    const stated =
      (head[124]! & 0x80) !== 0
        ? Number(head.readBigUInt64BE(128))
        : Number.parseInt(text(124, 12).trim() || '0', 8);
    const size = 'xLK'.includes(kind) ? stated : (named.size ?? stated);
    if (!Number.isSafeInteger(size) || size < 0) throw invalid('tar archive');
    const data = bytes.subarray(at + BLOCK, at + BLOCK + size);
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const longName = () => data.toString('utf8').replace(/\0+$/, '');
    if (kind === 'L') named.path = longName();
    else if (kind === 'K') named.target = longName();
    else if (kind === 'x') named = { ...named, ...extended(data) };
    else if (kind !== 'g') {
      const prefix = isTar(head) ? text(345, 155) : '';
      const name = named.path ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
      if (kind === '0' || kind === '\0' || kind === '7')
        entries.set(name, {
          name,
          size,
          read() {
            if (data.length < size) throw invalid('tar archive'); // < The archive was cut.
            return data;
          },
        });
      const target = named.target ?? text(157, 100);
      // > A hard link is a second name of a file that came before it.
      const same = kind === '1' ? entries.get(target) : undefined;
      if (same) entries.set(name, { ...same, name });
      else if (kind === '1' || kind === '2') entries.set(name, linkTo(name, target));
      named = {};
    }
  }
  return entries;
}

const linkTo = (name: string, target: string): ZipEntry => ({
  name,
  size: 0,
  target,
  read() {
    throw new InspectParseError('unsupported-construct', `${name} is a link to ${target}.`);
  },
});

/** What stands in front of an entry when its own head has no room for it. */
interface Named {
  path?: string;
  target?: string;
  size?: number;
}

/** Records such as `30 path=a/long/name`, each with its own length in front. */
function extended(data: Buffer): Named {
  const found: Named = {};
  for (let at = 0; at < data.length;) {
    const length = Number.parseInt(data.toString('latin1', at, at + 20), 10);
    if (!(length > 0)) break;
    const [, key, value] =
      /^\d+ ([^=]+)=([\s\S]*)\n$/.exec(data.toString('utf8', at, at + length)) ?? [];
    if (key === 'path') found.path = value!;
    if (key === 'linkpath') found.target = value!;
    if (key === 'size') found.size = Number(value);
    at += length;
  }
  return found;
}

const filesOf = (archive: Archive) =>
  [...archive.values()].filter(({ name }) => !name.endsWith('/'));

/** The one file that a path means, by its whole name or by an ending that only it has. */
export function memberOf(archive: Archive, wanted: string): ZipEntry | undefined {
  const files = filesOf(archive);
  const exact = files.find(({ name }) => name === wanted);
  if (exact) return exact;
  const ending = files.filter(({ name }) => name.endsWith(`/${wanted}`));
  return ending.length === 1 ? ending[0] : undefined;
}

/** Every file, or the folders when the files do not fit. */
export function listArchive(
  archive: Archive,
  head: string,
  paths: readonly string[] | undefined,
  most: number,
): string {
  const all = filesOf(archive);
  const allows = pathFilter(paths);
  const files = all.filter(({ name }) => allows(name));
  const total = files.reduce((sum, { size }) => sum + size, 0);
  const title = `${head}, ${plural(all.length, 'file')}${paths ? `, ${files.length} in these paths` : ''}, ${sizeText(total, false)} unpacked`;
  if (files.length === 0) return title;
  const each = files.map(
    ({ name, size, target }) =>
      `  ${name} ${target === undefined ? size.toLocaleString('en-US') : `→ ${target}`}`,
  );
  const next = 'Read a file inside with its path after a colon, such as';
  const example = `${next} \`<archive>:${files[0]!.name}\`. \`match\` searches all texts inside.`;
  const room = most - title.length - example.length - 40;
  if (each.reduce((sum, line) => sum + line.length + 1, 0) <= room)
    return [`${title}. Sizes in bytes:`, ...each, example].join('\n');
  const list = fitted(foldersOf(files), room, 'folders', 'Name one in `paths`.');
  return [
    `${title}. Its folders:`,
    list,
    'List files with `paths`, such as ["src/**"].',
    example,
  ].join('\n');
}

function foldersOf(files: readonly ZipEntry[]): string[] {
  const folders = new Map<string, { count: number; size: number }>();
  for (const { name, size } of files) {
    const folder = name.split('/').slice(0, -1).slice(0, 2).join('/') || '.';
    const known = folders.get(folder) ?? { count: 0, size: 0 };
    folders.set(folder, { count: known.count + 1, size: known.size + size });
  }
  return [...folders].map(
    ([folder, { count, size }]) =>
      `  ${folder}/ ${plural(count, 'file')}, ${sizeText(size, false)}`,
  );
}

/**
 * The texts inside, for a search, and how many files it leaves out: those that are too large, cannot be
 * unpacked, or often hold secrets, as in a folder.
 */
export function textsIn(
  archive: Archive,
  paths: readonly string[] | undefined,
): { texts: { file: string; text: string }[]; others: number } {
  const allows = pathFilter(paths);
  const texts: { file: string; text: string }[] = [];
  let others = 0;
  let left = MOST_SEARCHED;
  for (const entry of filesOf(archive)) {
    const { name, size, target } = entry;
    if (!allows(name) || target !== undefined) continue;
    const isLeftOut = holdsSecrets(name) || size > LARGEST_SEARCHED || size > left;
    const bytes = isLeftOut ? undefined : unpacked(entry);
    if (!bytes) {
      others++;
      continue;
    }
    left -= bytes.length;
    const text = bytes.toString('utf8');
    if (!bytes.includes(0) && !text.includes('�')) texts.push({ file: name, text });
  }
  return { texts, others };
}

/** One file that is damaged or has a password must not end the search in the others. */
function unpacked(entry: ZipEntry): Buffer | undefined {
  try {
    return entry.read();
  } catch {
    return undefined;
  }
}
