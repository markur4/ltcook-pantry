/**
 * The `image_diff_set` tool. It compares many pairs of images, each with its own allowed region, and
 * says which pairs changed outside it and which could not be checked. The files are read here, and
 * the Python worker compares the pixels as it does for `image_diff`.
 */
import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { visit } from 'jsonc-parser';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
import { asText, DiskFile, MEGABYTE } from '../files/source.js';
import type { Place } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { Refusal, type Tool } from '../tools/tool.js';
import {
  AT_ONCE,
  contentOf,
  hashOf,
  MOST_FAILURES,
  MOST_TOTAL_BYTES,
  sizeOf,
  type Failure,
} from './batches.js';
import type { DiffResult } from './diff.js';
import {
  bounds,
  checkoutField,
  count,
  MOST_CALL_BYTES,
  MOST_FILE_BYTES,
  mebibytes,
  oneLine,
  path_,
  pixels,
  resolved,
  type ImageLimits,
} from './files.js';
import { isSameFile, MOST_ENTRIES, walkFolder } from './folder.js';
import type { ImageWorker, InputImage } from './worker.js';

const MOST_PAIRS = 500;
const MOST_KEY = 300;
/** A list of so many pairs stays far below this. */
const MOST_LIST_BYTES = 8 * MEGABYTE;
/** After this time no further batch starts, and the pairs that are left count as unchecked. */
const MOST_SECONDS = 240;
/** The lines about single pairs may have so many characters in one answer. */
const MOST_CHARACTERS = 16_000;
/** So many names stand in a note, and a name in it or a path in a reason has at most so many characters. */
const MOST_NAMED = 10;
const MOST_NAME = 200;

const row = z.strictObject({
  key: z
    .string()
    .min(1)
    .max(MOST_KEY)
    .describe(
      'The name of the pair in the answer. Each pair has its own. It is also the path of ' +
        'an image that the pair does not name, below `beforeFolder` or `afterFolder`.',
    ),
  before: path_.optional().describe('Path of the image before the edit.'),
  after: path_.optional().describe('Path of the image after the edit.'),
  // > The worker refuses a box outside its image, for this pair alone.
  allowedBox: z
    .array(z.int())
    .length(4)
    .optional()
    .describe(
      'Where changes are allowed: `[left, top, right, bottom]` in pixels, right and bottom ' +
        'exclusive. Not together with `allowedMask`.',
    ),
  allowedMask: path_
    .optional()
    .describe(
      'Path of a grayscale image of the same size, with 255 where changes are allowed and ' +
        '0 elsewhere. Not together with `allowedBox`.',
    ),
});
const rows = z.array(row).min(1).max(MOST_PAIRS);

const input = z.strictObject({
  pairs: z
    .union([path_, rows])
    .describe(
      `The pairs to check, 1 to ${MOST_PAIRS}, or the path of a JSON file that lists them. The file ` +
        'holds such a list, or an object that maps each key to its region: a box, the path of a ' +
        'mask, `null` when nothing may have changed, or an object with the other fields of a pair. ' +
        'Paths in the file start where those of a typed pair do, and not at the folder of the ' +
        'file. A pair without an allowed region must not have changed at all.',
    ),
  beforeFolder: path_
    .optional()
    .describe('Folder in which `before` starts. A pair may then leave `before` out.'),
  afterFolder: path_
    .optional()
    .describe('Folder in which `after` starts. A pair may then leave `after` out.'),
  maskFolder: path_.optional().describe('Folder in which `allowedMask` starts.'),
  from: z
    .string()
    .min(1)
    .max(MOST_KEY)
    .optional()
    .describe(
      'The key of the first pair to check. The pairs before it are left out. An answer that did ' +
        'not reach all pairs names it. Leave it out when the list of pairs changed since then.',
    ),
  cursor: z
    .string()
    .regex(
      /^[1-9][0-9]{0,3}-[1-9][0-9]{0,2}-[0-9a-f]{12}$/,
      'A cursor comes from an earlier answer.',
    )
    .optional()
    .describe('The mark of the next part of a long answer. Repeat the other inputs with it.'),
  checkout: checkoutField,
});

/** The same with typed pairs only, because a union does not say which pair is wrong. */
const typedInput = input.extend({ pairs: rows });

type Row = z.output<typeof row>;
type Folders = Pick<z.output<typeof input>, 'beforeFolder' | 'afterFolder' | 'maskFolder'>;
type Role = 'before' | 'after' | 'mask';

/** One image of a pair, by what the answer calls it and by the path under which it is read. */
interface Named {
  role: Role;
  shown: string;
  path: string;
}

interface Pair {
  key: string;
  /** Before, after and, when there is one, the mask. */
  files: Named[];
  box?: number[];
}

/** What the worker's `diff_set` operation says about a pair that it cannot compare. */
interface PairProblem {
  problem: string;
  /** Which image of the pair it is about. */
  image?: number;
}

/** What became of a pair, with the SHA-256 of each file that was read for it. */
type Outcome = { hashes?: string[] } & (
  { problem: string; result?: undefined } | { problem?: undefined; result: DiffResult }
);

/** The pairs that were not reached. All of them stand from the first one on. */
interface Stop {
  first: number;
  pairs: number;
  reason: string;
}

export interface DiffSetLimits extends ImageLimits {
  /** Bytes of all files of one call. */
  total: number;
}

const plural = (number: number, one: string, many = `${one}s`) =>
  `${count(number)} ${number === 1 ? one : many}`;

/** The end of a path tells more than its middle, so a name that is too long loses the middle. */
function shortened(name: string): string {
  const line = oneLine(name);
  if (line.length <= MOST_NAME) return line;
  const half = Math.floor((MOST_NAME - 3) / 2);
  return `${line.slice(0, half)}...${line.slice(-half)}`;
}

const someOf = (names: string[]) => {
  const left = names.length - MOST_NAMED;
  const shown = names.slice(0, MOST_NAMED).map(shortened).join(', ');
  return `${shown}${left > 0 ? ` and ${count(left)} more` : ''}`;
};

const isAbsolute = (name: string) => /^(?:[a-z]:)?[\\/]/i.test(name);

const badList = (file: string, problem: string) =>
  new Refusal(
    `No image was read. ${shortened(file)} ${problem} A file for \`pairs\` holds a list of pairs, ` +
      'or an object that maps each key to a box, to the path of a mask, to null when nothing may ' +
      'have changed, or to an object with before, after, allowedBox or allowedMask.',
  );

/**
 * The names of the outermost object in the order of the text. `JSON.parse` puts numbers first.
 * @throws A `Refusal` for a name that an object has twice, of which `JSON.parse` keeps the last one.
 */
function namesIn(file: string, text: string): string[] {
  const open: Set<string>[] = [];
  let outermost: Set<string> | undefined;
  visit(text, {
    onObjectBegin: () => {
      open.push(new Set());
      outermost ??= open[0];
    },
    onObjectProperty: (name, _offset, _length, line) => {
      const names = open.at(-1)!;
      if (names.has(name))
        throw badList(file, `has ${shortened(name)} twice, again in line ${count(line + 1)}.`);
      names.add(name);
    },
    onObjectEnd: () => void open.pop(),
  });
  return [...(outermost ?? [])];
}

/** One pair of a file. @param where What a refusal calls it. */
function rowIn(file: string, where: string, value: unknown): Row {
  const read = row.safeParse(value);
  if (read.success) return read.data;
  const { path: field, message } = read.error.issues[0]!;
  const at = field.length > 0 ? `, field ${field.join('.')}` : '';
  throw badList(file, `has a wrong pair, ${where}${at}: ${shortened(message)}.`);
}

/** The fields of a pair that a file gives for a key. */
function regionIn(file: string, key: string, value: unknown): object {
  if (value === null) return {};
  if (typeof value === 'string') return { allowedMask: value };
  if (Array.isArray(value)) return { allowedBox: value };
  const wrong = (problem: string) =>
    badList(file, `has a wrong pair, ${shortened(key)}: ${problem}`);
  if (typeof value !== 'object') throw wrong('its value is no region.');
  const fields = Object.keys(value);
  if (fields.length === 0)
    throw wrong('its value is an empty object. Only null says that nothing may have changed.');
  if (fields.includes('key')) throw wrong('its value has a key of its own.');
  return value;
}

/**
 * The pairs that a file lists, in its order.
 * @throws A `Refusal` for a file that cannot be read, and for anything in it that is not a pair.
 */
async function readPairs(file: string, home: Place): Promise<Row[]> {
  const source = new DiskFile(file, resolved(file, home));
  if ((await source.size()) > MOST_LIST_BYTES)
    throw badList(file, `is larger than ${mebibytes(MOST_LIST_BYTES)}.`);
  const { bytes } = await source.bytes(MOST_LIST_BYTES);
  const text = asText(file, bytes)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  let data: unknown;
  let names: string[];
  try {
    data = JSON.parse(text);
    names = namesIn(file, text);
  } catch (error) {
    // > A value that is nested very deeply ends the parser too, and no pair has one.
    throw error instanceof Refusal ? error : badList(file, 'is not valid JSON.');
  }
  if (typeof data !== 'object' || data === null) throw badList(file, 'holds no pairs.');
  const values: unknown[] = Array.isArray(data) ? data : names;
  if (values.length === 0) throw badList(file, 'lists no pairs.');
  if (values.length > MOST_PAIRS)
    throw badList(file, `lists ${count(values.length)} pairs, above the limit of ${MOST_PAIRS}.`);
  if (!Array.isArray(data)) {
    const regions = data as Record<string, unknown>;
    return names.map((key) =>
      rowIn(file, shortened(key), { ...regionIn(file, key, regions[key]), key }),
    );
  }
  return values.map((value, index) => {
    const key = (value as { key?: unknown } | null)?.key;
    const name = typeof key === 'string' ? ` (${shortened(key)})` : '';
    return rowIn(file, `number ${count(index + 1)}${name}`, value);
  });
}

/**
 * The pairs with the path of every file. No file is opened.
 * @throws A `Refusal` for a key that two pairs share, a pair with two regions, and one whose image
 * is not named.
 */
function pairsOf(rows: Row[], folders: Folders, home: Place): Pair[] {
  const named = (role: Role, name: string, folder: string | undefined): Named => {
    if (folder === undefined) return { role, shown: name, path: resolved(name, home) };
    return {
      role,
      shown: isAbsolute(name) ? name : `${folder.replace(/(?<=.)[\\/]+$/, '')}/${name}`,
      path: resolved(name, placeOf(folder, home)),
    };
  };
  const seen = new Set<string>();
  return rows.map(({ key, before, after, allowedBox, allowedMask }) => {
    // > The same accented name can be stored in two ways, and a reader sees no difference.
    const normal = key.normalize('NFC');
    const shown = shortened(key);
    if (seen.has(normal))
      throw new Refusal(`Two pairs have the key ${shown}. Give each pair a key of its own.`);
    seen.add(normal);
    if (allowedBox && allowedMask !== undefined)
      throw new Refusal(`${shown} has an allowedBox and an allowedMask. Give at most one of them.`);
    const sides = (['before', 'after'] as const).map((role) => {
      const folder = folders[`${role}Folder`];
      const name = { before, after }[role] ?? (folder === undefined ? undefined : key);
      if (name === undefined)
        throw new Refusal(
          `${shown} names no ${role} image. Give \`${role}\` or \`${role}Folder\`.`,
        );
      return named(role, name, folder);
    });
    return {
      key,
      files: [
        ...sides,
        ...(allowedMask === undefined ? [] : [named('mask', allowedMask, folders.maskFolder)]),
      ],
      ...(allowedBox && { box: allowedBox }),
    };
  });
}

const about = ({ role, shown }: Named, problem: string) =>
  `${role} (${shortened(shown)}): ${problem}`;
const reasonOf = ({ isMissing, problem }: Failure) =>
  isMissing ? 'There is no file at this path.' : problem;

/** Says that no pair of a batch could be read, so that the worker is not started for nothing. */
class NothingRead extends Error {}

/** Runs `work` for every item, so many at once. macOS allows few open files. */
async function each<Item>(
  items: Item[],
  work: (item: Item) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  for (let start = 0; start < items.length; start += AT_ONCE) {
    signal.throwIfAborted();
    await Promise.all(items.slice(start, start + AT_ONCE).map(work));
  }
}

/**
 * Whether two paths lead to one file: through a link, in another case or as a hard link. Such a pair
 * would pass without a check, because a file always equals itself.
 */
async function areOne(one: string, other: string): Promise<boolean> {
  if (await isSameFile(one, [other])) return true;
  const [a, b] = await Promise.all(
    [one, other].map((each) => stat(each, { bigint: true }).catch(() => undefined)),
  );
  // > Some shares give no number for a file, and then only the path tells.
  return a !== undefined && b !== undefined && a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
}

/**
 * Compares the pairs in order. The files of a pair always go to the worker together, and a file that
 * several pairs of a batch name goes there once.
 * @param reach Only so many pairs are taken, for a further part of an answer that reached no more.
 * @returns One outcome for each pair that was reached or whose files could not be used, and what kept
 * the call from reaching the others.
 * @throws A `Refusal` when the worker cannot start before any pair was compared, and the abort.
 */
async function compared(
  worker: Pick<ImageWorker, 'run'>,
  pairs: Pair[],
  limits: DiffSetLimits,
  { seconds, reach }: { seconds: number; reach: number },
  signal: AbortSignal,
): Promise<{ outcomes: (Outcome | undefined)[]; stop?: Stop }> {
  const until = Date.now() + seconds * 1_000;
  const sizes = new Map<string, number | Failure>();
  await each(
    [...new Set(pairs.flatMap(({ files }) => files.map((file) => file.path)))],
    async (key) => void sizes.set(key, await sizeOf({ shown: key, key }, limits.file)),
    signal,
  );
  /** The bytes that a pair adds to what is there already. */
  const added = ({ files }: Pair, there: ReadonlySet<string> = new Set()) =>
    [...new Set(files.map((file) => file.path))]
      .filter((key) => !there.has(key))
      .reduce((sum, key) => sum + (sizes.get(key) as number), 0);

  const areSame = new Set<Pair>();
  await each(
    pairs,
    async (pair) => {
      const [before, after] = pair.files;
      if (await areOne(before!.path, after!.path)) areSame.add(pair);
    },
    signal,
  );

  const outcomes: (Outcome | undefined)[] = pairs.map(() => undefined);
  const pending: number[] = [];
  const beyond: number[] = [];
  const taken = new Set<string>();
  let total = 0;
  for (const [index, pair] of pairs.entries()) {
    const failed = pair.files.flatMap((file) => {
      const size = sizes.get(file.path)!;
      return typeof size === 'number' ? [] : [about(file, reasonOf(size))];
    });
    if (failed.length > 0) outcomes[index] = { problem: failed.join(' ') };
    else if (areSame.has(pair)) {
      const [before, after] = pair.files.map(({ role, shown }) => `${role} (${shortened(shown)})`);
      outcomes[index] = { problem: `${before} and ${after} are the same file.` };
    } else if (added(pair) > limits.call)
      outcomes[index] = {
        problem: `Its files have more than ${mebibytes(limits.call)} together.`,
      };
    // > The first pair is always taken, so that every call moves on.
    else if (
      index >= reach ||
      beyond.length > 0 ||
      (pending.length > 0 && total + added(pair, taken) > limits.total)
    )
      beyond.push(index);
    else {
      total += added(pair, taken);
      for (const file of pair.files) taken.add(file.path);
      pending.push(index);
    }
  }
  let reason =
    beyond[0] !== undefined && beyond[0] >= reach
      ? 'the first part of this answer did not reach them either.'
      : `one call reads up to ${mebibytes(limits.total)}.`;

  /** How many pairs the next batch may hold. It shrinks to what the worker manages. */
  let cap = pending.length;
  let next = 0;
  let failures = 0;
  let hasAnswered = false;
  let lastProblem = '';

  /** The next pairs that fit into one batch. */
  const batch = (): number[] => {
    const there = new Set<string>();
    let bytes = 0;
    let end = next;
    while (end < pending.length && end - next < cap) {
      const pair = pairs[pending[end]!]!;
      bytes += added(pair, there);
      if (end > next && bytes > limits.call) break;
      for (const file of pair.files) there.add(file.path);
      end++;
    }
    return pending.slice(next, end);
  };

  /** Reads the files of the pairs. A pair with a file that cannot be read gets its outcome here. */
  const load = async (asked: number[]) => {
    const contents = new Map<string, { bytes: Buffer; hash: string } | Failure>();
    const paths = new Set(asked.flatMap((index) => pairs[index]!.files.map((file) => file.path)));
    await each(
      [...paths],
      async (key) => {
        const content = await contentOf({ key, size: sizes.get(key) as number });
        contents.set(
          key,
          Buffer.isBuffer(content) ? { bytes: content, hash: hashOf(content) } : content,
        );
      },
      signal,
    );
    const images: InputImage[] = [];
    const places = new Map<string, number>();
    const rows: object[] = [];
    const sent: { index: number; hashes: string[] }[] = [];
    for (const index of asked) {
      const { files, box } = pairs[index]!;
      const failed: string[] = [];
      const hashes: string[] = [];
      for (const file of files) {
        const content = contents.get(file.path)!;
        if ('problem' in content) failed.push(about(file, reasonOf(content)));
        else hashes.push(content.hash);
      }
      if (failed.length > 0) {
        outcomes[index] = { problem: failed.join(' ') };
        continue;
      }
      const [before, after, mask] = files.map(({ shown, path: key }) => {
        const place = places.get(key) ?? images.length;
        if (place === images.length) {
          places.set(key, place);
          images.push({ name: shown, bytes: (contents.get(key) as { bytes: Buffer }).bytes });
        }
        return place;
      });
      rows.push({ before, after, mask: mask ?? null, allowedBox: box ?? null });
      sent.push({ index, hashes });
    }
    return { images, rows, sent };
  };

  for (let isFirst = true; next < pending.length; isFirst = false) {
    signal.throwIfAborted();
    if (!isFirst && Date.now() >= until) {
      if (next > 0) {
        reason = `the time of one call was over.${lastProblem && ` ${lastProblem}`}`;
        break;
      }
      // > One pair is settled in any case, so that a call from the next one on moves on.
      cap = 1;
    }
    const asked = batch();
    let sent: Awaited<ReturnType<typeof load>>['sent'] = [];
    let hasStarted = false;
    // > The worker takes the options after the read, which finds out what can be sent.
    const options: { rows: object[] } = { rows: [] };
    try {
      const { result } = await worker.run<{ rows: (DiffResult | PairProblem)[] }>(
        'diff_set',
        options,
        // > The bytes are read only now, so that a call that waits for its turn holds none.
        async () => {
          hasStarted = true;
          const loaded = await load(asked);
          ({ rows: options.rows, sent } = loaded);
          pending.splice(next, asked.length, ...sent.map(({ index }) => index));
          if (sent.length === 0) throw new NothingRead();
          return loaded.images;
        },
        signal,
      );
      const entries = result.rows.slice(0, sent.length);
      if (entries.length === 0) throw new Refusal('The image worker compared no pair.');
      for (const [at, entry] of entries.entries()) {
        const { index, hashes } = sent[at]!;
        if (!('problem' in entry)) {
          outcomes[index] = { result: entry, hashes };
          continue;
        }
        const file = entry.image === undefined ? undefined : pairs[index]!.files[entry.image];
        outcomes[index] = { problem: file ? about(file, entry.problem) : entry.problem, hashes };
      }
      next += entries.length;
      hasAnswered = true;
      cap = entries.length < sent.length ? entries.length : cap + Math.ceil(cap / 4);
    } catch (error) {
      if (error instanceof NothingRead) continue;
      if (signal.aborted || !(error instanceof Refusal)) throw error;
      lastProblem = error.message;
      if (!hasStarted) {
        // > What was found so far must reach the agent, also when the worker is not free again.
        if (!hasAnswered) throw error;
        reason = `the image worker could not start again. ${lastProblem}`;
        break;
      }
      // > One pair can take the whole worker down. Smaller batches find out which one it is.
      if (sent.length > 1) {
        cap = Math.floor(sent.length / 2);
        continue;
      }
      const { index, hashes } = sent[0]!;
      outcomes[index] = { problem: lastProblem, hashes };
      next++;
      cap = 1;
      if (!hasAnswered && ++failures >= MOST_FAILURES) {
        reason = `the image worker failed for the first ${failures} pairs. ${lastProblem}`;
        break;
      }
    }
  }
  const left = [...pending.slice(next), ...beyond];
  const [first] = left;
  return { outcomes, ...(first !== undefined && { stop: { first, pairs: left.length, reason } }) };
}

/**
 * Says when masks that are missing would be found from the folder of the list, because lists often
 * write them from there. The tool never looks there by itself: a wrong mask could allow a change.
 * @param all The pairs of the whole list, because `maskFolder` applies to all of them.
 */
async function maskFolderHint(
  list: string,
  all: Pair[],
  home: Place,
  signal: AbortSignal,
): Promise<string[]> {
  const folder = path.dirname(list);
  const below = path.dirname(resolved(list, home));
  const kindOf = (file: string) =>
    stat(file).then(
      (found) => (found.isFile() ? 'file' : 'other'),
      ({ code }: NodeJS.ErrnoException) =>
        code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'other',
    );
  const masks = new Map(
    all
      .flatMap(({ files }) => files)
      .filter(({ role, shown }) => role === 'mask' && !isAbsolute(shown))
      .map((mask) => [mask.path, mask.shown]),
  );
  let found = 0;
  let present = 0;
  await each(
    [...masks],
    async ([file, shown]) => {
      if ((await kindOf(file)) !== 'missing') present++;
      else if ((await kindOf(path.join(below, shown))) === 'file') found++;
    },
    signal,
  );
  if (found === 0) return [];
  return [
    `${plural(found, 'mask is', 'masks are')} missing, but there is a file when the path starts ` +
      `in the folder of the list. ` +
      // > The folder would also replace the masks that were found, and could hide a change.
      (present === 0
        ? `If that is meant, add \`maskFolder: ${oneLine(JSON.stringify(folder))}\`.`
        : `\`maskFolder\` applies to every mask, and ${plural(present, 'other mask', 'other masks')} ` +
          'would then change too. So correct only the paths of the missing masks in the list.'),
  ];
}

/** The changed pixels that a pair must not have. Without a region, that is every changed pixel. */
const strayOf = ({ summary }: DiffResult) =>
  summary.outside_changed_pixels ?? summary.changed_pixels;

/** The line of a pair that changed where it must not. */
function strayLine({ key, files, box }: Pair, result: DiffResult): string {
  const { summary } = result;
  const within = summary.outside_changed_bounds ?? summary.changed_bounds;
  const where = within ? `, within ${bounds(within)}` : '';
  const stray = pixels(strayOf(result));
  const mask = files[2];
  if (!box && !mask) return `- ${oneLine(key)}: ${stray} changed${where}. No change was allowed.`;
  const region = box ? `box ${bounds(box)}` : `mask ${shortened(mask!.shown)}`;
  return (
    `- ${oneLine(key)}: ${stray} outside${where}. ` +
    `${count(summary.inside_changed_pixels ?? 0)} inside the ${region}.`
  );
}

/** What the counts do not show about the pairs that were compared, each kind in one line. */
function notesOf(pairs: Pair[], outcomes: (Outcome | undefined)[]): string[] {
  const kinds = { mode: [] as string[], turned: [] as string[], frames: [] as string[] };
  for (const [index, outcome] of outcomes.entries()) {
    const result = outcome?.result;
    if (!result) continue;
    const { key, files } = pairs[index]!;
    const found = { mode: [] as string[], turned: [] as string[], frames: [] as string[] };
    for (const [at, { mode, oriented, frames }] of result.inputs.entries()) {
      const { role } = files[at]!;
      const used = role === 'mask' ? 'L' : result.summary.mode;
      if (mode !== used) found.mode.push(`${role} ${mode} as ${used}`);
      if (oriented) found.turned.push(role);
      if (frames > 1) found.frames.push(`${role}, 1 of ${count(frames)}`);
    }
    for (const kind of ['mode', 'turned', 'frames'] as const)
      if (found[kind].length > 0) kinds[kind].push(`${key} (${found[kind].join(', ')})`);
  }
  const say = (what: string, some: string[]) =>
    some.length > 0 ? [`${what} in ${plural(some.length, 'pair')}: ${someOf(some)}.`] : [];
  return [
    ...say('Compared in another mode', kinds.mode),
    ...say('Turned upright by the EXIF orientation', kinds.turned),
    ...say('Only the first frame was compared', kinds.frames),
  ];
}

const isBelow = (file: string, root: string) => {
  const way = path.relative(root, file);
  return way !== '' && !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
};

/**
 * Counts the images of the folders that no pair names, so that a forgotten one shows. A folder that
 * cannot be listed is a note too, because the pairs were checked without it.
 */
async function unnamedOf(
  { beforeFolder, afterFolder, maskFolder }: Folders,
  pairs: Pair[],
  home: Place,
  entries: number,
  signal: AbortSignal,
): Promise<string[]> {
  const folders = new Map<string, { shown: string; root: string }>();
  for (const shown of [beforeFolder, afterFolder, maskFolder]) {
    if (shown === undefined) continue;
    const root = resolved(shown, home);
    const real = await realpath(root).catch(() => path.resolve(root));
    if (!folders.has(real)) folders.set(real, { shown, root });
  }
  if (folders.size === 0) return [];
  const named = new Set(pairs.flatMap(({ files }) => files.map((file) => path.resolve(file.path))));
  const counts: string[] = [];
  const problems: string[] = [];
  for (const [real, { shown, root }] of folders) {
    const name = shortened(shown);
    try {
      const found = await walkFolder(root, shown, {
        ...{ recursive: true, exclude: [], suffixes: [], most: entries, signal },
      });
      // > A folder inside this one is counted apart.
      const inner = [...folders.keys()].filter((other) => isBelow(other, real));
      const left = found.images.filter(
        (image) =>
          !named.has(path.resolve(image.key)) &&
          !inner.some((other) => isBelow(path.join(real, image.shown), other)),
      );
      counts.push(
        `${count(left.length)} in ${name}` +
          (left.length > 0 ? ` (${someOf(left.map((image) => image.shown))})` : ''),
      );
      const gaps = [
        ...(found.stopped ? [`it has more than ${count(entries)} entries`] : []),
        ...(found.unread.length > 0
          ? [`${plural(found.unread.length, 'subfolder')} could not be read`]
          : []),
        ...(found.links.length > 0
          ? [
              `${plural(found.links.length, 'link')} in it ${found.links.length === 1 ? 'was' : 'were'} not followed`,
            ]
          : []),
      ];
      if (gaps.length > 0)
        problems.push(`The count for ${name} may be too low: ${gaps.join(', ')}.`);
    } catch (error) {
      if (signal.aborted || !(error instanceof Refusal)) throw error;
      problems.push(`The images in ${name} were not counted. ${shortened(error.message)}`);
    }
  }
  return [
    ...(counts.length > 0 ? [`Images that no pair names: ${counts.join(', ')}.`] : []),
    ...problems,
  ];
}

/** Whether other frames of an image were not compared. */
const isPartial = ({ inputs }: DiffResult) => inputs.slice(0, 2).some(({ frames }) => frames > 1);

/**
 * The first line: every pair is in one of its counts, and what was not compared is said here too.
 * @param counts.partial The pairs of which only the first frame was compared.
 * @param counts.earlier The pairs that `from` left out.
 */
function summaryOf({
  requested,
  checked,
  stray,
  partial,
  earlier,
}: Record<'requested' | 'checked' | 'stray' | 'partial' | 'earlier', number>): string {
  const unchecked = requested - checked;
  const sentences = [
    `${plural(requested, 'pair')} requested, ${count(checked)} checked, ` +
      `${count(stray)} with changes outside the allowed region, ${count(unchecked)} unchecked.`,
  ];
  if (earlier > 0)
    sentences.push(
      `${plural(earlier, 'earlier pair was', 'earlier pairs were')} left out by \`from\` and ${earlier === 1 ? 'is' : 'are'} not in these counts.`,
    );
  if (partial > 0)
    sentences.push(
      `In ${plural(partial, 'pair')} only the first frame was compared, and the other frames are unchecked.`,
    );
  if (stray === 0 && unchecked === 0)
    sentences.push(
      partial > 0
        ? 'Apart from these frames, no pair changed outside its allowed region.'
        : `All ${earlier > 0 ? 'other ' : ''}pairs were checked, and none changed outside its allowed region.`,
    );
  return sentences.join(' ');
}

/** The options are for tests, which shorten the limits. */
export function createImageDiffSetTool({
  worker,
  limits = { file: MOST_FILE_BYTES, call: MOST_CALL_BYTES, total: MOST_TOTAL_BYTES },
  entries = MOST_ENTRIES,
  seconds = MOST_SECONDS,
  characters = MOST_CHARACTERS,
}: {
  worker: Pick<ImageWorker, 'run'>;
  limits?: DiffSetLimits;
  entries?: number;
  seconds?: number;
  characters?: number;
}): Tool {
  return {
    name: 'image_diff_set',
    description:
      'Checks many before/after pairs of images in one call, pixel for pixel, and says which ' +
      'ones changed outside their allowed region and which could not be checked. Use it after an ' +
      'edit of a whole set, such as a new price on every card, in place of a script with PIL or ' +
      'NumPy or one `image_diff` for each pair. When a JSON file holds the regions, name ' +
      'it and copy no row: `{"pairs": "regions.json", "beforeFolder": "old", "afterFolder": ' +
      '"new"}`, for a file such as `{"north/a.png": [2, 2, 6, 6]}` with paths below the folders. ' +
      'Or type pairs with a `key` and an `allowedBox`, `[left, top, right, bottom]` with right and ' +
      'bottom exclusive, or an `allowedMask`, a grayscale image with 255 where changes are allowed ' +
      'and 0 elsewhere. Without a region, nothing may have changed. The first line counts all ' +
      'pairs, so none is skipped. Then come the pairs with changes outside, with the ' +
      'number and bounds of the pixels, and the unchecked ones with the reason. With folders, it counts the ' +
      'images that no pair names. One level in one channel counts, alpha included. A missing or ' +
      'damaged file, ' +
      'another size and a wrong mask or box leave only their pair unchecked. Of an animation ' +
      'only the first frame is compared. For a single pair, a threshold, a heatmap or error ' +
      'measures use `image_diff`, and to look at pictures `image_compare_set`. It reads PNG, ' +
      'JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel, and changes no file. Limits: ' +
      `${MOST_PAIRS} pairs, ${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per pair, ` +
      `${mebibytes(limits.total)} and ${seconds / 60} minutes per call. Relative paths start in ` +
      'the workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const isTyped = Array.isArray((raw as { pairs?: unknown } | null)?.pairs);
      const request = (isTyped ? typedInput : input).parse(raw);
      const { beforeFolder, afterFolder, maskFolder, from, cursor, checkout } = request;
      const folders = { beforeFolder, afterFolder, maskFolder };
      const homeOf = async (names: (string | undefined)[]) => {
        const all = [checkout, beforeFolder, afterFolder, maskFolder, ...names];
        const session = await sessionPlace(workspace, all);
        return checkout === undefined ? session : placeOf(checkout, session);
      };
      const list = typeof request.pairs === 'string' ? request.pairs : undefined;
      const rows =
        typeof request.pairs === 'string'
          ? await readPairs(request.pairs, await homeOf([request.pairs]))
          : request.pairs;
      const home = await homeOf([
        list,
        ...rows.flatMap(({ before, after, allowedMask }) => [before, after, allowedMask]),
      ]);
      const all = pairsOf(rows, folders, home);
      const earlier =
        from === undefined
          ? 0
          : all.findIndex(({ key }) => key.normalize('NFC') === from.normalize('NFC'));
      if (earlier < 0)
        throw new Refusal(`No pair has the key ${shortened(from!)}, which \`from\` names.`);
      const pairs = all.slice(earlier);
      const [first = '0', reach = pairs.length, seen] = cursor?.split('-') ?? [];
      // > A part of an answer that ran out of time takes the same pairs again, and may take longer.
      const isAgain = Number(reach) < pairs.length;
      const { outcomes, stop } = await compared(
        worker,
        pairs,
        limits,
        { seconds: isAgain ? 2 * seconds : seconds, reach: Number(reach) },
        signal,
      );

      const stray: string[] = [];
      const unchecked: string[] = [];
      let unchanged = 0;
      let inside = 0;
      let partial = 0;
      for (const [index, pair] of pairs.entries()) {
        const { result, problem } = outcomes[index] ?? {};
        if (problem !== undefined) unchecked.push(`- ${oneLine(pair.key)}: ${problem}`);
        if (!result) continue;
        if (isPartial(result)) partial++;
        if (strayOf(result) > 0) stray.push(strayLine(pair, result));
        else if (result.summary.changed_pixels > 0) inside++;
        else unchanged++;
      }
      const lines = [
        summaryOf({
          requested: pairs.length,
          checked: inside + unchanged + stray.length,
          stray: stray.length,
          ...{ partial, earlier },
        }),
        ...(list === undefined
          ? []
          : [`The pairs come from ${shortened(list)}, which lists ${count(all.length)}.`]),
        ...(list === undefined || maskFolder !== undefined || unchecked.length === 0
          ? []
          : await maskFolderHint(list, all, home, signal)),
        ...(inside + unchanged > 0
          ? [
              `Without a change outside: ${count(inside)} changed only inside the allowed region, ` +
                `and ${count(unchanged)} did not change at all.`,
            ]
          : []),
        ...(stop
          ? [
              `${plural(stop.pairs, 'pair was', 'pairs were')} not reached and ${stop.pairs === 1 ? 'counts' : 'count'} as unchecked, ` +
                `because ${stop.reason} Call again with the same inputs and ` +
                `\`from: ${oneLine(JSON.stringify(pairs[stop.first]!.key))}\`, without \`cursor\`, to check from there on. If the list of pairs changed since then, leave out \`from\`.`,
            ]
          : []),
      ];

      // > The whole result decides the mark, so that no part of one answer is joined to another.
      const mark = createHash('sha256')
        .update(JSON.stringify([pairs, outcomes]))
        .digest('hex')
        .slice(0, 12);
      const reached = stop?.first ?? pairs.length;
      const start = Number(first);
      const exceptions = [...stray, ...unchecked];
      if (cursor !== undefined && (seen !== mark || start >= exceptions.length)) {
        if (stop && reached < Number(reach))
          throw new Refusal(
            'This call reached fewer pairs than the answer with this cursor, because ' +
              `${stop.reason} Call again with fewer pairs and without \`cursor\`.`,
          );
        throw new Refusal(
          'The images, the inputs or the result have changed since the answer with this cursor. ' +
            'Call again without `cursor`.',
        );
      }
      let end = start;
      let length = 0;
      while (end < exceptions.length) {
        length += exceptions[end]!.length + 1;
        // > One line always fits, so that every part moves on.
        if (end > start && length > characters) break;
        end++;
      }
      const isWhole = start === 0 && end === exceptions.length;
      const section = (title: string, from: number, some: string[]) => {
        const [low, high] = [Math.max(start - from, 0), Math.min(end - from, some.length)];
        if (low >= high) return [];
        const part = isWhole ? '' : `, ${count(low + 1)} to ${count(high)}`;
        return [`${title} (${count(some.length)}${part}):`, ...some.slice(low, high)];
      };
      lines.push(
        ...section('Changed outside the allowed region', 0, stray),
        ...section('Unchecked', stray.length, unchecked),
      );
      if (cursor === undefined) {
        lines.push(...(await unnamedOf(folders, all, home, entries, signal)));
        lines.push(...notesOf(pairs, outcomes));
      }
      if (end < exceptions.length)
        lines.push(
          `${plural(exceptions.length - end, 'more line')} of this list. Call again with the same ` +
            `inputs and \`cursor: "${end}-${reached}-${mark}"\`, which checks the pairs once more.`,
        );
      return lines.join('\n');
    },
  };
}
