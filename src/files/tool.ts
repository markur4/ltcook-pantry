/** The `file_inspect` tool. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { totalmem } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import { languageOf, readCode } from '../code/code.js';
import { fitted } from '../code/outline.js';
import { createRun, hostPath, locate, type Place, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { checksum, sizeText, type Converted } from './binary/converted.js';
import { binaryKind, START, type BinaryKind } from './binary/kinds.js';
import { LONGEST_HEADER } from './binary/safetensors.js';
import type { BinaryReply, BinaryRequest } from './binary/worker.js';
import { packagedProgram, runProgram } from './program.js';
import { matchesIn, partsFor, type Searched } from './search.js';
import { aboutCode, aboutDocument, FolderReader, notSearched, openText } from './code.js';
import type { InspectFormat } from './inspect/adapters.js';
import type { InspectCsvOptions } from './inspect/csv.js';
import type { InspectOptions, InspectResult } from './inspect/engine.js';
import { inspectResponseBudget } from './inspect/response-budget.js';
import {
  inspectMemberPath,
  MAX_INSPECT_SELECTOR_LENGTH,
  MAX_INSPECT_SELECTORS,
} from './inspect/selectors.js';
import { estimateCharacters } from './inspect/token-estimation.js';

/** A file shorter than this comes back whole, because an overview can be longer than the file. */
const WHOLE = 4_000;
/**
 * Code and plain text under this number of characters comes back whole, about 300 lines of typical
 * code. In real sessions agents read nearly every line of such files, so a list of functions would
 * only cost one more call.
 */
const OPENED = 12_000;
const MAX_WORKERS = 4;
/** Agents open many files in parallel, so a call waits for its turn. More than these are refused. */
const MOST_WAITING = 32;
const SMALL_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16_000;
const CURSOR_SPACE = 128;

const MEGABYTE = 1024 * 1024;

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
const LARGEST_BINARY = 200 * MEGABYTE;
/** What a binary file may become as text, with the marks that JSON adds. */
const LARGEST_CONVERTED = 256 * MEGABYTE;
/** Converted files that stay in memory for the next question, and their characters in total. */
const KEPT = { files: 4, characters: 30_000_000 };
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
        '"justfile?retry|sleep"]`. After `?` stands a pattern as for `match`. In a binary file, the ' +
        'part is a sheet, a table, SQL, a heading or a file inside: `["plan.xlsx:Sheet1", ' +
        '"cook.sqlite:select name from cooks", "manual.pdf#Page 5", "app.whl:app/cli.py"]`.',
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
        'Folder or archive: globs such as `api/**`, and `!tests/**` leaves out. SQLite and Excel: a ' +
        '`select` statement, in which each sheet is a table.',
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
    .min(256)
    .max(10_000)
    .optional()
    .describe(
      'Size of the answer. Defaults to 1000, to 4000 for code and folders, and to 8000 for `names`. Data stops at about 16 KB.',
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
      header: z
        .boolean()
        .optional()
        .describe('CSV and Excel: whether the first row names the columns.'),
      numericColumns: selectors
        .optional()
        .describe('CSV: columns that a filter compares as numbers.'),
    })
    .optional(),
});

type Input = Omit<z.infer<typeof input>, 'file' | 'question'> & {
  file: string;
  /** Of a binary file, behind its colon: a file in an archive, a sheet, a table, SQL, or a path. */
  part?: string;
};
/** One entry of `file`, with the part that it names. */
type Entry = Partial<Input> & { file: string };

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

/** Binary files that become a document, so a part of them is a section or some lines. */
const isBinaryDocument = (file: string) => /\.(?:pdf|docx|docm|dotx|pptx|pptm)$/i.test(file);

/** `menu.whl:menu/cli.py:40-80` names a part of a file inside. */
function partsOfBinary(file: string, part: string, kind: BinaryKind): Entry[] {
  const inner = isArchive(kind) ? /^([^:?#]+)([:?#])(.+)$/.exec(part) : null;
  if (!inner) return [{ file, part }];
  const [, member = '', mark, rest = ''] = inner;
  const parts = mark === ':' ? partsOf(member, rest) : [textPart(member, mark!, rest)];
  return parts.map((each) => ({ ...each, file, part: member }));
}

/** An Office file is a ZIP file too, and shows only when it is opened. */
const isArchive = (kind: BinaryKind) => kind === 'zip' || kind === 'gzip' || kind === 'tar';

const textPart = (file: string, mark: string, part: string): Entry =>
  mark === '?' ? { file, match: part } : { file, section: part.replace(/^#*\s*/, '') };

/** A part of a data file, such as `version` in `package.json:version`, is one of its paths. */
function partsOf(file: string, part: string): Entry[] {
  if (isBinaryDocument(file) && !/^[\d\s,-]+$/.test(part)) return [{ file, section: part }];
  const format = languageOf(file) ? undefined : formatOf(file);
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
    if (range[2] === undefined && languageOf(file)) return [{ file, around: start }];
    return [{ file, lines: { start, end: Math.max(start, Number(range[2] ?? start)) } }];
  });
  const names = each.filter((one) => !/^\d+(?:-\d+)?$/.test(one));
  // > A heading can hold a comma, so it stays whole.
  if (format === 'markdown' && names.length > 0) return [{ file, section: part }];
  if (each.length === 0) return [{ file }];
  return [...(names.length > 0 ? [{ file, names }] : []), ...ranges];
}

type WorkerReply = { result: InspectResult } | { diagnostic: { code: string; message: string } };

/** Something that the agent can correct. Its message is the answer. */
class Refusal extends Error {}

/** Rejects when the call is aborted, also while it waits for its turn in the queue. */
function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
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

function placeOf(file: string, workspace: string): Place {
  const home = locate(workspace);
  if (/^(?:[a-z]:)?[\\/]/i.test(file)) return locate(file, home);
  const join = home.distro ? path.posix.join : path.join;
  return { ...home, directory: join(home.directory, file) };
}

/** Reads `src/order.ts:save` and the like. A name that exists as it stands wins over its parts. */
async function entriesOf(named: string, workspace: string): Promise<Entry[]> {
  const exists = (file: string) =>
    stat(hostPath(placeOf(file, workspace))).then(
      () => true,
      () => false,
    );
  if (await exists(named)) return [{ file: named }];
  const isDrive = /^[a-z]:[\\/]/i.test(named);
  for (const { index, 0: mark } of named.matchAll(/[:#?]/g)) {
    if (isDrive && index === 1) continue;
    const [file, part] = [named.slice(0, index), named.slice(index + 1).trim()];
    if (!file || !part || !(await exists(file))) continue;
    if (mark !== ':') return [textPart(file, mark, part)];
    const kind = await kindOf(file, hostPath(placeOf(file, workspace)));
    return kind && !isBinaryDocument(file) ? partsOfBinary(file, part, kind) : partsOf(file, part);
  }
  return [{ file: named }];
}

/** A file that names its own part does not take the one that is meant for all of them. */
async function withShared(
  { file, ...own }: Entry,
  shared: Omit<Input, 'file'>,
  workspace: string,
): Promise<Input> {
  if (Object.keys(own).length === 0) return { ...shared, file };
  const { names: _n, around: _a, lines: _l, section: _s, match: _m, paths, ...rest } = shared;
  // > In a folder, `paths` is no part. It chooses the files for the search.
  const isFiltered = paths !== undefined && (await isFolder(hostPath(placeOf(file, workspace))));
  return { ...rest, ...(isFiltered ? { paths } : {}), ...own, file };
}

/** One file takes its own part and the other inputs together, so none is ignored without a word. */
function withRest({ file, ...own }: Entry, request: Omit<Input, 'file'>): Input {
  const twice = Object.keys(own).filter((name) => request[name as keyof typeof request]);
  if (twice.length > 0)
    throw new Refusal(`${file} names its own part already. Leave out ${twice.join(', ')}.`);
  return { ...request, ...own, file };
}

/** Characters for an answer that is text. */
const roomFor = (request: Input, share: number) =>
  estimateCharacters(
    Math.min(
      request.maxOutputTokens ??
        (request.names ? PART_TOKENS : isSearch(request) ? MATCH_TOKENS.one : CODE_TOKENS),
      share,
    ),
  );

/** The files inside an archive, each with the name that opens it. */
const textsOf = (file: string, texts: readonly { file: string; text: string }[]): Searched[] =>
  texts.map(({ file: name, text }) => ({
    ...{ file: `${file}:${name}`, text },
    code: readCode(name, text),
  }));

function overviewOf(file: string, { facts, format, text }: Converted, most: number): string {
  if (format === 'markdown') return aboutDocument(file, facts, text, Math.min(most, OPENED), most);
  const lines = [`${file}: ${facts[0]}`, ...facts.slice(1)];
  return fitted(lines, most, 'lines', 'Raise maxOutputTokens, or read a part with `paths`.');
}

/** A mode that works on rows gets those of the sheet, or of all sheets. */
function rowPaths(
  sheets: readonly string[],
  { mode = 'auto', paths }: Partial<Input>,
  part: string | undefined,
): string[] | undefined {
  if (paths?.some((path) => /&&|\|\|/.test(path)))
    throw new Refusal(
      'A filter here compares one column. Ask for more with SQL in `paths`, such as ' +
        `select * from "${sheets[0]}" where ... and ...`,
    );
  const asked = paths ?? (part === undefined ? undefined : [part]);
  if (!['select', 'profile', 'aggregate'].includes(mode)) return asked;
  return (asked ?? sheets.slice(0, MAX_INSPECT_SELECTORS)).map((path) => {
    if (!sheets.includes(path)) return path;
    return `${inspectMemberPath('$', path)}.rows${mode === 'profile' ? '' : '[*]'}`;
  });
}

/** The lines of a converted file exist only inside the tool, so they would point an agent nowhere. */
function withoutLines(result: InspectResult): InspectResult {
  const { lines, characters, ...rest } = result;
  return {
    ...rest,
    entries: rest.entries.map((entry) =>
      'heading' in entry ? entry : { ...entry, span: undefined },
    ),
    ...(rest.diagnostics && {
      diagnostics: rest.diagnostics.map(({ span, message, ...each }) => ({
        ...each,
        message: message.replace(', or read its lines with Read', ''),
      })),
    }),
  };
}

/** With mode `structure`, `match` only chooses declarations. */
const isSearch = ({ match, mode }: Pick<Input, 'match' | 'mode'>) =>
  match !== undefined && mode !== 'structure';

/** A text to answer from: a file, or what came out of a binary one. */
interface Source {
  /** As the answer names it. */
  file: string;
  /** The name that tells the format and the language. */
  name: string;
  where: string;
  size: number;
  format?: InspectFormat;
  /** Its lines and positions are not those of the file. */
  isConverted?: boolean;
  isRows?: boolean | undefined;
  start(): Promise<Buffer>;
  read(largest: number): Promise<Snapshot>;
  /** Nothing when the file is gone. */
  stamp(): Promise<string | undefined>;
}

interface Snapshot {
  bytes: Buffer;
  size: number;
  /** Changes with the file. */
  stamp: string;
}

/** What identifies the state of a file. */
async function stampOf(where: string): Promise<{ stamp: string; size: number }> {
  const { dev, ino, size, mtimeNs, ctimeNs } = await stat(where, { bigint: true });
  return { stamp: [dev, ino, size, mtimeNs, ctimeNs].join(':'), size: Number(size) };
}

async function isFolder(where: string): Promise<boolean> {
  return (await stat(where).catch(() => undefined))?.isDirectory() ?? false;
}

async function sizeOf(file: string, where: string): Promise<number> {
  let found;
  try {
    found = await stat(where);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new Refusal(`There is no file at ${file}.`);
    throw new Refusal(`${file} cannot be read.`);
  }
  // > Only a regular file is opened: reading a pipe or a device could wait forever.
  if (!found.isFile()) throw new Refusal(`${file} is not a file.`);
  return found.size;
}

async function startOf(where: string, length: number, from = 0): Promise<Buffer> {
  const handle = await open(where, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** A file whose name tells a text format is not opened for this. */
async function kindOf(file: string, where: string): Promise<BinaryKind | undefined> {
  if (languageOf(file) || formatOf(file)) return undefined;
  if (!(await stat(where).catch(() => undefined))?.isFile()) return undefined;
  return binaryKind(file, await startOf(where, START).catch(() => Buffer.alloc(0)));
}

/** The header of a safetensors file. The weights behind it can have many gigabytes. */
async function readHeader(file: string, where: string): Promise<Snapshot> {
  const state = await stampOf(where);
  const length = Number((await startOf(where, 8)).readBigUInt64LE());
  if (length > Math.min(LONGEST_HEADER, state.size))
    throw new Refusal(`${file} is not a complete safetensors file.`);
  return { bytes: await startOf(where, length, 8), ...state };
}

const sourceOf = (file: string, where: string, size: number): Source => ({
  ...{ file, where, size, name: file },
  start: () => startOf(where, START),
  read: (largest) => readSnapshot(file, where, largest),
  stamp: async () => (await stampOf(where).catch(() => undefined))?.stamp,
});

/** The text of a converted file, or a file inside an archive. It changes when the whole file does. */
const sourceIn = (
  { where, stamp }: Pick<Source, 'where' | 'stamp'>,
  { file, name, bytes }: { file: string; name: string; bytes: Buffer },
  state: string,
): Source => ({
  ...{ file, where, name, stamp, size: bytes.length },
  start: async () => bytes.subarray(0, START),
  async read(largest) {
    const problem =
      bytes.length > largest
        ? `has ${sizeText(bytes.length)}, which is too much to read here.`
        : textProblem(bytes);
    if (problem) throw new Refusal(`${file} ${problem}`);
    return { bytes, size: bytes.length, stamp: state };
  },
});

const textHint = 'Search it with Grep, or read it with Read and offset and limit.';

/** Text only: a file with anything else is refused, and the answer says what can be said about it. */
async function readSnapshot(file: string, where: string, largest: number): Promise<Snapshot> {
  const snapshot = await readBytes(file, where, largest, textHint);
  // > Both checks work on the bytes, because the text of a large file would double the memory.
  const problem = textProblem(snapshot.bytes);
  if (problem)
    throw new Refusal(
      `${file} ${problem} It has ${sizeText(snapshot.size)}, ${checksum(snapshot.bytes)}`,
    );
  return snapshot;
}

function textProblem(bytes: Buffer): string | undefined {
  if (!isUtf8(bytes)) return 'is not UTF-8 text.';
  return bytes.includes(0) ? 'is not a text file.' : undefined;
}

async function readBytes(
  file: string,
  where: string,
  largest: number,
  hint: string,
): Promise<Snapshot> {
  await sizeOf(file, where);
  let bytes: Buffer;
  const before = await stampOf(where).catch(() => undefined);
  if (!before) throw new Refusal(`${file} cannot be read.`);
  const { size } = before;
  if (size > largest)
    throw new Refusal(
      `${file} has ${size.toLocaleString('en-US')} bytes. file_inspect reads up to ${largest / MEGABYTE} MiB of this format. ${hint}`.trim(),
    );
  try {
    // > Without O_NONBLOCK, a pipe swapped in after the check would block the open for ever.
    const handle = await open(where, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    try {
      if (!(await handle.stat()).isFile()) throw new Refusal(`${file} is not a file.`);
      // > One byte more than expected shows that the file grew, and nothing beyond it is read.
      bytes = Buffer.allocUnsafe(size + 1);
      let end = 0;
      for (;;) {
        const { bytesRead } = await handle.read(bytes, end, bytes.length - end);
        end += bytesRead;
        if (bytesRead === 0 || end === bytes.length) break;
      }
      bytes = bytes.subarray(0, end);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`${file} cannot be read.`);
  }
  const after = await stampOf(where).catch(() => undefined);
  if (after?.stamp !== before.stamp || bytes.length !== size)
    throw new Refusal(`${file} changed while it was read. Try again.`);
  return { bytes, ...before };
}

async function runWorker(
  node: string,
  worker: string,
  { bytes, size }: Snapshot,
  request: { options: InspectOptions; csv?: InspectCsvOptions },
  signal: AbortSignal,
  mostSeconds: number,
): Promise<WorkerReply> {
  const { megabytes, seconds } = size > SMALL_INPUT_BYTES ? LARGE : SMALL;
  const limits = {
    ...{ megabytes, output: MAX_RESPONSE_BYTES + 512 },
    seconds: Math.min(seconds, mostSeconds),
  };
  const reply = await runProgram<WorkerReply>(node, worker, request, bytes, limits, signal);
  return (
    reply ?? {
      diagnostic: {
        code: 'parser-unavailable',
        message:
          'The file parser exceeded its time or memory, or could not complete. Search the file with Grep instead.',
      },
    }
  );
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
  worker = packagedProgram('inspect-worker.mjs'),
  binaryWorker = packagedProgram('binary-worker.mjs'),
  seconds = Infinity,
}: {
  run?: Run;
  node?: string;
  worker?: string;
  binaryWorker?: string;
  seconds?: number;
} = {}): Tool {
  const secret = randomBytes(32);
  const folders = new FolderReader(run);
  let active = 0;
  let large: Promise<unknown> = Promise.resolve();
  const waiting: (() => void)[] = [];
  const kept = new Map<string, Converted>();

  /** A call that ends hands its place to the next one. */
  function release(): void {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }

  async function whenFree(signal: AbortSignal): Promise<void> {
    if (active < MAX_WORKERS) return void active++;
    const { promise, resolve } = Promise.withResolvers<void>();
    waiting.push(resolve);
    try {
      await Promise.race([promise, whenAborted(signal)]);
    } catch (error) {
      const place = waiting.indexOf(resolve);
      if (place < 0) release();
      else waiting.splice(place, 1);
      throw error;
    }
  }

  /**
   * Agents call tools in parallel, and several large files at once could fill the memory. A large file
   * is therefore read only once its turn has come. An aborted call leaves the queue at once, and
   * does not wait for the files before it.
   */
  function inTurn<Result>(size: number, read: () => Promise<Result>, signal: AbortSignal) {
    if (size <= SMALL_INPUT_BYTES) return Promise.race([read(), whenAborted(signal)]);
    const turn = large.then(read);
    large = turn.catch(() => {});
    return Promise.race([turn, whenAborted(signal)]);
  }

  async function explore(
    request: Input,
    workspace: string,
    signal: AbortSignal,
    share = Infinity,
  ): Promise<object | string> {
    const { file, names, around, lines, match, paths } = request;
    const place = placeOf(file, workspace);
    const where = hostPath(place);
    if (await isFolder(where)) {
      if (names || around !== undefined || lines)
        throw new Refusal(
          `${file} is a folder. Name a file to read a part of it, or use code_trace to find where something is declared.`,
        );
      checkCodeInputs(request, true);
      const about = { folder: file, match, paths, most: roomFor(request, share) };
      return match !== undefined && isSearch(request)
        ? folders.search(place, { ...about, match }, signal)
        : folders.read(place, about, signal);
    }
    // > No text under this number of characters has more bytes.
    const source = sourceOf(file, where, await sizeOf(file, where));
    const kind = request.options?.format ? undefined : await kindOf(file, where);
    return kind
      ? exploreBinary(source, kind, request, signal, share)
      : exploreText(source, request, signal, share);
  }

  /** What a binary file holds. The same file is converted only once while an agent asks on. */
  async function contentOf(
    { file, name, where, size, stamp }: Source,
    kind: BinaryKind,
    { part, paths, match, limit, options, mode, fields }: Partial<Input>,
    most: number,
    signal: AbortSignal,
    inside?: Buffer,
  ): Promise<{ reply: Exclude<BinaryReply, { problem: string }>; state: string }> {
    if (!binaryWorker) throw new Error('The packaged reader for binary files is missing.');
    const header = options?.header;
    const program = binaryWorker;
    const isPlain = !mode && !match && !fields;
    const request: BinaryRequest = {
      ...{ kind, where, name, size, most, header, limit, isPlain },
      ...(isArchive(kind) && { member: part, isSearch: match !== undefined }),
      paths: paths ?? (part === undefined ? undefined : [part]),
    };
    const read = async () => {
      signal.throwIfAborted();
      const state = await stamp();
      if (state === undefined) throw new Refusal(`${file} cannot be read.`);
      const key = JSON.stringify([where, state, file, header]);
      const known = kept.get(key);
      // > SQL is answered by the program, and not from the text of the workbook.
      const isAsked = known?.sheets && request.paths;
      if (known && !isAsked) return { reply: { converted: known }, state };
      if (inside && kind === 'sqlite')
        throw new Refusal(`${file} is a database in an archive. Unpack it first.`);
      const bytes =
        inside ??
        (kind === 'sqlite'
          ? Buffer.alloc(0)
          : kind === 'safetensors'
            ? (await readHeader(file, where)).bytes
            : (await readBytes(file, where, LARGEST_BINARY, '')).bytes);
      const limits = {
        ...{ megabytes: LARGE.megabytes, output: LARGEST_CONVERTED },
        seconds: Math.min(LARGE.seconds, seconds),
      };
      const reply = await runProgram<BinaryReply>(node, program, request, bytes, limits, signal);
      signal.throwIfAborted();
      if (!reply)
        throw new Refusal(`Reading ${file} took too much time or memory, so there is no answer.`);
      if ((await stamp()) !== state)
        throw new Refusal(`${file} changed while it was read. Try again.`);
      if ('problem' in reply) throw new Refusal(`${file}: ${reply.problem}`);
      if ('converted' in reply) keep(key, reply.converted);
      return { reply, state };
    };
    return inTurn(size, read, signal);
  }

  function keep(key: string, converted: Converted): void {
    kept.set(key, converted);
    let length = [...kept.values()].reduce((sum, { text }) => sum + text.length, 0);
    for (const [oldest, { text }] of kept) {
      if (kept.size <= KEPT.files && length <= KEPT.characters) break;
      kept.delete(oldest);
      length -= text.length;
    }
  }

  async function exploreBinary(
    source: Source,
    kind: BinaryKind,
    request: Input,
    signal: AbortSignal,
    share: number,
    inside?: Buffer,
  ): Promise<object | string> {
    const { file } = source;
    const most = roomFor(request, share);
    const { reply, state } = await contentOf(source, kind, request, most, signal, inside);
    if ('answer' in reply) {
      const { file: _, part, paths, limit, maxOutputTokens, options, mode, ...others } = request;
      const wrong = Object.entries(others).filter(([, value]) => value !== undefined);
      if (mode && !['auto', 'get', 'select'].includes(mode)) wrong.push([`mode ${mode}`, mode]);
      if (wrong.length > 0)
        throw new Refusal(
          `${wrong.map(([name]) => name).join(', ')} cannot be used here. ` +
            (kind === 'sqlite' || part || paths?.some((path) => /^\s*(?:select|with)\b/i.test(path))
              ? 'Ask with a `select` statement in `paths`.'
              : 'Name a file inside after a colon.'),
        );
      return `${file}: ${reply.answer}`;
    }
    if ('texts' in reply) {
      const texts = textsOf(file, reply.texts);
      return texts.length === 0
        ? `${file} holds no text to search${request.paths ? ' in these paths' : ''}.`
        : matchesIn(texts, request.match!, most);
    }
    if ('member' in reply) {
      const { name, content } = reply.member;
      const bytes = Buffer.from(content, 'base64');
      // > A single packed file is the file itself, so its name does not change.
      const isWhole = kind === 'gzip' && name === source.name.replace(/\.gz$/i, '');
      const found = sourceIn(
        source,
        { file: isWhole ? file : `${file}:${name}`, name, bytes },
        state,
      );
      const { part, paths, ...rest } = request;
      const isNamed = part !== undefined;
      const next: Input = isWhole
        ? { ...rest, ...(paths && { paths }), ...(isNamed && partsOf(name, part)[0]), file }
        : { ...rest, ...(isNamed && paths && { paths }) };
      const inner = binaryKind(name, bytes.subarray(0, START));
      return inner
        ? exploreBinary(found, inner, next, signal, share, bytes)
        : exploreText(found, next, signal, share);
    }
    const { format, text, isRows, sheets } = reply.converted;
    const { file: _, part, maxOutputTokens, options, ...query } = request;
    const { mode = 'auto', ...others } = query;
    const isOverview =
      part === undefined &&
      (mode === 'auto' || (mode === 'structure' && format === 'markdown')) &&
      Object.values(others).every((value) => value === undefined);
    if (isOverview) return overviewOf(file, reply.converted, most);
    const paths = sheets
      ? rowPaths(sheets, query, part)
      : (query.paths ?? (part ? [part] : undefined));
    const made = { file, name: file, bytes: Buffer.from(text) };
    const converted = { ...sourceIn(source, made, state), format, isConverted: true, isRows };
    return exploreText(converted, { ...query, file, maxOutputTokens, paths }, signal, share);
  }

  async function exploreText(
    source: Source,
    request: Input,
    signal: AbortSignal,
    share: number,
  ): Promise<object | string> {
    const { options: { format: named, delimiter, header, numericColumns, document } = {} } =
      request;
    const { file, name, where, size: bytes } = source;
    const { file: _, maxOutputTokens, ...query } = request;
    const { names, around, match, lines } = query;
    const most = roomFor(request, share);
    const search = async () => {
      const snapshot = await source.read(LARGEST_CODE);
      const text = new TextDecoder().decode(snapshot.bytes);
      if (text.length === 0) return `${file} is empty.`;
      const { isConverted = false, isRows = false } = source;
      const isDocument = isConverted && source.format === 'markdown';
      const code = isConverted ? undefined : readCode(name, text);
      return matchesIn([{ file, text, code, isDocument, isRows }], match!, most);
    };
    const budgetCharacters = estimateCharacters(Math.min(maxOutputTokens ?? TOKENS, share));
    // > A script without an extension names its language in its first line.
    const format = named ?? source.format ?? formatOf(name);
    const start = format || path.extname(name) ? '' : (await source.start()).toString('utf8');
    const isCode = !named && !source.format && Boolean(languageOf(name, start));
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
      const scope = JSON.stringify([where, file, snapshot.stamp, content, options, csv]);
      const offset = pageOffset(secret, scope, cursor);
      const request = { options: { ...options, offset }, csv };
      const reply = await runWorker(node, worker, snapshot, request, signal, seconds);
      return { reply, scope, stamp: snapshot.stamp };
    };
    const { reply, scope, stamp } = await inTurn(bytes, parse, signal);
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
      ...(source.isConverted ? withoutLines(result) : result),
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
    workspace: string,
    signal: AbortSignal,
  ): Promise<string> {
    if (shared.cursor !== undefined)
      throw new Refusal('A cursor belongs to one file. Name only that one, and repeat its inputs.');
    const headOf = ({ file }: Input) => `=== ${file}\n`;
    const read = async (request: Input, share?: number) => {
      const answer = await explore(request, workspace, signal, share).catch((error: unknown) => {
        if (error instanceof Refusal) return error.message;
        throw error;
      });
      const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
      return headOf(request) + text.trimEnd();
    };
    const requests = await Promise.all(
      entries.map((entry) => withShared(entry, shared, workspace)),
    );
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
    workspace: string,
    signal: AbortSignal,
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
    if (own.length > 0)
      answers.push(await exploreAll(own, { ...request, maxOutputTokens }, workspace, signal));
    const sources: Searched[] = [];
    let others = 0;
    for (const { file } of open)
      try {
        const found = await sourcesOf(file, request.paths, workspace, signal);
        sources.push(...found.written);
        others += found.others;
        if ('overview' in found) answers.push(found.overview);
        else if (found.written.length === 0)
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
    workspace: string,
    signal: AbortSignal,
  ): Promise<{ written: Searched[]; others: number } & ({} | { overview: string })> {
    const place = placeOf(file, workspace);
    const where = hostPath(place);
    if (await isFolder(where)) {
      const found = await folders.sources(place, { folder: file, paths }, signal);
      if ('problem' in found) throw new Refusal(found.problem);
      return found;
    }
    const kind = await kindOf(file, where);
    if (kind) {
      const source = sourceOf(file, where, await sizeOf(file, where));
      const most = estimateCharacters(CODE_TOKENS);
      // > `match` makes an archive give its texts. A question is no pattern, so its words are not used here.
      const asked = isArchive(kind) ? { paths: paths && [...paths], match: '' } : {};
      const { reply } = await contentOf(source, kind, asked, most, signal);
      if ('texts' in reply) return { written: textsOf(file, reply.texts), others: 0 };
      if ('answer' in reply)
        return { written: [], others: 0, overview: `${file}: ${reply.answer}` };
      if ('member' in reply)
        throw new Refusal(`${file} is one packed file. Open it without a question.`);
      const { format, text } = reply.converted;
      if (format === 'markdown') return { written: [{ file, text, isDocument: true }], others: 0 };
      // > A question to a table starts with what the table holds.
      return { written: [], others: 0, overview: overviewOf(file, reply.converted, most) };
    }
    const { bytes } = await readSnapshot(file, where, LARGEST_QUESTIONED);
    const text = new TextDecoder().decode(bytes);
    return { written: [{ file, text, code: readCode(file, text) }], others: 0 };
  }

  return {
    name: 'file_inspect',
    description:
      'Opens and searches files and folders. Use it as the first look at a file whose size you do not ' +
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
      'It also reads binary files, in place of a script with openpyxl, PIL or sqlite3: Excel and ' +
      'SQLite (tables, columns, and rows with SQL), PDF, Word and PowerPoint (as Markdown), images ' +
      '(pixel size, sha256, embedded text, EXIF), safetensors, and ZIP or tar archives with the ' +
      'files inside. ' +
      'It never writes. To edit a file, Read it first, as editing requires.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,
    // > It should be the first look at a file. An agent that must load it first takes the shell.
    alwaysVisible: true,

    async invoke(raw, { workspace, signal }) {
      const { file, question, ...request } = input.parse(withFile(raw));
      if (waiting.length >= MOST_WAITING)
        return 'file_inspect is busy with other files. Try again.';
      await whenFree(signal);
      try {
        const named = typeof file === 'string' ? [file] : file;
        const entries = (await Promise.all(named.map((each) => entriesOf(each, workspace)))).flat();
        if (entries.length > MOST_PARTS)
          throw new Refusal(
            `One call reads up to ${MOST_PARTS} parts, and these are ${entries.length}.`,
          );
        if (question !== undefined)
          return await answer(entries, question, request, workspace, signal);
        return entries.length === 1
          ? await explore(withRest(entries[0]!, request), workspace, signal)
          : await exploreAll(entries, request, workspace, signal);
      } catch (error) {
        if (error instanceof Refusal) return error.message;
        throw error;
      } finally {
        release();
      }
    },
  };
}
