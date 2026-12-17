/** The `file_inspect` tool. */
import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod';
import { languageOf, readCode } from '../code/code.js';
import { createRun, hostPath, locate, type Place, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { matchesIn, partsFor, type Searched } from './search.js';
import { readChanges } from './changes.js';
import { aboutCode, FolderReader, notSearched, openText } from './code.js';
import type { InspectFormat } from './inspect/adapters.js';
import type { InspectCsvOptions } from './inspect/csv.js';
import type { InspectOptions, InspectResult } from './inspect/engine.js';
import { inspectResponseBudget } from './inspect/response-budget.js';
import { MAX_INSPECT_SELECTOR_LENGTH, MAX_INSPECT_SELECTORS } from './inspect/selectors.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import { GitReader, type Comparison } from './revision.js';
import { DiskFile, MEGABYTE, Refusal, type FileSource, type Snapshot } from './source.js';

/** A file shorter than this comes back whole, because an overview can be longer than the file. */
const WHOLE = 4_000;
/**
 * Code and plain text under this number of characters comes back whole, about 300 lines of typical
 * code. In real sessions agents read nearly every line of such files, so a list of functions would
 * only cost one more call.
 */
const OPENED = 12_000;
const MAX_WORKERS = 4;
const SMALL_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16_000;
const CURSOR_SPACE = 128;

/** What the parser process may use. A large file gets more, and only one is read at a time. */
const SMALL = { megabytes: 1_024, seconds: 10 };
const LARGE = { megabytes: Math.min(6_144, Math.floor(totalmem() / MEGABYTE / 2)), seconds: 60 };

/**
 * Measured with `evals/file-inspect/measure.ts`. The parsers for YAML, TOML and Markdown need more
 * memory. A JSONL or CSV file near the limit that holds only small values can still run out of it,
 * and the answer then says so.
 */
const LARGEST: Record<InspectFormat, number> = {
  json: 400 * MEGABYTE,
  jsonl: 400 * MEGABYTE,
  csv: 400 * MEGABYTE,
  xml: 100 * MEGABYTE,
  yaml: 20 * MEGABYTE,
  toml: 20 * MEGABYTE,
  markdown: 20 * MEGABYTE,
};
const LARGEST_CODE = 20 * MEGABYTE;
/** A question ranks every part of a file, which takes longer than reading it. */
const LARGEST_QUESTIONED = 2 * MEGABYTE;

/** Data answers with a few values. Code is read to be understood, so it gets more room. */
const TOKENS = 1_000;
const CODE_TOKENS = 4_000;
/** Functions that were asked for by name. Too little room here costs the agent another call. */
const PART_TOKENS = 8_000;
const MOST_NAMES = 30;

/** Several files share this. With the most files, each still gets more than `TOKENS`. */
const SEVERAL_TOKENS = 13_000;
const MOST_FILES = 12;
/** One file can name several parts, such as `menu.py:1-20,70-90`, and each of them is read on its own. */
const MOST_PARTS = 48;
/** No part gets less than this, also when a call asks for a smaller answer. */
const LEAST_TOKENS = 256;
const MOST_TOKENS = 10_000;
/**
 * What changed in Git gets the most, because an agent otherwise opens every changed file. Together with
 * several files it stays below the 25,000 tokens that Claude Code takes from a tool.
 */
const CHANGES_TOKENS = 10_000;
/** A search mostly wants a few places, and one of several files gets less. */
const MATCH_TOKENS = { one: 3_000, several: 2_000 };

const selectors = z
  .array(z.string().min(1).max(MAX_INSPECT_SELECTOR_LENGTH))
  .min(1)
  .max(MAX_INSPECT_SELECTORS);
const line = z.int().min(1);
const path_ = z.string().min(1).max(4_096);
const names = z.array(z.string().trim().min(1).max(200)).min(1).max(MOST_NAMES);
const text = z.string().min(1).max(1_024);
const lines = z.strictObject({ start: line, end: line });

const input = z.strictObject({
  file: z
    .union([path_, z.array(path_).min(1).max(MOST_FILES)])
    .describe(
      `Path of a file or folder, or up to ${MOST_FILES} in a list. Each may name its part: ` +
        '`["src/order.ts:save,load", "src/cli.py:40-80", "docs/guide.md#Setup", "package.json:version", ' +
        '"justfile?retry|sleep"]`. After `?` stands a pattern as for `match`. What Git knows goes into the ' +
        'same list: `main...HEAD`, `HEAD~3..HEAD:src/`, a commit, or `changes` for what is not committed, ' +
        'and `main:src/order.ts:save` for a file as it was there.',
    ),
  checkout: path_
    .optional()
    .describe(
      'Absolute path of another checkout or worktree. Relative paths and the names of Git then belong to it.',
    ),
  names: names
    .optional()
    .describe(
      'Code: all functions, classes or methods to read, in one call, such as `save` or `Order.save`.',
    ),
  around: line.optional().describe('Code: a line, to read the function or class around it.'),
  mode: z
    .enum(['auto', 'structure', 'get', 'select', 'find', 'profile', 'aggregate'])
    .optional()
    .describe(
      'Needed only for `structure` (shape without values), `select` (rows that a filter accepts, ' +
        'with `fields`), `profile` (missing, empty, distinct and common values, numbers) and ' +
        '`aggregate` (count, min, max, sum, mean). Otherwise it follows from the other inputs.',
    ),
  paths: selectors
    .optional()
    .describe(
      'What to read: `jobs.test.steps[0]`, `packages["node_modules/yaml"].version`, ' +
        '`package[name=pydantic].version`, with `*` for every key or item. Each line of JSONL is ' +
        '`$[n]`, each row of CSV `$.rows[n]`. With select and aggregate also a filter, as in ' +
        '`$.items[?(@.price > 10)]`. XML: `/catalog/book[2]/@id`, `/catalog/book[@id="x"]/title`. ' +
        'Folder: globs such as `api/**`, and `!tests/**` leaves out.',
    ),
  match: text
    .optional()
    .describe(
      'Search. Code, documents, other text and folders: a regular expression. Every line that matches comes back, with ' +
        'the whole function or section around it while there is room. With mode `structure`, only ' +
        'declarations. Data: a text in keys, paths and values.',
    ),
  question: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .optional()
    .describe(
      'Code and documents: what you want to know about the named files or folders. Returns the functions ' +
        'and sections that share the most words with it.',
    ),
  fields: selectors
    .optional()
    .describe('The fields of each row for select and profile, such as `name` or `owner.id`.'),
  section: text.optional().describe('Markdown: the heading of the section to read.'),
  lines: lines.optional().describe('Markdown and code: the lines to read.'),
  depth: z.int().min(0).max(6).optional().describe('Levels of an overview. Defaults to 3.'),
  limit: z.int().min(1).max(100).optional().describe('Most entries per answer. Defaults to 20.'),
  maxOutputTokens: z
    .int()
    .min(1)
    // > A refusal would cost the agent a turn, and it only wanted a long answer.
    .transform((tokens) => Math.min(Math.max(tokens, LEAST_TOKENS), MOST_TOKENS))
    .optional()
    .describe(
      'Size of the answer, from 256 to 10000. Defaults to 1000, to 4000 for code and folders, to 8000 for `names`, and to 10000 for what changed in Git. Data stops at about 16 KB.',
    ),
  cursor: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe('From the previous answer, to go on after it. Repeat the other inputs.'),
  options: z
    .strictObject({
      format: z
        .enum(['json', 'jsonl', 'yaml', 'toml', 'xml', 'csv', 'markdown'])
        .optional()
        .describe('For a file whose name does not tell its format.'),
      document: z
        .int()
        .min(0)
        .optional()
        .describe(
          'YAML: which of several documents, from 0. Or start each path with it: `[1].name`.',
        ),
      delimiter: z.enum([',', ';', '\t', '|']).optional().describe('CSV, when not recognized.'),
      header: z.boolean().optional().describe('CSV: whether the first row names the columns.'),
      numericColumns: selectors
        .optional()
        .describe('CSV: columns that a filter compares as numbers.'),
    })
    .optional(),
});

type Input = Omit<z.infer<typeof input>, 'file' | 'question' | 'checkout'> & { file: string };
/** One entry of `file`, with the part that it names. */
type Entry = Partial<Input> & { file: string };

/** What every step of one call needs. */
interface Call {
  /** Where relative paths start. */
  home: Place;
  signal: AbortSignal;
  git: GitReader;
  /** The files that were found in a commit, by the name that the agent gave them. */
  kept: Map<string, FileSource>;
}

/**
 * Agents that have not read the inputs yet call the file as Claude Code's own tools do. Taking
 * that name costs nothing, and a refusal costs them a whole turn.
 */
function withFile(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  if ('file' in raw) {
    // > Some models write a list as a text.
    const isList = typeof raw.file === 'string' && /^\[\s*"/.test(raw.file);
    return isList ? { ...raw, file: listIn(raw.file as string) } : raw;
  }
  const { file_path, path: named, files, ...rest } = raw as Record<string, unknown>;
  return { ...rest, file: file_path ?? files ?? named };
}

function listIn(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Reads what stands after the name of a file: `:save,load`, `#Setup` or `?retry|sleep`. */
function withPart(file: string, mark: string, part: string, name = file): Entry[] {
  if (mark === '?') return [{ file, match: part }];
  if (mark === '#') return [{ file, section: part.replace(/^#*\s*/, '') }];
  return partsOf(file, part, name);
}

/**
 * A part of a data file, such as `version` in `package.json:version`, is one of its paths.
 * @param name The path of the file without a revision.
 */
function partsOf(file: string, part: string, name: string): Entry[] {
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

type WorkerReply = { result: InspectResult } | { diagnostic: { code: string; message: string } };

/** Rejects when the call is aborted, also while it waits for its turn in the queue. */
function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/** The parser lies next to the packaged server. Tests run the same file from the source tree. */
function packagedWorker(): string | undefined {
  return ['./inspect-worker.mjs', '../../plugin/server/inspect-worker.mjs']
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find((file) => existsSync(file));
}

function formatOf(file: string): InspectFormat | undefined {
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

/** The mode that the other inputs ask for. */
function modeOf({ mode, match, section, lines }: Input): NonNullable<InspectOptions['mode']> {
  if (mode) return mode;
  if (match !== undefined) return 'find';
  return section !== undefined || lines ? 'get' : 'auto';
}

function checkInputs(
  { names, around, fields, match, section, lines, options = {} }: Input,
  format: InspectFormat,
) {
  const { delimiter, header, numericColumns, document } = options;
  return (mode: InspectOptions['mode']) => {
    if (names || around !== undefined)
      throw new Refusal('names and around apply only to code. Use paths here.');
    if ((lines || section !== undefined) && format !== 'markdown')
      throw new Refusal('section applies only to Markdown, and lines to Markdown and code.');
    if (format !== 'csv' && (delimiter !== undefined || header !== undefined || numericColumns))
      throw new Refusal('Delimiter, header, and numeric columns apply only to CSV.');
    if (format !== 'yaml' && document !== undefined)
      throw new Refusal('Document selection applies only to YAML.');
    if (fields && mode !== 'select' && mode !== 'profile')
      throw new Refusal('Fields apply to select and profile.');
    if ((mode === 'find') !== (match !== undefined))
      throw new Refusal('Find needs a literal match, and match applies only to find.');
  };
}

/**
 * What is made for data says nothing about code, so the answer names what to use. `limit` and
 * `depth` only ask for less, so they are no reason to refuse.
 */
function checkCodeInputs(
  { mode, paths, fields, section, cursor, options }: Input,
  isFolder: boolean,
) {
  const data = isFolder ? {} : { paths };
  const wrong = Object.entries({ ...data, fields, section, cursor, options })
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  if (mode && ['select', 'profile', 'aggregate'].includes(mode)) wrong.push(`mode ${mode}`);
  if (wrong.length > 0)
    throw new Refusal(
      `${wrong.join(', ')} ${wrong.length > 1 ? 'apply' : 'applies'} only to data and Markdown. ` +
        (isFolder
          ? 'A folder takes match and paths.'
          : 'Code takes names, around, lines and match.'),
    );
}

function placeOf(file: string, home: Place): Place {
  if (/^(?:[a-z]:)?[\\/]/i.test(file)) return locate(file, home);
  const join = home.distro ? path.posix.join : path.join;
  return { ...home, directory: join(home.directory, file) };
}

const sourceOf = (file: string, { home, kept }: Call): FileSource =>
  kept.get(file) ?? new DiskFile(file, hostPath(placeOf(file, home)));

/**
 * Reads `src/order.ts:save` and the like. A file that exists as it is named wins over its parts, and
 * every file wins over what the name means to Git.
 */
async function entriesOf(named: string, call: Call): Promise<Entry[] | Comparison> {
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
    if (file && part && (await exists(file))) return withPart(file, mark, part);
  }
  const found = isDrive ? undefined : await call.git.find(named);
  if (!found) return [{ file: named }];
  if (!('file' in found)) return found;
  const { file: kept, mark, part } = found;
  call.kept.set(kept.file, kept);
  return mark && part ? withPart(kept.file, mark, part, kept.name) : [{ file: kept.file }];
}

/** A file that names its own part does not take the one that is meant for all of them. */
async function withShared(
  { file, ...own }: Entry,
  shared: Omit<Input, 'file'>,
  call: Call,
): Promise<Input> {
  if (Object.keys(own).length === 0) return { ...shared, file };
  const { names: _n, around: _a, lines: _l, section: _s, match: _m, paths, ...rest } = shared;
  // > In a folder, `paths` is no part. It chooses the files for the search.
  const isFiltered = paths !== undefined && (await sourceOf(file, call).isFolder());
  return { ...rest, ...(isFiltered ? { paths } : {}), ...own, file };
}

/** One file takes its own part and the other inputs together, so none is ignored without a word. */
function withRest({ file, ...own }: Entry, request: Omit<Input, 'file'>): Input {
  const twice = Object.keys(own).filter((name) => request[name as keyof typeof request]);
  if (twice.length > 0)
    throw new Refusal(`${file} names its own part already. Leave out ${twice.join(', ')}.`);
  return { ...request, ...own, file };
}

/** With mode `structure`, `match` only chooses declarations. */
const isSearch = ({ match, mode }: Pick<Input, 'match' | 'mode'>) =>
  match !== undefined && mode !== 'structure';

function runWorker(
  node: string,
  worker: string,
  { bytes, size }: Snapshot,
  request: { options: InspectOptions; csv?: InspectCsvOptions },
  signal: AbortSignal,
  mostSeconds: number,
): Promise<WorkerReply> {
  const { megabytes, seconds } = size > SMALL_INPUT_BYTES ? LARGE : SMALL;
  return new Promise((resolve) => {
    const child = execFile(
      node,
      [`--max-old-space-size=${megabytes}`, '--stack_size=1024', worker],
      {
        cwd: path.dirname(worker),
        // > The parser sees none of the user's variables.
        env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
        timeout: Math.min(seconds, mostSeconds) * 1_000,
        maxBuffer: MAX_RESPONSE_BYTES + 512,
        killSignal: 'SIGKILL',
        windowsHide: true,
        signal,
      },
      (error, stdout) => {
        if (!error) {
          try {
            resolve(JSON.parse(stdout) as WorkerReply);
            return;
          } catch {
            // > Treat an incomplete worker response as a bounded failure.
          }
        }
        resolve({
          diagnostic: {
            code: 'parser-unavailable',
            message:
              'The file parser exceeded its time or memory, or could not complete. Search the file with Grep instead.',
          },
        });
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.write(JSON.stringify(request) + '\n');
    child.stdin?.end(bytes);
  });
}

function pageToken(secret: Buffer, scope: string, offset: number): string {
  const signature = createHmac('sha256', secret).update(scope).update(':').update(String(offset));
  return String(offset) + '.' + signature.digest('base64url');
}

function pageOffset(secret: Buffer, scope: string, cursor?: string): number {
  if (cursor === undefined) return 0;
  const match = /^(\d{1,9})\.[\w-]{43}$/.exec(cursor);
  const offset = Number(match?.[1]);
  const expected = match ? pageToken(secret, scope, offset) : '';
  if (
    !match ||
    expected.length !== cursor.length ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(cursor))
  )
    throw new Refusal(
      'The cursor is stale or does not match this file and query. Start again without it.',
    );
  return offset;
}

/** The options are for tests: `seconds` shortens the time that the parser may take. */
export function createFileInspectTool({
  run = createRun(),
  node = process.execPath,
  worker = packagedWorker(),
  seconds = Infinity,
}: { run?: Run; node?: string; worker?: string; seconds?: number } = {}): Tool {
  const secret = randomBytes(32);
  const folders = new FolderReader(run);
  let active = 0;
  let large: Promise<unknown> = Promise.resolve();

  async function explore(request: Input, call: Call, share = Infinity): Promise<object | string> {
    const { signal } = call;
    const { file, options: { format: named, delimiter, header, numericColumns, document } = {} } =
      request;
    const source = sourceOf(file, call);
    const { file: _, maxOutputTokens, ...query } = request;
    const { names, around, match, lines } = query;
    const most = estimateCharacters(
      Math.min(
        maxOutputTokens ??
          (names ? PART_TOKENS : isSearch(request) ? MATCH_TOKENS.one : CODE_TOKENS),
        share,
      ),
    );
    const search = async () => {
      const snapshot = await source.read(LARGEST_CODE);
      const text = new TextDecoder().decode(snapshot.bytes);
      if (text.length === 0) return `${file} is empty.`;
      return matchesIn([{ file, text, code: readCode(file, text) }], match!, most);
    };
    if (await source.isFolder()) {
      if (names || around !== undefined || lines)
        throw new Refusal(
          `${file} is a folder. Name a file to read a part of it, or use code_trace to find where something is declared.`,
        );
      checkCodeInputs(request, true);
      const place = placeOf(file, call.home);
      const about = { folder: file, match, paths: query.paths, most };
      return match !== undefined && isSearch(request)
        ? folders.search(place, { ...about, match }, signal)
        : folders.read(place, about, signal);
    }
    const budgetCharacters = estimateCharacters(Math.min(maxOutputTokens ?? TOKENS, share));
    // > No text under this number of characters has more bytes.
    const bytes = await source.size();
    // > A script without an extension names its language in its first line.
    const start = named || path.extname(source.name) ? '' : await source.start();
    const isCode = !named && Boolean(languageOf(source.name, start));
    const format = named ?? formatOf(source.name);
    const mayBeSmall = !isCode && format !== undefined && bytes < WHOLE * 4;
    if (mayBeSmall && Object.values(query).every((value) => value === undefined)) {
      const { bytes } = await source.read(WHOLE * 4);
      const text = new TextDecoder().decode(bytes);
      if (text.length === 0) return `${file} is empty.`;
      const mayBeWhole = maxOutputTokens === undefined && share >= TOKENS;
      if (text.length < WHOLE && (mayBeWhole || text.length <= budgetCharacters)) return text;
    }
    if (isCode || !format) {
      // > Text with no known language is read by its lines, so parts of code would be ignored.
      const isShape = request.mode === 'structure';
      if (!isCode && (names || around !== undefined || isShape))
        throw new Refusal(
          `${file} has no known format or language, so names, around and structure do not apply. Read it with \`lines\`, or search it with \`match\`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give options.format.`,
        );
      checkCodeInputs(request, false);
      if (match !== undefined && !isShape) {
        if (names || around !== undefined || lines)
          throw new Refusal('match searches the whole file. Leave out names, around and lines.');
        return await search();
      }
      const snapshot = await source.read(LARGEST_CODE);
      const text = new TextDecoder().decode(snapshot.bytes);
      if (text.length === 0) return `${file} is empty.`;
      const isWhole =
        (request.mode ?? 'auto') === 'auto' &&
        [names, around, lines, match].every((value) => value === undefined);
      if (isWhole && text.length < OPENED && text.length < most) return openText(file, text, most);
      if (isCode) {
        const answer = aboutCode(file, text, { names, around, lines, match }, most);
        return isWhole
          ? `${answer}\nRead all the functions you need in one call with \`names\`, such as ["save", "Order.load"].`
          : answer;
      }
      const shown = openText(file, text, most, lines);
      return isWhole
        ? `${shown}\nRead on with \`lines\`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give options.format.`
        : shown;
    }
    if (format === 'markdown' && match !== undefined) {
      const { mode: asked = 'auto', section, paths, cursor } = query;
      if (asked !== 'auto' && asked !== 'find')
        throw new Refusal(`match searches a document by its lines. Leave out mode ${asked}.`);
      checkInputs(request, format)('find');
      const others = { lines, section, paths, cursor };
      const wrong = Object.entries(others).filter(([, value]) => value !== undefined);
      if (wrong.length > 0)
        throw new Refusal(
          `match searches the whole file. Leave out ${wrong.map(([name]) => name).join(', ')}.`,
        );
      return await search();
    }
    const mode = modeOf(request);
    checkInputs(request, format)(mode);
    if (!worker) throw new Error('The packaged file parser is missing.');
    const csv = format === 'csv' ? { delimiter, header } : undefined;
    const limits = { budgetBytes: MAX_RESPONSE_BYTES, budgetCharacters };
    const { paths, section, fields, depth, limit, cursor } = request;
    const options: InspectOptions = {
      ...{ file, format, mode, paths, lines, section, document, fields, match, numericColumns },
      ...{ depth, limit },
      budgetBytes: limits.budgetBytes - CURSOR_SPACE,
      budgetCharacters: limits.budgetCharacters - CURSOR_SPACE,
    };
    const parse = async () => {
      signal.throwIfAborted();
      const snapshot = await source.read(LARGEST[format]);
      const content = createHash('sha256').update(snapshot.bytes).digest('base64url');
      const scope = JSON.stringify([source.key, snapshot.stamp, content, options, csv]);
      const offset = pageOffset(secret, scope, cursor);
      const request = { options: { ...options, offset }, csv };
      const reply = await runWorker(node, worker, snapshot, request, signal, seconds);
      return { reply, scope, stamp: snapshot.stamp };
    };
    let turn: ReturnType<typeof parse>;
    if (bytes > SMALL_INPUT_BYTES) {
      // > Agents call tools in parallel, and several large files at once could fill the memory. A
      // > file is therefore read only once its turn has come.
      turn = large.then(parse);
      large = turn.catch(() => {});
    } else turn = parse();
    // > An aborted call leaves the queue at once, and does not wait for the files before it.
    const { reply, scope, stamp } = await Promise.race([turn, whenAborted(signal)]);
    signal.throwIfAborted();
    if ((await source.stamp()) !== stamp)
      throw new Refusal(`${file} changed while it was read. Try again.`);

    if ('diagnostic' in reply)
      return {
        ...{ file, format, entries: [], queryComplete: false, outputOmitted: true, sampled: false },
        diagnostics: [reply.diagnostic],
      };
    const { nextOffset, ...result } = reply.result;
    // > A value is found by its plain text. An expression such as `name|version` is searched by lines.
    // > With a path or a document, lines from elsewhere in the file would be a wrong answer.
    const isAnywhere = paths === undefined && document === undefined;
    const isExpression = match !== undefined && /[|\\*+?^$[\]()]/.test(match);
    if (isExpression && isAnywhere && result.totalMatches === 0 && bytes < LARGEST_CODE)
      return await search();
    const output = {
      ...result,
      ...(nextOffset === undefined ? {} : { cursor: pageToken(secret, scope, nextOffset) }),
    };
    if (!inspectResponseBudget(limits).accepts(output))
      throw new Refusal('The answer exceeds the requested size. Narrow the paths.');
    return output;
  }

  /** A file that cannot be read says so in its place, and the others are still answered. */
  async function exploreAll(
    entries: readonly Entry[],
    { maxOutputTokens = SEVERAL_TOKENS, ...shared }: Omit<Input, 'file'>,
    call: Call,
  ): Promise<string> {
    if (shared.cursor !== undefined)
      throw new Refusal('A cursor belongs to one file. Name only that one, and repeat its inputs.');
    const headOf = ({ file }: Input) => `=== ${file}\n`;
    const read = async (request: Input, share?: number) => {
      const answer = await explore(request, call, share).catch((error: unknown) => {
        if (error instanceof Refusal) return error.message;
        throw error;
      });
      const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
      return headOf(request) + text.trimEnd();
    };
    const requests = await Promise.all(entries.map((entry) => withShared(entry, shared, call)));
    const answers: string[] = [];
    for (const request of requests)
      answers.push(await read(request, isSearch(request) ? MATCH_TOKENS.several : undefined));
    // > What a short answer leaves over goes to the longer ones. Only those are read again.
    let left = estimateCharacters(maxOutputTokens);
    const byLength = answers
      .map((_, at) => at)
      .sort((a, b) => answers[a]!.length - answers[b]!.length);
    for (const [done, at] of byLength.entries()) {
      const room = Math.floor(left / (entries.length - done));
      const request = requests[at]!;
      const share = Math.floor((room - headOf(request).length) / estimateCharacters(1));
      if (answers[at]!.length > room)
        answers[at] = await read(request, Math.max(LEAST_TOKENS, share));
      left -= answers[at]!.length;
    }
    return answers.join('\n\n');
  }

  /**
   * The functions and sections that fit a question. A file that names its own part gives that part,
   * and the question goes to the others.
   */
  async function answer(
    entries: readonly Entry[],
    question: string,
    request: Omit<Input, 'file'>,
    call: Call,
  ): Promise<string> {
    const { mode, fields, cursor, options, names, around, lines, section, match } = request;
    const wrong = Object.entries({
      mode: mode === 'auto' ? undefined : mode,
      fields,
      cursor,
      options,
    })
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name);
    if (wrong.length > 0)
      throw new Refusal(`A question goes to code and documents. Leave out ${wrong.join(', ')}.`);
    const isShared = [names, around, lines, section, match].some((part) => part !== undefined);
    const own = entries.filter((entry) => isShared || Object.keys(entry).length > 1);
    const open = entries.filter((entry) => !own.includes(entry));
    const tokens = request.maxOutputTokens ?? (entries.length > 1 ? PART_TOKENS : CODE_TOKENS);
    const maxOutputTokens = Math.ceil(own.length > 0 && open.length > 0 ? tokens / 2 : tokens);
    const answers: string[] = [];
    if (own.length > 0) answers.push(await exploreAll(own, { ...request, maxOutputTokens }, call));
    const sources: Searched[] = [];
    let others = 0;
    for (const { file } of open)
      try {
        const found = await sourcesOf(file, request.paths, call);
        sources.push(...found.written);
        others += found.others;
        if (found.written.length === 0)
          answers.push(`${file} has no text to search${request.paths ? ' in these paths' : ''}.`);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        answers.push(error.message);
      }
    if (sources.length > 0)
      answers.push(partsFor(sources, question, estimateCharacters(maxOutputTokens)));
    else if (open.length === 0)
      answers.push('Every file names its own part, so the question was not used.');
    if (others > 0) answers.push(notSearched(others));
    return answers.join('\n\n');
  }

  async function sourcesOf(
    file: string,
    paths: readonly string[] | undefined,
    call: Call,
  ): Promise<{ written: Searched[]; others: number }> {
    const source = sourceOf(file, call);
    if (await source.isFolder()) {
      const place = placeOf(file, call.home);
      const found = await folders.sources(place, { folder: file, paths }, call.signal);
      if ('problem' in found) throw new Refusal(found.problem);
      return found;
    }
    const { bytes } = await source.read(LARGEST_QUESTIONED);
    const text = new TextDecoder().decode(bytes);
    return { written: [{ file, text, code: readCode(file, text) }], others: 0 };
  }

  /** What changed in Git first, and then the files that were named beside it. */
  async function withChanges(
    comparisons: readonly Comparison[],
    entries: readonly Entry[],
    {
      question,
      checkout,
      ...request
    }: Omit<Input, 'file'> & { question?: string; checkout?: string },
    call: Call,
  ): Promise<string> {
    const { maxOutputTokens, mode, paths, ...others } = request;
    const isAlone = entries.length === 0;
    const tokens = (maxOutputTokens ?? CHANGES_TOKENS) / (isAlone || !maxOutputTokens ? 1 : 2);
    const most = Math.floor(estimateCharacters(tokens) / comparisons.length);
    const isShape = mode === 'structure';
    const answers: string[] = [];
    for (const comparison of comparisons) {
      // > Beside other files, `paths` can be meant for the data in them.
      const options = { most, isShape, checkout, ...(isAlone ? { paths } : {}) };
      const text = await readChanges(call.git, comparison, options).catch((error: unknown) => {
        if (error instanceof Refusal) return error.message;
        throw error;
      });
      answers.push(isAlone && comparisons.length === 1 ? text : `=== ${comparison.name}\n${text}`);
    }
    if (!isAlone) {
      const used = answers.join('').length / estimateCharacters(1);
      const left = maxOutputTokens && Math.max(LEAST_TOKENS, Math.floor(maxOutputTokens - used));
      const rest = { ...request, ...(left ? { maxOutputTokens: left } : {}) };
      answers.push(
        question === undefined
          ? await exploreAll(entries, rest, call)
          : await answer(entries, question, rest, call),
      );
      return answers.join('\n\n');
    }
    const unused = Object.entries({
      question,
      mode: isShape || mode === 'auto' ? undefined : mode,
      ...others,
    })
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name);
    if (unused.length > 0)
      answers.push(
        `Without effect here: ${unused.join(', ')}. To search a file too, name it beside the changes, as in ["${comparisons[0]!.name}", "src/order.ts?retry|sleep"].`,
      );
    return answers.join('\n\n');
  }

  return {
    name: 'file_inspect',
    description:
      'Opens and searches files and folders, and shows what changed in Git. In place of `git diff`, ' +
      '`git log` and `git show`, name `main...HEAD`, a commit or `changes` in `file`. It returns the commits ' +
      'with their texts, the files, and each changed line of code inside its whole function, so no second ' +
      'call has to open the changed files. Use it as the first look at a file whose size you do not ' +
      'know, in place of `wc -l`, `cat`, `head` or Read, and in place of `grep` in files that you can ' +
      'name. One call takes several files, each with its own part. Code or other text under ' +
      `${OPENED.toLocaleString('en-US')} characters comes back whole, with line numbers. Longer code ` +
      'comes back as its length and its classes and functions with their lines: read the ones you ' +
      'need in one more call with `names`, or the one around a line with `around`. Longer text ' +
      'comes back from its first line, and `lines` reads on. `match` returns every line that fits a ' +
      'pattern, with the whole function or section around it, so no second call has to read it. ' +
      '`question` returns the functions and sections that fit it. Mode `structure` lists the functions ' +
      'of a short code file too. A folder of code comes back as everything that each file declares ' +
      'or re-exports. ' +
      'JSON, JSONL, YAML, TOML, XML, CSV or Markdown, also a huge file, comes back as an ' +
      'overview: its fields, counts and the paths to use next, or the headings of Markdown. Then ' +
      'read exact values with `paths`, filter rows with mode `select`, and ' +
      'summarize with `profile` or `aggregate`. Use it in place of jq, yq, xmllint or a script. ' +
      `Data and Markdown under ${WHOLE.toLocaleString('en-US')} characters come back whole too. ` +
      'It never writes. To edit a file, Read it first, as editing requires.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,
    // > It should be the first look at a file. An agent that must load it first takes the shell.
    alwaysVisible: true,

    async invoke(raw, { workspace, signal }) {
      const { file, question, checkout, ...request } = input.parse(withFile(raw));
      if (active >= MAX_WORKERS) return 'file_inspect is busy with other files. Try again.';
      active++;
      try {
        const session = locate(workspace);
        const home = checkout === undefined ? session : placeOf(checkout, session);
        const call: Call = { home, signal, git: new GitReader(run, home, signal), kept: new Map() };
        const named = typeof file === 'string' ? [file] : file;
        // > One wrong name among several must not cost the agent the others.
        const problems: string[] = [];
        const found = await Promise.all(
          named.map((each) =>
            entriesOf(each, call).catch((error: unknown) => {
              if (named.length === 1 || !(error instanceof Refusal)) throw error;
              problems.push(`=== ${each}\n${error.message}`);
              return [];
            }),
          ),
        );
        const entries = found.flatMap((each) => (Array.isArray(each) ? each : []));
        const comparisons = found.flatMap((each) => (Array.isArray(each) ? [] : [each]));
        if (entries.length > MOST_PARTS)
          throw new Refusal(
            `One call reads up to ${MOST_PARTS} parts, and these are ${entries.length}.`,
          );
        const known = async () => {
          if (comparisons.length > 0)
            return withChanges(comparisons, entries, { ...request, question, checkout }, call);
          if (question !== undefined) return answer(entries, question, request, call);
          return entries.length === 1 && problems.length === 0
            ? explore(withRest(entries[0]!, request), call)
            : exploreAll(entries, request, call);
        };
        if (problems.length === 0) return await known();
        const others = entries.length + comparisons.length > 0 ? [await known()] : [];
        return [...problems, ...others].join('\n\n');
      } catch (error) {
        if (error instanceof Refusal) return error.message;
        throw error;
      } finally {
        active--;
      }
    },
  };
}
