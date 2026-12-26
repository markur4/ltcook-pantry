/** Reads what an entry of `file` names: a file or folder, a part of it, or something that Git knows. */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { languageOf } from '../code/code.js';
import { hostPath, locate, type Place } from '../place/run.js';
import { binaryKind, isStatement, START, type BinaryKind } from './binary/kinds.js';
import { given, type Entry, type Input } from './input.js';
import type { InspectFormat } from './inspect/adapters.js';
import type { Comparison, GitReader } from './revision.js';
import { DiskFile, type FileSource } from './source.js';

/** What every step of one call needs. */
export interface Call {
  /** Where relative paths start. */
  home: Place;
  /** What the agent named as `checkout`. A next call that an answer suggests has to name it too. */
  checkout?: string | undefined;
  signal: AbortSignal;
  git: GitReader;
  /** The files that were found in a commit, by the name that the agent gave them. */
  kept: Map<string, FileSource>;
}

/** Binary files that become a document, so a part of them is a section or some lines. */
const isBinaryDocument = (file: string) => /\.(?:pdf|docx|docm|dotx|pptx|pptm)$/i.test(file);

/** An Office file is a ZIP file too, and shows only when it is opened. */
export const isArchive = (kind: BinaryKind) => kind === 'zip' || kind === 'gzip' || kind === 'tar';

/** A file whose name tells a text format is not opened for this. */
export async function kindOf(source: FileSource): Promise<BinaryKind | undefined> {
  if (!(source instanceof DiskFile) || languageOf(source.name) || formatOf(source.name))
    return undefined;
  // > A pipe or a device is refused later, and is not opened here.
  const isFile = await source.size().then(
    () => true,
    () => false,
  );
  if (!isFile) return undefined;
  return binaryKind(source.name, await source.part(0, START).catch(() => Buffer.alloc(0)));
}

const isWorkbook = (file: string) => /\.xl[st][xm]$/i.test(file);

/**
 * `menu.whl:menu/cli.py:40-80` names a part of a file inside. SQL can hold these marks too, as in
 * `where Served = '12:30'`, and so can the name of a sheet.
 */
function partsOfBinary(file: string, part: string, kind: BinaryKind): Entry[] {
  const mayHoldFiles = isArchive(kind) && !isWorkbook(file) && !isStatement(part);
  const inner = mayHoldFiles ? /^([^:?#]+)([:?#])(.+)$/.exec(part) : null;
  if (!inner) return [{ file, part }];
  const [, member = '', mark = '', rest = ''] = inner;
  return withPart(member, mark, rest).map((each) => ({ ...each, file, part: member }));
}

/** Reads what stands after the name of a file: `:save,load`, `#Setup` or `?retry|sleep`. */
export function withPart(file: string, mark: string, part: string, name = file): Entry[] {
  if (mark === '?') return [{ file, match: part }];
  if (mark === '#') return [{ file, section: part.replace(/^#*\s*/, '') }];
  return partsOf(file, part, name);
}

/**
 * A part of a data file, such as `version` in `package.json:version`, is one of its paths.
 * @param name The path of the file without a revision.
 */
function partsOf(file: string, part: string, name: string): Entry[] {
  if (isBinaryDocument(name) && !/^[\d\s,-]+$/.test(part)) return [{ file, section: part }];
  const format = languageOf(name) ? undefined : formatOf(name);
  // > Lines of a data file are refused with a reason, and not looked up as a path.
  const isData = format !== undefined && format !== 'markdown';
  if (isData && !/^\d+-\d+$/.test(part)) return [{ file, paths: [part] }];
  const each = part
    .split(',')
    .map((one) => one.trim())
    .filter(Boolean);
  const ranges = each.flatMap((one): Entry[] => {
    const range = /^(\d+)(?:-(\d+))?$/.exec(one);
    if (!range) return [];
    const start = Math.max(1, Number(range[1]));
    if (range[2] === undefined && languageOf(name)) return [{ file, around: start }];
    return [{ file, lines: { start, end: Math.max(start, Number(range[2] ?? start)) } }];
  });
  const names = each.filter((one) => !/^\d+(?:-\d+)?$/.test(one));
  // > A heading can hold a comma, so it stays whole.
  if (format === 'markdown' && names.length > 0) return [{ file, section: part }];
  if (each.length === 0) return [{ file }];
  return [...(names.length > 0 ? [{ file, names }] : []), ...ranges];
}

export function formatOf(file: string): InspectFormat | undefined {
  // > These lock files are TOML under another extension.
  if (/(?:^|[\\/])(?:uv|Cargo|poetry|pdm)\.lock$/.test(file)) return 'toml';
  switch (path.extname(file).toLowerCase()) {
    case '.json':
      return 'json';
    case '.jsonl':
    case '.ndjson':
      return 'jsonl';
    case '.toml':
      return 'toml';
    case '.yaml':
    case '.yml':
      return 'yaml';
    case '.xml':
      return 'xml';
    case '.csv':
      return 'csv';
    case '.md':
    case '.markdown':
      return 'markdown';
    default:
      return undefined;
  }
}

export function placeOf(file: string, home: Place): Place {
  if (/^(?:[a-z]:)?[\\/]/i.test(file)) return locate(file, home);
  const join = home.distro ? path.posix.join : path.join;
  return { ...home, directory: join(home.directory, file) };
}

export const sourceOf = (file: string, { home, kept }: Call): FileSource =>
  kept.get(file) ?? new DiskFile(file, hostPath(placeOf(file, home)));

/**
 * Reads `src/order.ts:save` and the like. A file that exists as it is named wins over its parts, and
 * every file wins over what the name means to Git.
 */
export async function entriesOf(named: string, call: Call): Promise<Entry[] | Comparison> {
  const exists = (file: string) =>
    stat(hostPath(placeOf(file, call.home))).then(
      () => true,
      () => false,
    );
  if (await exists(named)) return [{ file: named }];
  const isDrive = /^[a-z]:[\\/]/i.test(named);
  for (const { index, 0: mark } of named.matchAll(/[:#?]/g)) {
    if (isDrive && index === 1) continue;
    const [file, part] = [named.slice(0, index), named.slice(index + 1).trim()];
    if (!file || !part || !(await exists(file))) continue;
    const kind = mark === ':' ? await kindOf(sourceOf(file, call)) : undefined;
    return kind && !isBinaryDocument(file)
      ? partsOfBinary(file, part, kind)
      : withPart(file, mark, part);
  }
  const found = isDrive ? undefined : await call.git.find(named);
  if (!found) return [{ file: named }];
  if (!('file' in found)) return found;
  const { file: kept, mark, part } = found;
  call.kept.set(kept.file, kept);
  return mark && part ? withPart(kept.file, mark, part, kept.name) : [{ file: kept.file }];
}

/**
 * A file that names its own part does not take the one that is meant for all of them.
 * `unused` names the inputs that this leaves out.
 */
export async function withShared(
  { file, ...own }: Entry,
  shared: Omit<Input, 'file'>,
  call: Call,
): Promise<{ request: Input; unused: string[] }> {
  if (Object.keys(own).length === 0) return { request: { ...shared, file }, unused: [] };
  const { names, around, lines, section, match, paths, ...rest } = shared;
  // > In a folder, `paths` is no part. It chooses the files for the search.
  const isFiltered = paths !== undefined && (await sourceOf(file, call).isFolder());
  const unused = given({ names, around, lines, section, match, ...(isFiltered ? {} : { paths }) });
  return { request: { ...rest, ...(isFiltered ? { paths } : {}), ...own, file }, unused };
}
