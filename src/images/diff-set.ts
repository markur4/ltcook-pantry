/**
 * The `image_diff_set` tool. It compares many pairs of images, each with its own allowed region, and
 * says which pairs changed outside it and which could not be checked. The files are read here, and
 * the Python worker compares the pixels as it does for `image_diff`.
 */
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { placeOf } from '../files/parts.js';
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
import { MOST_ENTRIES, walkFolder } from './folder.js';
import type { ImageWorker, InputImage } from './worker.js';

const MOST_PAIRS = 500;
const MOST_KEY = 300;
/** After this time no further batch starts, and the pairs that are left count as unchecked. */
const MOST_SECONDS = 240;
/** The lines about single pairs may have so many characters in one answer. */
const MOST_CHARACTERS = 16_000;
/** So many names stand in a note, and a name in it or a path in a reason has at most so many characters. */
const MOST_NAMED = 10;
const MOST_NAME = 200;

const input = z.strictObject({
  pairs: z
    .array(
      z.strictObject({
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
      }),
    )
    .min(1)
    .max(MOST_PAIRS)
    .describe(
      `The pairs to check, 1 to ${MOST_PAIRS}. A pair without an allowed region must not have ` +
        'changed at all.',
    ),
  beforeFolder: path_
    .optional()
    .describe('Folder in which `before` starts. A pair may then leave `before` out.'),
  afterFolder: path_
    .optional()
    .describe('Folder in which `after` starts. A pair may then leave `after` out.'),
  maskFolder: path_.optional().describe('Folder in which `allowedMask` starts.'),
  cursor: z
    .string()
    .regex(/^[1-9][0-9]{0,3}-[0-9a-f]{12}$/, 'A cursor comes from an earlier answer.')
    .optional()
    .describe('The mark of the next part of a long answer. Repeat the other inputs with it.'),
  checkout: checkoutField,
});

type Request = z.output<typeof input>;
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

/** So many pairs were not reached, and why. */
interface Stop {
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

/**
 * The pairs with the path of every file. No file is opened.
 * @throws A `Refusal` for a key that two pairs share, a pair with two regions, and one whose image
 * is not named.
 */
function pairsOf(request: Request, home: Place): Pair[] {
  const named = (role: Role, name: string, folder: string | undefined): Named => {
    if (folder === undefined) return { role, shown: name, path: resolved(name, home) };
    return {
      role,
      shown: isAbsolute(name) ? name : `${folder.replace(/(?<=.)[\\/]+$/, '')}/${name}`,
      path: resolved(name, placeOf(folder, home)),
    };
  };
  const seen = new Set<string>();
  return request.pairs.map(({ key, before, after, allowedBox, allowedMask }) => {
    // > The same accented name can be stored in two ways, and a reader sees no difference.
    const normal = key.normalize('NFC');
    const shown = shortened(key);
    if (seen.has(normal))
      throw new Refusal(`Two pairs have the key ${shown}. Give each pair a key of its own.`);
    seen.add(normal);
    if (allowedBox && allowedMask !== undefined)
      throw new Refusal(`${shown} has an allowedBox and an allowedMask. Give at most one of them.`);
    const sides = (['before', 'after'] as const).map((role) => {
      const folder = request[`${role}Folder`];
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
        ...(allowedMask === undefined ? [] : [named('mask', allowedMask, request.maskFolder)]),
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
 * Compares the pairs in order. The files of a pair always go to the worker together, and a file that
 * several pairs of a batch name goes there once.
 * @returns One outcome for each pair, and what kept the call from reaching the others.
 * @throws A `Refusal` when the worker cannot start before any pair was compared, and the abort.
 */
async function compared(
  worker: Pick<ImageWorker, 'run'>,
  pairs: Pair[],
  limits: DiffSetLimits,
  seconds: number,
  signal: AbortSignal,
): Promise<{ outcomes: Outcome[]; stops: Stop[] }> {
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

  const outcomes: Outcome[] = [];
  const stops: Stop[] = [];
  const leave = (indexes: number[], reason: string) => {
    for (const index of indexes) outcomes[index] = { problem: `Not reached, because ${reason}` };
    stops.push({ pairs: indexes.length, reason });
  };

  const pending: number[] = [];
  const beyond: number[] = [];
  const taken = new Set<string>();
  let total = 0;
  for (const [index, pair] of pairs.entries()) {
    const [before, after] = pair.files;
    const failed = pair.files.flatMap((file) => {
      const size = sizes.get(file.path)!;
      return typeof size === 'number' ? [] : [about(file, reasonOf(size))];
    });
    if (failed.length > 0) outcomes[index] = { problem: failed.join(' ') };
    // > A file always equals itself, so such a pair would pass without a check.
    else if (before!.path === after!.path)
      outcomes[index] = {
        problem: `before and after are the same file, ${shortened(before!.shown)}.`,
      };
    else if (added(pair) > limits.call)
      outcomes[index] = {
        problem: `Its files have more than ${mebibytes(limits.call)} together.`,
      };
    else if (beyond.length > 0 || total + added(pair, taken) > limits.total) beyond.push(index);
    else {
      total += added(pair, taken);
      for (const file of pair.files) taken.add(file.path);
      pending.push(index);
    }
  }
  if (beyond.length > 0) leave(beyond, `one call reads up to ${mebibytes(limits.total)}.`);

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
      leave(
        pending.slice(next),
        `one call takes up to ${seconds / 60} minutes.${lastProblem && ` ${lastProblem}`}`,
      );
      break;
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
        leave(pending.slice(next), `the image worker could not start again. ${lastProblem}`);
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
        leave(
          pending.slice(next),
          `the image worker failed for the first ${failures} pairs. ${lastProblem}`,
        );
        break;
      }
    }
  }
  return { outcomes, stops };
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
function notesOf(pairs: Pair[], outcomes: Outcome[]): string[] {
  const kinds = { mode: [] as string[], turned: [] as string[], frames: [] as string[] };
  for (const [index, { result }] of outcomes.entries()) {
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
  { beforeFolder, afterFolder, maskFolder }: Request,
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

/** The first line: every pair is in one of its counts. */
function summaryOf(requested: number, checked: number, stray: number): string {
  const unchecked = requested - checked;
  const counts =
    `${plural(requested, 'pair')} requested, ${count(checked)} checked, ` +
    `${count(stray)} with changes outside the allowed region, ${count(unchecked)} unchecked.`;
  if (stray > 0 || unchecked > 0) return counts;
  return `${counts} All pairs were checked, and none changed outside its allowed region.`;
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
      'Checks many before/after pairs of images in one call, pixel for pixel, and answers which ' +
      'ones changed outside their allowed region and which could not be checked. The first line ' +
      'counts all pairs that you asked for, so none is skipped unnoticed. Then follow the pairs ' +
      'with changes outside, each with the number and the bounds of those pixels, and the ' +
      'unchecked ones with the reason. Pairs that are fine are only counted. Use it after an edit ' +
      'of a whole set, such as a new price on every card, in place of a script with PIL or NumPy ' +
      'or one `image_diff` for each pair. Each pair has a `key` and its own `allowedBox`, ' +
      '`[left, top, right, bottom]` with right and bottom exclusive, or `allowedMask`, a grayscale ' +
      'image with 255 where changes are allowed and 0 elsewhere. Without a region, the pair must ' +
      'not have changed at all. With `beforeFolder` and `afterFolder`, a pair needs no paths: ' +
      '`{"key": "north/a.png", "allowedBox": [2, 2, 6, 6]}` compares that file in both folders, ' +
      'and the answer also counts the images there that no pair names. One changed level in one ' +
      'channel counts, alpha included. A missing or damaged file, another size and a wrong mask or ' +
      'box leave only their own pair unchecked. For a single pair, a threshold, a heatmap or error ' +
      'measures use `image_diff`, and to look at the pictures `image_compare_set`. It reads PNG, ' +
      'JPEG, WebP, GIF, BMP and TIFF with 8 bits per channel, and changes no file. Limits: ' +
      `${MOST_PAIRS} pairs, ${mebibytes(limits.file)} per file, ${mebibytes(limits.call)} per pair, ` +
      `${mebibytes(limits.total)} and ${seconds / 60} minutes per call. Relative paths start in ` +
      'the workspace, or in `checkout`.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      const { beforeFolder, afterFolder, maskFolder, cursor, checkout } = request;
      const session = await sessionPlace(workspace, [
        ...[checkout, beforeFolder, afterFolder, maskFolder],
        ...request.pairs.flatMap(({ before, after, allowedMask }) => [before, after, allowedMask]),
      ]);
      const home = checkout === undefined ? session : placeOf(checkout, session);
      const pairs = pairsOf(request, home);
      const { outcomes, stops } = await compared(worker, pairs, limits, seconds, signal);

      const stray: string[] = [];
      const unchecked: string[] = [];
      let unchanged = 0;
      let inside = 0;
      for (const [index, pair] of pairs.entries()) {
        const { result, problem } = outcomes[index]!;
        if (!result) unchecked.push(`- ${oneLine(pair.key)}: ${problem}`);
        else if (strayOf(result) > 0) stray.push(strayLine(pair, result));
        else if (result.summary.changed_pixels > 0) inside++;
        else unchanged++;
      }
      const lines = [
        summaryOf(pairs.length, pairs.length - unchecked.length, stray.length),
        ...(inside + unchanged > 0
          ? [
              `Without a change outside: ${count(inside)} changed only inside the allowed region, ` +
                `and ${count(unchanged)} did not change at all.`,
            ]
          : []),
      ];

      // > The whole result decides the mark, so that no part of one answer is joined to another.
      const mark = createHash('sha256')
        .update(JSON.stringify([pairs, outcomes]))
        .digest('hex')
        .slice(0, 12);
      const [first, seen] = cursor?.split('-') ?? ['0', mark];
      const start = Number(first);
      const exceptions = [...stray, ...unchecked];
      if (seen !== mark || start > Math.max(0, exceptions.length - 1))
        throw new Refusal(
          'The images, the inputs or the result have changed since the answer with this cursor. ' +
            'Call again without `cursor`.',
        );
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
      for (const { pairs: left, reason } of stops)
        lines.push(`${plural(left, 'pair was', 'pairs were')} not reached, because ${reason}`);
      if (stops.length > 0) lines.push('Call again with only the pairs that were not reached.');
      if (cursor === undefined) {
        lines.push(...(await unnamedOf(request, pairs, home, entries, signal)));
        lines.push(...notesOf(pairs, outcomes));
      }
      if (end < exceptions.length)
        lines.push(
          `${plural(exceptions.length - end, 'more line')} of this list. Call again with the same ` +
            `inputs and \`cursor: "${end}-${mark}"\`, which checks the pairs once more.`,
        );
      return lines.join('\n');
    },
  };
}
