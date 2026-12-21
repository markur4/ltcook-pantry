/** Reads a text file for `file_inspect`: whole, by its lines, by its functions, or with the parser. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { languageOf, readCode } from '../code/code.js';
import { aboutCode, openText } from './code.js';
import {
  checkCodeInputs,
  checkInputs,
  given,
  modeOf,
  roomFor,
  TOKENS,
  type Input,
} from './input.js';
import type { InspectFormat } from './inspect/adapters.js';
import type { InspectCsvOptions } from './inspect/csv.js';
import type { InspectOptions, InspectResult } from './inspect/engine.js';
import { READ_LINES } from './inspect/limits.js';
import { inspectResponseBudget } from './inspect/response-budget.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import { formatOf } from './parts.js';
import { LARGE, overLimits, runProgram, SMALL, type Program } from './program.js';
import { SMALL_INPUT_BYTES, type Queue } from './queue.js';
import { matchesIn } from './search.js';
import { Refusal } from '../tools/tool.js';
import { InnerFile, MEGABYTE, type FileSource, type Snapshot } from './source.js';

const NO_SUCH_PART = new Set(['section-missing', 'markdown-lines-out-of-range']);

/** A file shorter than this comes back whole, because an overview can be longer than the file. */
export const WHOLE = 4_000;

/**
 * Code and plain text under this number of characters comes back whole, about 300 lines of typical
 * code. In real sessions agents read nearly every line of such files, so a list of functions would
 * only cost one more call.
 */
export const OPENED = 12_000;

const MAX_RESPONSE_BYTES = 16_000;

const CURSOR_SPACE = 128;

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

type WorkerReply = { result: InspectResult } | { diagnostic: { code: string; message: string } };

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
        message: message.replace(READ_LINES, ''),
      })),
    }),
  };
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
        message: `${overLimits(request.options.file, limits)} Search the file with Grep instead.`,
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

export class TextFiles {
  private readonly secret = randomBytes(32);

  constructor(
    private readonly program: Program,
    private readonly queue: Queue,
  ) {}

  async explore(
    source: FileSource,
    request: Input,
    signal: AbortSignal,
    share: number,
  ): Promise<object | string> {
    const { options: { format: named } = {} } = request;
    const { name } = source;
    const { format: made } = source instanceof InnerFile ? source : { format: undefined };
    const most = roomFor(request, share);
    const budgetCharacters = estimateCharacters(Math.min(request.maxOutputTokens ?? TOKENS, share));
    const bytes = await source.size();
    // > A script without an extension names its language in its first line.
    const format = named ?? made ?? formatOf(name);
    const start = format || path.extname(name) ? '' : await source.start();
    const isCode = !named && !made && Boolean(languageOf(name, start));
    const mayBeSmall = !isCode && format !== undefined && bytes < WHOLE * 4;
    if (mayBeSmall) {
      const whole = await this.wholeIfSmall(source, request, share, budgetCharacters);
      if (whole !== undefined) return whole;
    }
    if (isCode || !format) return this.codeOrText(source, request, most, isCode);
    if (format === 'markdown' && request.match !== undefined)
      return this.searchMarkdown(source, request, most);
    return this.parseData(source, request, signal, {
      format,
      made,
      bytes,
      most,
      budgetCharacters,
    });
  }

  /** The text of a short file, or nothing when the call asks for a part or the room is small. */
  private async wholeIfSmall(
    source: FileSource,
    request: Input,
    share: number,
    budgetCharacters: number,
  ): Promise<string | undefined> {
    const { file, maxOutputTokens, ...query } = request;
    if (!Object.values(query).every((value) => value === undefined)) return undefined;
    const { bytes } = await source.read(WHOLE * 4);
    const text = new TextDecoder().decode(bytes);
    if (text.length === 0) return `${file} is empty.`;
    const mayBeWhole = maxOutputTokens === undefined && share >= TOKENS;
    if (text.length < WHOLE && (mayBeWhole || text.length <= budgetCharacters)) return text;
    return undefined;
  }

  /** The lines of the whole text that match, with the function or section around them. */
  private async search(source: FileSource, request: Input, most: number): Promise<string> {
    const { file } = request;
    const { name } = source;
    const { format: made, isRows = false } =
      source instanceof InnerFile ? source : { format: undefined };
    const snapshot = await source.read(LARGEST_CODE);
    const text = new TextDecoder().decode(snapshot.bytes);
    if (text.length === 0) return `${file} is empty.`;
    const isDocument = made === 'markdown';
    const code = made ? undefined : readCode(name, text);
    return matchesIn(
      [{ file, text, code, isDocument, isRows }],
      request.match!,
      most,
      request.limit,
    );
  }

  /** Code, or text without a known format: the whole of it, its outline, a part, or a search. */
  private async codeOrText(
    source: FileSource,
    request: Input,
    most: number,
    isCode: boolean,
  ): Promise<string> {
    const { file, names, around, match, lines } = request;
    // > Text with no known language is read by its lines, so parts of code would be ignored.
    const isShape = request.mode === 'structure';
    if (!isCode && (names || around !== undefined || isShape))
      throw new Refusal(
        `${file} has no known format or language, so \`names\`, \`around\` and \`mode: structure\` do not apply. Read it with \`lines\`, or search it with \`match\`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give \`options.format\`.`,
      );
    checkCodeInputs(request, isCode ? 'Code' : 'Text');
    if (match !== undefined && !isShape) {
      if (names || around !== undefined || lines)
        throw new Refusal(
          '`match` searches the whole file. Leave out `names`, `around` and `lines`.',
        );
      return await this.search(source, request, most);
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
      ? `${shown}\nRead on with \`lines\`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give \`options.format\`.`
      : shown;
  }

  /** `match` in a Markdown document finds lines, and not values as in data. */
  private async searchMarkdown(source: FileSource, request: Input, most: number): Promise<string> {
    const { mode: asked = 'auto', lines, section, paths, cursor } = request;
    if (asked !== 'auto' && asked !== 'find')
      throw new Refusal(
        `\`match\` searches a document by its lines. Leave out \`mode: ${asked}\`.`,
      );
    checkInputs(request, 'markdown')('find');
    const wrong = given({ lines, section, paths, cursor });
    if (wrong.length > 0)
      throw new Refusal(`\`match\` searches the whole file. Leave out ${wrong.join(', ')}.`);
    return await this.search(source, request, most);
  }

  /** Data, or a part of a Markdown document: the parser reads it in a program of its own, page by page. */
  private async parseData(
    source: FileSource,
    request: Input,
    signal: AbortSignal,
    {
      format,
      made,
      bytes,
      most,
      budgetCharacters,
    }: {
      format: InspectFormat;
      made: InspectFormat | undefined;
      bytes: number;
      most: number;
      budgetCharacters: number;
    },
  ): Promise<object | string> {
    const {
      file,
      lines,
      match,
      options: { delimiter, header, numericColumns, document } = {},
    } = request;
    const mode = modeOf(request);
    checkInputs(request, format)(mode);
    const { node, worker, seconds = Infinity } = this.program;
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
      const offset = pageOffset(this.secret, scope, cursor);
      const request = { options: { ...options, offset }, csv };
      const reply = await runWorker(node, worker, snapshot, request, signal, seconds);
      return { reply, scope, stamp: snapshot.stamp };
    };
    const { reply, scope, stamp } = await this.queue.inTurn(bytes, parse, signal);
    signal.throwIfAborted();
    if ((await source.stamp()) !== stamp)
      throw new Refusal(`${file} changed while it was read. Try again.`);

    if ('diagnostic' in reply) {
      const problem = {
        ...{ file, format, entries: [], queryComplete: false, outputOmitted: true, sampled: false },
        diagnostics: [reply.diagnostic],
      };
      // > The file was read, and it has no such part. That is an answer, as for a name in code.
      if (NO_SUCH_PART.has(reply.diagnostic.code)) return problem;
      throw new Refusal(problem);
    }
    const { nextOffset, ...result } = reply.result;
    // > A value is found by its plain text. An expression such as `name|version` is searched by lines.
    // > With a path or a document, lines from elsewhere in the file would be a wrong answer.
    const isAnywhere = paths === undefined && document === undefined;
    const isExpression = match !== undefined && /[|\\*+?^$[\]()]/.test(match);
    if (isExpression && isAnywhere && result.totalMatches === 0 && bytes < LARGEST_CODE)
      return await this.search(source, request, most);
    const output = {
      ...(made ? withoutLines(result) : result),
      ...(nextOffset === undefined ? {} : { cursor: pageToken(this.secret, scope, nextOffset) }),
    };
    // > `section` and `lines` apply to Markdown only, so a data file is told to ask with `paths`.
    const lessBy = format === 'markdown' ? '`section`, `lines` or `limit`' : '`paths` or `limit`';
    if (!inspectResponseBudget(limits).accepts(output))
      throw new Refusal(
        `The answer is larger than \`maxOutputTokens\` allows. Raise it, or ask for less with ${lessBy}.`,
      );
    return output;
  }
}
