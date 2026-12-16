/** The `file_inspect` tool. */
import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { constants, existsSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod';
import { hostPath, locate } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import type { InspectFormat } from './inspect/adapters.js';
import type { InspectCsvOptions } from './inspect/csv.js';
import type { InspectOptions, InspectResult } from './inspect/engine.js';
import { inspectResponseBudget } from './inspect/response-budget.js';
import { MAX_INSPECT_SELECTOR_LENGTH, MAX_INSPECT_SELECTORS } from './inspect/selectors.js';
import { estimateCharacters } from './inspect/token-estimation.js';

/** A file shorter than this comes back whole, because an overview can be longer than the file. */
const WHOLE = 4_000;
const MAX_WORKERS = 4;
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

const selectors = z
  .array(z.string().min(1).max(MAX_INSPECT_SELECTOR_LENGTH))
  .min(1)
  .max(MAX_INSPECT_SELECTORS);
const line = z.int().min(1);
const input = z.strictObject({
  file: z
    .string()
    .min(1)
    .describe('Path of the file, relative to the project directory or absolute.'),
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
        '`$.items[?(@.price > 10)]`. XML: `/catalog/book[2]/@id`, `/catalog/book[@id="x"]/title`.',
    ),
  match: z
    .string()
    .min(1)
    .max(1_024)
    .optional()
    .describe('Text to find in keys, paths and values, without regard to case.'),
  fields: selectors
    .optional()
    .describe('The fields of each row for select and profile, such as `name` or `owner.id`.'),
  section: z
    .string()
    .min(1)
    .max(1_024)
    .optional()
    .describe('Markdown: the heading of the section to read.'),
  lines: z
    .strictObject({ start: line, end: line })
    .optional()
    .describe('Markdown: the lines to read.'),
  depth: z.int().min(0).max(6).optional().describe('Levels of an overview. Defaults to 3.'),
  limit: z.int().min(1).max(100).optional().describe('Most entries per answer. Defaults to 20.'),
  maxOutputTokens: z
    .int()
    .min(256)
    .max(4_000)
    .optional()
    .describe('Size of the answer. Defaults to 1000.'),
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

type Input = z.infer<typeof input>;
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

/** The parser lies next to the packaged server. Tests run the same file from the source tree. */
function packagedWorker(): string | undefined {
  return ['./inspect-worker.mjs', '../../plugin/server/inspect-worker.mjs']
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find((file) => existsSync(file));
}

function formatOf(file: string, bytes: number, override?: InspectFormat): InspectFormat {
  if (override) return override;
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
      throw new Refusal(
        `${file} has ${bytes.toLocaleString('en-US')} bytes, and its name does not tell its format. Give options.format when it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown. Read another file with Read, or search it with Grep.`,
      );
  }
}

/** The mode that the other inputs ask for. */
function modeOf({ mode, match, section, lines }: Input): NonNullable<InspectOptions['mode']> {
  if (mode) return mode;
  if (match !== undefined) return 'find';
  return section !== undefined || lines ? 'get' : 'auto';
}

function checkInputs(
  { fields, match, section, lines, options = {} }: Input,
  format: InspectFormat,
) {
  const { delimiter, header, numericColumns, document } = options;
  return (mode: InspectOptions['mode']) => {
    if ((lines || section !== undefined) && format !== 'markdown')
      throw new Refusal('lines and section apply only to Markdown.');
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

async function readSnapshot(file: string, where: string, largest: number): Promise<Snapshot> {
  await sizeOf(file, where);
  let bytes: Buffer;
  const before = await stampOf(where).catch(() => undefined);
  if (!before) throw new Refusal(`${file} cannot be read.`);
  const { size } = before;
  if (size > largest)
    throw new Refusal(
      `${file} has ${size.toLocaleString('en-US')} bytes. file_inspect reads up to ${largest / MEGABYTE} MiB of this format. Search it with Grep, or read it with Read and offset and limit.`,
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
  // > Both checks work on the bytes, because the text of a large file would double the memory.
  if (!isUtf8(bytes)) throw new Refusal(`${file} is not UTF-8 text.`);
  if (bytes.includes(0)) throw new Refusal(`${file} is not a text file.`);
  return { bytes, ...before };
}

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
  node = process.execPath,
  worker = packagedWorker(),
  seconds = Infinity,
}: { node?: string; worker?: string; seconds?: number } = {}): Tool {
  const secret = randomBytes(32);
  let active = 0;
  let large: Promise<unknown> = Promise.resolve();

  async function explore(
    request: Input,
    workspace: string,
    signal: AbortSignal,
  ): Promise<object | string> {
    const { file, options: { format: named, delimiter, header, numericColumns, document } = {} } =
      request;
    const home = locate(workspace);
    const absolute = /^(?:[a-z]:)?[\\/]/i.test(file);
    const where = absolute ? hostPath(locate(file, home)) : hostPath(home, file);
    const { file: _, maxOutputTokens, ...query } = request;
    const budgetCharacters = estimateCharacters(maxOutputTokens ?? 1_000);
    // > No text under this number of characters has more bytes.
    const bytes = await sizeOf(file, where);
    const mayBeSmall = bytes < WHOLE * 4;
    if (mayBeSmall && Object.values(query).every((value) => value === undefined)) {
      const { bytes } = await readSnapshot(file, where, WHOLE * 4);
      const text = new TextDecoder().decode(bytes);
      if (text.length === 0) return `${file} is empty.`;
      if (text.length < WHOLE && (maxOutputTokens === undefined || text.length <= budgetCharacters))
        return text;
    }
    const format = formatOf(file, bytes, named);
    const mode = modeOf(request);
    checkInputs(request, format)(mode);
    if (!worker) throw new Error('The packaged file parser is missing.');
    const csv = format === 'csv' ? { delimiter, header } : undefined;
    const limits = { budgetBytes: MAX_RESPONSE_BYTES, budgetCharacters };
    const { paths, lines, section, fields, match, depth, limit, cursor } = request;
    const options: InspectOptions = {
      ...{ file, format, mode, paths, lines, section, document, fields, match, numericColumns },
      ...{ depth, limit },
      budgetBytes: limits.budgetBytes - CURSOR_SPACE,
      budgetCharacters: limits.budgetCharacters - CURSOR_SPACE,
    };
    const parse = async () => {
      signal.throwIfAborted();
      const snapshot = await readSnapshot(file, where, LARGEST[format]);
      const content = createHash('sha256').update(snapshot.bytes).digest('base64url');
      const scope = JSON.stringify([where, snapshot.stamp, content, options, csv]);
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
    if ((await stampOf(where).catch(() => undefined))?.stamp !== stamp)
      throw new Refusal(`${file} changed while it was read. Try again.`);

    if ('diagnostic' in reply)
      return {
        ...{ file, format, entries: [], queryComplete: false, outputOmitted: true, sampled: false },
        diagnostics: [reply.diagnostic],
      };
    const { nextOffset, ...result } = reply.result;
    const output = {
      ...result,
      ...(nextOffset === undefined ? {} : { cursor: pageToken(secret, scope, nextOffset) }),
    };
    if (!inspectResponseBudget(limits).accepts(output))
      throw new Refusal('The answer exceeds the requested size. Narrow the paths.');
    return output;
  }

  return {
    name: 'file_inspect',
    description:
      'Explores a JSON, JSONL, YAML, TOML, XML, CSV or Markdown file, also a huge one, without ' +
      `reading it whole. With only \`file\`, a file under ${WHOLE.toLocaleString('en-US')} ` +
      'characters comes back whole, and a larger one as an overview: its fields, counts and the ' +
      'paths to use next, or the headings of Markdown. Then read exact values with `paths`, ' +
      'search with `match`, filter rows with mode `select`, and summarize with `profile` or ' +
      '`aggregate`. Answers are JSON and name the source lines. Use it in place of jq, yq, ' +
      'xmllint or a script, and in place of reading a large file. It never writes. To edit a ' +
      'file, Read it first, as editing requires.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const request = input.parse(raw);
      if (active >= MAX_WORKERS) return 'file_inspect is busy with other files. Try again.';
      active++;
      try {
        return await explore(request, workspace, signal);
      } catch (error) {
        if (error instanceof Refusal) return error.message;
        throw error;
      } finally {
        active--;
      }
    },
  };
}
