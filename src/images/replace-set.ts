/**
 * The `image_replace_set` tool. It writes a new folder with a complete set of files, in which only
 * the listed ones are replaced, and a manifest that says where each file comes from. It copies bytes
 * and never encodes a picture, so it needs no Python worker.
 */
import type { Dirent } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { asText, DiskFile, MEGABYTE } from '../files/source.js';
import { within } from '../place/paths.js';
import { hostPath, type Place } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import { checkoutField, count, oneLine, path_, resolved } from './files.js';
import { byName, codeOf, MOST_ENTRIES } from './folder.js';
import { clashesOf, isPortable, nameInManifest, nameKey } from './names.js';
import { checkNew, hashOfFile, writeNewFolder, type NewFile } from './new-folder.js';

const MOST_FILES = 2_000;
const MOST_BYTES = 2 * 1024 * MEGABYTE;
const MOST_REPLACEMENTS = 500;
/** A list of checksums or a manifest of so many files stays far below this. */
const MOST_LIST_BYTES = 8 * MEGABYTE;
const MANIFEST = 'manifest.json';
/** What an answer names before it only counts. */
const MOST_NAMED = 24;
const MOST_UNLISTED = 5;
const MOST_PROBLEMS = 20;

const digest = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, 'A SHA-256 has 64 hexadecimal digits.')
  .transform((value) => value.toLowerCase());

const rowSchema = z.strictObject({
  name: path_.describe('Path of the file in the set, such as `south/a.png`.'),
  sha256: digest.describe('The SHA-256 that the file has in `base`.'),
});

const input = z.strictObject({
  base: path_.describe('The folder with the approved set.'),
  expected: z
    .union([path_, z.array(rowSchema).min(1).max(MOST_FILES)], {
      error:
        'Give `expected` as the path of a file, or as rows of `name` and `sha256` with 64 ' +
        `hexadecimal digits, at most ${count(MOST_FILES)}.`,
    })
    .describe(
      'The files of the set with their SHA-256 in `base`: rows `{name, sha256}`, or the path of ' +
        'a file that lists them, which is a list as `sha256sum` writes it, or the manifest.json ' +
        'of `image_replace_set` or `image_crop_set`. The names in it start in `base`.',
    ),
  replacements: z
    .array(
      z.strictObject({
        name: path_.describe('The file of the set that is replaced, as `expected` spells it.'),
        file: path_.describe('Path of the replacement.'),
        sha256: digest.describe('The SHA-256 of the approved replacement.'),
      }),
    )
    .min(1)
    .max(MOST_REPLACEMENTS)
    .describe(`The approved replacements. 1 to ${MOST_REPLACEMENTS}.`),
  output: path_.describe(
    'Path of the new folder, outside `base`. Missing folders above it are created.',
  ),
  preview: z
    .boolean()
    .default(false)
    .describe('Only checks. A refused call writes nothing either, so it needs no preview.'),
  checkout: checkoutField,
});

type Replacement = z.infer<typeof input>['replacements'][number];
type Entry = z.infer<typeof rowSchema>;

/** The manifests that `expected` may name. Each has rows of `file` and `sha256`. */
const listRows = z.array(z.object({ file: z.string().min(1).max(4_096), sha256: digest }));
const manifestSchema = z.union([
  z.object({ version: z.literal(1), tool: z.literal('image_replace_set'), files: listRows }),
  // > Its `sources` lie outside of the folder. Only its `crops` are files of the set.
  z
    .object({ version: z.literal(1), tool: z.literal('image_crop_set'), crops: listRows })
    .transform(({ crops }) => ({ files: crops })),
]);

const files_ = (number: number) => `${count(number)} ${number === 1 ? 'file' : 'files'}`;
const gibibytes = (bytes: number) => `${bytes / (1024 * MEGABYTE)} GiB`;

/** The first names, and how many more there are. */
function listed(names: string[], most: number): string {
  const named = names.slice(0, most).map(oneLine).join(', ');
  const left = names.length - most;
  return left > 0 ? `${named} and ${count(left)} more` : named;
}

const badList = (file: string, problem: string) =>
  new Refusal(
    `Nothing was written. ${file} ${problem} \`expected\` takes rows of \`name\` and \`sha256\`, ` +
      'a list as sha256sum writes it, or the manifest.json of image_replace_set or image_crop_set.',
  );

/** The rows of a list as `sha256sum` writes it, or of one of the two manifests. */
function rowsOf(file: string, text: string): Entry[] {
  if (/^\s*[[{]/.test(text)) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw badList(file, 'is not valid JSON.');
    }
    const manifest = manifestSchema.safeParse(data);
    if (!manifest.success) throw badList(file, 'is JSON, but neither of the two manifests.');
    return manifest.data.files.map(({ file: name, sha256 }) => ({ name, sha256 }));
  }
  return text.split(/\r?\n/).flatMap((line, index) => {
    if (line.trim() === '') return [];
    // > A space or `*` stands before the name. `find` begins each name with `./`.
    const found = /^([0-9a-fA-F]{64}) [ *](?:\.\/)?(.+)$/.exec(line);
    if (!found) throw badList(file, `has in line ${count(index + 1)} no SHA-256 and name.`);
    return [{ name: found[2]!, sha256: found[1]!.toLowerCase() }];
  });
}

/** @throws A `Refusal` for a file that is missing, too large or of no known form. */
async function readList(file: string, home: Place): Promise<Entry[]> {
  const source = new DiskFile(file, resolved(file, home));
  if ((await source.size()) > MOST_LIST_BYTES)
    throw badList(file, `is larger than ${MOST_LIST_BYTES / MEGABYTE} MiB.`);
  const { bytes } = await source.bytes(MOST_LIST_BYTES);
  return rowsOf(
    file,
    asText(file, bytes)
      .toString('utf8')
      .replace(/^\uFEFF/, ''),
  );
}

const notPortable = (name: string) =>
  `${JSON.stringify(name)} is no path inside a folder that Linux, macOS and Windows can all write.`;

/** The folders of a set by the `nameKey` of their name, each with its spelling and those in it. */
type Folders = Map<string, { part: string; below: Folders }>;

/** What is wrong with the names alone, before any file is looked at. */
function nameProblems(entries: Entry[], replacements: Replacement[]): string[] {
  const names = entries.map(({ name }) => name);
  const problems = names.filter((name) => !isPortable(name)).map(notPortable);
  for (const { kind, name, other } of clashesOf(names.filter(isPortable), [MANIFEST]))
    problems.push(
      kind === 'folder'
        ? `expected: ${oneLine(other)} would be both a file and the folder of ${oneLine(name)}.`
        : name === other
          ? `expected lists ${oneLine(name)} twice.`
          : `expected: ${oneLine(name)} and ${oneLine(other)} would be the same file.`,
    );
  // > Windows and macOS would make one folder of two, and the manifest would not fit it.
  const top: Folders = new Map();
  for (const name of names.filter(isPortable)) {
    const parts = name.split('/').slice(0, -1);
    let folders = top;
    for (const [level, part] of parts.entries()) {
      const key = nameKey(part);
      const found = folders.get(key) ?? { part, below: new Map() };
      if (found.part !== part) {
        const above = parts.slice(0, level);
        const [other, folder] = [found.part, part].map((last) => [...above, last].join('/'));
        problems.push(
          `expected: the folders ${oneLine(other!)} and ${oneLine(folder!)} differ only in case or ` +
            'in how a letter is composed, so Windows and macOS would make one folder of them.',
        );
        break;
      }
      folders.set(key, found);
      folders = found.below;
    }
  }
  const known = new Map(names.map((name) => [nameKey(name), name]));
  const set = new Set(names);
  const seen = new Set<string>();
  for (const { name } of replacements) {
    if (seen.has(name)) problems.push(`Two rows of replacements name ${oneLine(name)}.`);
    else if (!isPortable(name)) problems.push(notPortable(name));
    else if (name === MANIFEST)
      problems.push(`${MANIFEST} is the manifest of this tool and cannot be replaced.`);
    else if (!set.has(name)) {
      const like = known.get(nameKey(name));
      problems.push(
        `${oneLine(name)} is not in expected. This tool replaces files, and adds and removes none.` +
          (like === undefined
            ? ''
            : ` expected has ${oneLine(like)}, and no spelling is corrected.`),
      );
    }
    seen.add(name);
  }
  return problems;
}

/** What `base` holds, by the path of each entry below it. No link is followed. */
interface Tree {
  kinds: Map<string, 'file' | 'folder' | 'link' | 'other'>;
  /** One spelling for each `nameKey`, to name what a missing file may be. */
  spelled: Map<string, string>;
  /** The folders that could not be listed, with the code of the error. */
  unread: Map<string, string>;
}

async function walk(root: string, shown: string, signal: AbortSignal): Promise<Tree> {
  const tree: Tree = { kinds: new Map(), spelled: new Map(), unread: new Map() };
  // > The folders still to read, as prefixes of their entries.
  const ahead = [''];
  while (ahead.length > 0) {
    signal.throwIfAborted();
    const prefix = ahead.pop()!;
    let list: Dirent[];
    try {
      list = await readdir(path.join(root, prefix), { withFileTypes: true });
    } catch (error) {
      if (prefix === '') throw new Refusal(`${shown} cannot be read (${codeOf(error)}).`);
      tree.unread.set(prefix.slice(0, -1), codeOf(error));
      continue;
    }
    if (tree.kinds.size + list.length > MOST_ENTRIES)
      throw new Refusal(
        `Nothing was written. ${shown} holds more than ${count(MOST_ENTRIES)} files and folders. ` +
          'Give the folder of the set alone.',
      );
    for (const entry of list) {
      const name = prefix + entry.name;
      tree.spelled.set(nameKey(name), name);
      if (entry.isSymbolicLink()) tree.kinds.set(name, 'link');
      else if (entry.isDirectory()) {
        tree.kinds.set(name, 'folder');
        ahead.push(`${name}/`);
      } else tree.kinds.set(name, entry.isFile() ? 'file' : 'other');
    }
  }
  return tree;
}

/** Why a file of `expected` cannot be taken from `base`, or nothing when it can. */
function missingIn({ kinds, spelled, unread }: Tree, name: string): string | undefined {
  const shown = oneLine(name);
  const parts = name.split('/');
  for (let length = 1; length <= parts.length; length++) {
    const at = parts.slice(0, length).join('/');
    const kind = kinds.get(at);
    const isLast = length === parts.length;
    if (kind === 'link')
      return isLast
        ? `${shown} in base is a link. Links are not followed.`
        : `${shown} in base lies behind the link ${oneLine(at)}. Links are not followed.`;
    if (isLast) {
      if (kind === 'file') return undefined;
      if (kind !== undefined) return `${shown} in base is not a file.`;
    } else {
      const code = unread.get(at);
      if (code !== undefined) return `${shown} in base cannot be read (${code}).`;
      if (kind !== 'folder') break;
    }
  }
  const like = spelled.get(nameKey(name));
  return like === undefined || like === name
    ? `${shown} is missing in base.`
    : `${shown} is missing in base, which has ${oneLine(like)}. No spelling is corrected.`;
}

/** The image formats that a suffix can say, each with the bytes that its files begin with. */
const FORMATS = [
  { format: 'PNG', suffixes: ['.png'], starts: /^89504e470d0a1a0a/ },
  { format: 'JPEG', suffixes: ['.jpg', '.jpeg'], starts: /^ffd8ff/ },
  { format: 'GIF', suffixes: ['.gif'], starts: /^47494638(?:37|39)61/ },
  { format: 'WebP', suffixes: ['.webp'], starts: /^52494646.{8}57454250/ },
  { format: 'BMP', suffixes: ['.bmp'], starts: /^424d/ },
  { format: 'TIFF', suffixes: ['.tif', '.tiff'], starts: /^(?:49492[ab]00|4d4d002[ab])/ },
];

/** Only a suffix of these formats is compared with the content. */
const COMPARED =
  `${FORMATS.slice(0, -1)
    .map(({ format }) => format)
    .join(', ')} or ` + FORMATS.at(-1)!.format;

/**
 * Why the content of a replacement does not fit the suffix of its name, or nothing. Names with
 * another suffix than that of an image are not checked.
 * @param head The first bytes, as hexadecimal digits.
 */
function wrongFormat(name: string, head: string): string | undefined {
  const suffix = path.posix.extname(name).toLowerCase();
  const wanted = FORMATS.find(({ suffixes }) => suffixes.includes(suffix));
  if (!wanted || wanted.starts.test(head)) return undefined;
  const found = FORMATS.find(({ starts }) => starts.test(head));
  return found
    ? `holds a ${found.format}, but the name ends in ${suffix}.`
    : `does not begin as a ${wanted.format} does, but the name ends in ${suffix}.`;
}

/** The digest and the first bytes of a file, or why it cannot be read. */
async function examine(
  file: string,
  signal: AbortSignal,
): Promise<{ sha256: string; head: string } | { code: string }> {
  let head: string | undefined;
  try {
    const sha256 = await hashOfFile(file, signal, (part) => {
      head ??= part.toString('hex', 0, 16);
    });
    return { sha256, head: head ?? '' };
  } catch (error) {
    signal.throwIfAborted();
    return { code: codeOf(error) };
  }
}

/** The size of a replacement, or why it cannot be taken. A link is not followed. */
async function sizeOfFile(file: string, shown: string): Promise<number | string> {
  try {
    const found = await lstat(file);
    if (found.isSymbolicLink()) return `${shown} is a link. Give the file itself.`;
    return found.isFile() ? found.size : `${shown} is not a file.`;
  } catch (error) {
    const code = codeOf(error);
    return code === 'ENOENT' || code === 'ENOTDIR'
      ? `There is no file at ${shown}.`
      : `${shown} cannot be read (${code}).`;
  }
}

/** Whether a path that need not exist yet lies inside a folder, however links and case spell it. */
async function liesInside(target: string, folder: string): Promise<boolean> {
  if (within({ directory: folder }, target, folder)) return true;
  const real = (one: string) => realpath(one).catch(() => undefined);
  let found = await real(target);
  for (let at = target; found === undefined; found = await real(at)) {
    if (path.dirname(at) === at) return false;
    at = path.dirname(at);
  }
  const whole = await real(folder);
  const own = await stat(folder, { bigint: true });
  for (let one = found; ; one = path.dirname(one)) {
    const above = await stat(one, { bigint: true }).catch(() => undefined);
    // > Some shares give no number for a file, and then only the path tells.
    if (one === whole || (own.ino !== 0n && above?.ino === own.ino && above.dev === own.dev))
      return true;
    if (path.dirname(one) === one) return false;
  }
}

/** A file of the new set. */
interface Planned {
  name: string;
  /** The file that is copied, by the path under which this process reads it. */
  from: string;
  /** How the agent names it. */
  shown: string;
  sha256: string;
  /** For a replaced file: what `base` has there. */
  replaced?: { base: string };
}

interface Request {
  base: string;
  /** The path under which this process reads `base`. */
  folder: string;
  entries: Entry[];
  replacements: Replacement[];
  home: Place;
}

interface Limits {
  files: number;
  bytes: number;
}

/**
 * Checks every file of `expected` in `base`, also those that are replaced, and every replacement.
 * @returns The files of the new set in the order of their names, and the other entries of `base`.
 * @throws A `Refusal` that names all problems, or the limit that the set exceeds.
 */
async function plan(
  { base, folder, entries, replacements, home }: Request,
  limits: Limits,
  signal: AbortSignal,
): Promise<{ set: Planned[]; tree: Tree }> {
  const problems = nameProblems(entries, replacements);
  const tree = await walk(folder, base, signal);

  // > The names that can be looked at, each once.
  const wanted = new Map(
    entries.filter(({ name }) => isPortable(name)).map((entry) => [entry.name, entry]),
  );
  const present: Entry[] = [];
  const sizes = new Map<string, number>();
  for (const entry of wanted.values()) {
    signal.throwIfAborted();
    const problem = missingIn(tree, entry.name);
    if (problem !== undefined) {
      problems.push(problem);
      continue;
    }
    const size = await sizeOfFile(path.join(folder, entry.name), `${oneLine(entry.name)} in base`);
    if (typeof size === 'string') problems.push(size);
    else {
      sizes.set(entry.name, size);
      present.push(entry);
    }
  }
  const baseBytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);

  const sources: (Replacement & { path: string; size: number })[] = [];
  for (const replacement of replacements) {
    signal.throwIfAborted();
    const file = path.resolve(resolved(replacement.file, home));
    const size = await sizeOfFile(file, oneLine(replacement.file));
    if (typeof size === 'string') problems.push(size);
    else {
      sources.push({ ...replacement, path: file, size });
      if (wanted.has(replacement.name)) sizes.set(replacement.name, size);
    }
  }
  const setBytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  // > A replacement that the set does not take is read too, so each source file counts once. In a
  // > call that can succeed, they are never larger than the set.
  const distinct = new Map(sources.map(({ path: source, size }) => [source, size]));
  const sourceBytes = [...distinct.values()].reduce((sum, size) => sum + size, 0);
  const tooLarge = [
    { what: 'The set has', bytes: Math.max(baseBytes, setBytes) },
    { what: 'The replacement files have', bytes: sourceBytes },
  ].find(({ bytes }) => bytes > limits.bytes);
  // > Before any file is read, so that no time goes into a call that would be refused.
  if (tooLarge)
    throw new Refusal(
      `Nothing was written. ${tooLarge.what} ${count(tooLarge.bytes)} bytes. ` +
        `image_replace_set takes up to ${gibibytes(limits.bytes)} together.`,
    );

  for (const { name, sha256 } of present) {
    const found = await examine(path.join(folder, name), signal);
    if ('code' in found) problems.push(`${oneLine(name)} in base cannot be read (${found.code}).`);
    else if (found.sha256 !== sha256)
      problems.push(`${oneLine(name)} in base has the SHA-256 ${found.sha256}, not ${sha256}.`);
  }

  // > Several rows may name one file, which is then read once.
  const examined = new Map<string, Awaited<ReturnType<typeof examine>>>();
  for (const { name, file, path: source, sha256 } of sources) {
    const found = examined.get(source) ?? (await examine(source, signal));
    examined.set(source, found);
    const shown = `${oneLine(file)}, the replacement of ${oneLine(name)},`;
    if ('code' in found) {
      problems.push(`${shown} cannot be read (${found.code}).`);
      continue;
    }
    if (found.sha256 !== sha256)
      problems.push(`${shown} has the SHA-256 ${found.sha256}, not ${sha256}.`);
    const format = wrongFormat(name, found.head);
    if (format !== undefined) problems.push(`${shown} ${format}`);
  }

  if (problems.length > 0) {
    const all = [...new Set(problems)];
    const left = all.length - MOST_PROBLEMS;
    throw new Refusal(
      [
        'Nothing was written. Correct these and call again:',
        ...all.slice(0, MOST_PROBLEMS).map((problem) => `- ${problem}`),
        ...(left > 0 ? [`and ${count(left)} more.`] : []),
      ].join('\n'),
    );
  }

  const replaced = new Map(sources.map((source) => [source.name, source]));
  const set = [...wanted.values()]
    .sort((a, b) => byName(a.name, b.name))
    .map(({ name, sha256 }): Planned => {
      const source = replaced.get(name);
      return source
        ? {
            ...{ name, from: source.path, shown: oneLine(source.file), sha256: source.sha256 },
            replaced: { base: sha256 },
          }
        : { name, from: path.join(folder, name), shown: `${oneLine(name)} in base`, sha256 };
    });
  return { set, tree };
}

/** The manifest as JSON, with one line for each file. */
function manifestOf(set: Planned[], nameOf: (file: string) => string): Buffer {
  const rows = set.map(({ name, from, sha256, replaced }) =>
    JSON.stringify(
      replaced
        ? {
            ...{ file: name, sha256, decision: 'replaced' },
            ...{ base_sha256: replaced.base, source: nameOf(from) },
          }
        : { file: name, sha256, decision: 'kept' },
    ),
  );
  return Buffer.from(
    '{\n  "version": 1,\n  "tool": "image_replace_set",\n  "files": [\n' +
      `${rows.map((row) => `    ${row}`).join(',\n')}\n  ]\n}\n`,
  );
}

/** How the answer counts what of `base` is not copied. A link may lead to a folder. */
const KINDS = [
  ['file', 'file', 'files'],
  ['link', 'link', 'links'],
  ['other', 'special file', 'special files'],
] as const;

/** What of `base` is not part of the set, as far as `base` could be read. */
function othersOf(set: Planned[], { kinds, unread }: Tree): string[] {
  const names = new Set(set.map(({ name }) => name));
  const others = [...kinds]
    .filter(([name, kind]) => kind !== 'folder' && name !== MANIFEST && !names.has(name))
    .sort(([a], [b]) => byName(a, b));
  const counted = KINDS.flatMap(([kind, one, many]) => {
    const number = others.filter(([, each]) => each === kind).length;
    return number > 0 ? [`${count(number)} ${number === 1 ? one : many}`] : [];
  });
  const lines: string[] = [];
  if (others.length > 0)
    lines.push(
      `Not copied, because \`expected\` does not list ${others.length === 1 ? 'it' : 'them'}: ` +
        `${counted.join(', ').replace(/, (?=[^,]*$)/, ' and ')} of base ` +
        `(${listed(
          others.map(([name]) => name),
          MOST_UNLISTED,
        )}).`,
    );
  if (unread.size > 0)
    lines.push(
      'Could not be read, so base may hold more files: ' +
        `${listed([...unread.keys()].sort(byName), MOST_UNLISTED)}.`,
    );
  // > Only a `base` that was read completely is known to hold nothing else.
  if (lines.length === 0)
    lines.push(
      kinds.has(MANIFEST)
        ? `base has no other files besides its ${MANIFEST}.`
        : 'base has no other files.',
    );
  return lines;
}

/**
 * The replacements, and what is not part of the set.
 * @param isManifestListed Whether `expected` lists the manifest, which is then not checked.
 */
function detailsOf(set: Planned[], tree: Tree, isManifestListed: boolean): string[] {
  const replaced = set.filter((file) => file.replaced);
  const left = replaced.length - MOST_NAMED;
  const manifest = isManifestListed
    ? `The ${MANIFEST} that \`expected\` lists was not checked and is not part of the set.`
    : tree.kinds.has(MANIFEST)
      ? `The ${MANIFEST} of base is not part of the set.`
      : undefined;
  return [
    'Replaced:',
    ...replaced.slice(0, MOST_NAMED).map(({ name, shown, sha256, replaced: old }) => {
      const same = old!.base === sha256 ? ', the same bytes as the approved file' : '';
      return `- ${oneLine(name)} from ${shown}${same}`;
    }),
    ...(left > 0 ? [`and ${count(left)} more.`] : []),
    ...othersOf(set, tree),
    ...(manifest === undefined ? [] : [manifest]),
  ];
}

/**
 * The options are for tests: `limits` shortens what a set may have, and `checked` runs between the
 * checks and the write.
 */
export function createImageReplaceSetTool({
  limits = { files: MOST_FILES, bytes: MOST_BYTES },
  checked,
}: {
  limits?: Limits;
  checked?: () => Promise<void> | void;
} = {}): Tool {
  return {
    name: 'image_replace_set',
    description:
      'Writes a new folder with a complete set of files in which only the listed ones are ' +
      'replaced, such as the next delivery of a deck with two corrected cards. `base` is the ' +
      'approved folder, `expected` names the files of the set with their SHA-256, and each row ' +
      'of `replacements` gives the `name` in the set, the new `file` and its `sha256`. Every ' +
      `other file is copied byte for byte, so no picture is encoded again. ${MANIFEST} says for ` +
      'each file whether it was kept or replaced, with its SHA-256. The answer says what was ' +
      'checked, so nothing needs to be verified afterwards.\n' +
      'Use it in place of copying a folder and overwriting names, or of a script: it refuses a ' +
      'base file that has changed, a replacement that is not the approved one, names that ' +
      `differ only in case and a ${COMPARED} suffix that the content does not fit, and it ` +
      'writes the whole set or nothing. A refused call writes nothing and names the problems, ' +
      'so no `preview` is needed first. It adds and removes no file and corrects no spelling. ' +
      'Files of `base` that `expected` does not list are not copied.\n' +
      'To look at two sets side by side, use `image_compare_set`. To check that pixels changed ' +
      'only inside allowed regions, use `image_diff_set`. ' +
      `Limits: ${count(limits.files)} files and ${gibibytes(limits.bytes)} together, ` +
      `${MOST_REPLACEMENTS} replacements. Relative paths start in the workspace, or in ` +
      '`checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: false,

    async invoke(raw, { workspace, signal }) {
      const { base, expected, replacements, output, preview, checkout } = input.parse(raw);
      const session = await sessionPlace(
        workspace,
        [
          ...[checkout, base, output],
          typeof expected === 'string' ? expected : undefined,
          ...replacements.map(({ file }) => file),
        ],
        { writes: true },
      );
      const home = checkout === undefined ? session : placeOf(checkout, session);
      // > `resolve` drops a slash at the end, behind which a link would be followed.
      const target = { name: output, folder: path.resolve(resolved(output, home)) };
      await checkNew(target);
      const folder = path.resolve(resolved(base, home));
      const found = await stat(folder).catch((error: unknown) => {
        const code = codeOf(error);
        throw new Refusal(
          code === 'ENOENT' || code === 'ENOTDIR'
            ? `There is no folder at ${base}. Nothing was written.`
            : `${base} cannot be read (${code}). Nothing was written.`,
        );
      });
      if (!found.isDirectory()) throw new Refusal(`${base} is not a folder. Nothing was written.`);
      if (await liesInside(target.folder, folder))
        throw new Refusal(
          `${output} lies inside ${base}, which must stay as it is. Give a folder outside of it. ` +
            'Nothing was written.',
        );

      const rows = typeof expected === 'string' ? await readList(expected, home) : expected;
      // > The tool writes its own manifest, so that of an older set is no file of the new one.
      const entries = rows.filter(({ name }) => name !== MANIFEST);
      if (entries.length > limits.files)
        throw new Refusal(
          `Nothing was written. expected lists ${files_(entries.length)}. ` +
            `image_replace_set takes up to ${count(limits.files)}.`,
        );
      const { set, tree } = await plan(
        { base, folder, entries, replacements, home },
        limits,
        signal,
      );

      const isManifestListed = entries.length < rows.length;
      const replaced = set.filter((file) => file.replaced).length;
      const counts = `${count(replaced)} replaced, ${count(set.length - replaced)} kept`;
      // > At least one file is replaced, so a set of one file has only that one.
      const inBase =
        set.length === 1
          ? 'the one file of the set, which is replaced, was in base with the SHA-256 that ' +
            '`expected` gives'
          : `all ${files_(set.length)} of the set were in base with the SHA-256 that ` +
            '`expected` gives, also those that are replaced';
      const checks =
        `Checked: ${inBase}. Each replacement had its SHA-256, and each one for a name with a ${COMPARED} ` +
        'suffix begins as that format does.';
      if (preview)
        return [
          `Preview: a set of ${files_(set.length)} can be written to ${output}: ${counts}. ` +
            'Nothing was written.',
          checks,
          ...detailsOf(set, tree, isManifestListed),
        ].join('\n');

      const root = path.resolve(hostPath(home));
      const manifest = manifestOf(set, (file) => nameInManifest(file, target.folder, root));
      await checked?.();
      await writeNewFolder(
        target,
        [
          ...set.map(({ name, from, shown, sha256 }): NewFile => {
            return { name, copy: { path: from, shown, sha256 } };
          }),
          { name: MANIFEST, bytes: manifest },
        ],
        signal,
      );
      const where =
        output.startsWith('/') && target.folder.startsWith('\\\\')
          ? ` (on Windows ${target.folder})`
          : '';
      const readBack =
        set.length === 1 ? 'the file of the set' : `each of the ${files_(set.length)} of the set`;
      return [
        `Wrote ${files_(set.length)} and ${MANIFEST} to the new folder ${output}${where}: ` +
          `${counts}. base and the replacements were only read.`,
        checks,
        `Read back after writing: ${readBack} has the SHA-256 in ${MANIFEST}, so nothing needs ` +
          'to be verified again.',
        `Each entry of \`files\` in ${MANIFEST} has \`file\`, \`sha256\` and \`decision\` (kept or ` +
          'replaced), and a replaced one also `base_sha256` and `source`.',
        ...detailsOf(set, tree, isManifestListed),
      ].join('\n');
    },
  };
}
