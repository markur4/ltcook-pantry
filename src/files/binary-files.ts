/** Reads a binary file for `file_inspect`, and keeps what it became for the next question. */
import { readCode } from '../code/code.js';
import { fitted } from '../code/outline.js';
import { plural } from '../tools/words.js';
import { sizeText, type Converted } from './binary/converted.js';
import { binaryKind, isStatement, START, type BinaryKind } from './binary/kinds.js';
import { LONGEST_HEADER } from './binary/safetensors.js';
import type { BinaryReply, BinaryRequest } from './binary/worker.js';
import { aboutDocument } from './code.js';
import { given, roomFor, type Input } from './input.js';
import { inspectMemberPath, MAX_INSPECT_SELECTORS } from './inspect/selectors.js';
import { isArchive, withPart } from './parts.js';
import { LARGE, overLimits, runProgram, type Program } from './program.js';
import type { Queue } from './queue.js';
import { matchesIn, type Searched } from './search.js';
import { Refusal } from '../tools/tool.js';
import { changedMeanwhile, DiskFile, InnerFile, MEGABYTE } from './source.js';
import { OPENED, type TextFiles } from './text-files.js';

const LARGEST_BINARY = 200 * MEGABYTE;

/** What a binary file may become as text, with the marks that JSON adds. */
const LARGEST_CONVERTED = 256 * MEGABYTE;

/** Converted files that stay in memory for the next question, and their characters in total. */
const KEPT = { files: 4, characters: 30_000_000 };

/** The header of a safetensors file. The weights behind it can have many gigabytes. */
async function headerOf(source: DiskFile): Promise<Buffer> {
  const { name } = source;
  return source.part(8, headerLength(name, await source.part(0, 8), await source.size()));
}

/** How long the header is, as the first eight bytes say. */
function headerLength(file: string, start: Buffer, size: number): number {
  const length = start.length < 8 ? Infinity : Number(start.readBigUInt64LE());
  if (8 + length > size) throw new Refusal(`${file} is not a complete safetensors file.`);
  if (length > LONGEST_HEADER)
    throw new Refusal(
      `The header of ${file} has ${sizeText(length)}, and file_inspect reads up to ${LONGEST_HEADER / MEGABYTE} MiB of it.`,
    );
  return length;
}

/** The header of a safetensors file inside an archive. */
function headerIn(file: string, content: Buffer): Buffer {
  return content.subarray(8, 8 + headerLength(file, content, content.length));
}

/** The files inside an archive, each with the name that opens it. */
export const textsOf = (
  file: string,
  texts: readonly { file: string; text: string }[],
): Searched[] =>
  texts.map(({ file: name, text }) => ({
    ...{ file: `${file}:${name}`, text },
    code: readCode(name, text),
  }));

/** Kept free for `notUnpacked`. */
const NOT_UNPACKED = 200;

/** What a search in an archive left out. */
export const notUnpacked = (others: number) =>
  `Not searched: ${plural(others, 'file')} inside, too large for a search, not readable, or likely to hold secrets. Open one with its path after a colon.`;

export function overviewOf(file: string, { facts, format, text }: Converted, most: number): string {
  if (format === 'markdown') return aboutDocument(file, facts, text, Math.min(most, OPENED), most);
  const lines = [`${file}: ${facts[0]}`, ...facts.slice(1)];
  return fitted(lines, most, 'lines', 'Raise `maxOutputTokens`, or read a part with `paths`.');
}

/** A mode that works on rows gets those of the sheet, or of all sheets. */
function rowPaths(
  sheets: readonly string[],
  { mode = 'auto', paths }: Partial<Input>,
  part: string | undefined,
): string[] | undefined {
  const joined = paths?.find((path) => /&&|\|\|/.test(path));
  if (joined !== undefined) {
    const sheet = sheets.find((name) => name === part || joined.includes(name)) ?? sheets[0];
    const example = `select * from "${sheet}" where "First" = 'a' and "Second" > 5`;
    throw new Refusal(
      `A path compares only one column. Ask with SQL in its place, without \`mode\` and \`fields\`: ${JSON.stringify({ paths: [example] })}`,
    );
  }
  const asked = paths ?? (part === undefined ? undefined : [part]);
  if (!['select', 'profile', 'aggregate'].includes(mode)) return asked;
  return (asked ?? sheets.slice(0, MAX_INSPECT_SELECTORS)).map((path) => {
    if (!sheets.includes(path)) return path;
    return `${inspectMemberPath('$', path)}.rows${mode === 'profile' ? '' : '[*]'}`;
  });
}

export class BinaryFiles {
  private readonly converted = new Map<string, Converted>();

  constructor(
    private readonly program: Program,
    private readonly queue: Queue,
    private readonly texts: TextFiles,
  ) {}

  /** What a binary file holds. The same file is converted only once while an agent asks on. */
  async contentOf(
    source: DiskFile | InnerFile,
    size: number,
    kind: BinaryKind,
    { file, part, paths, match, limit, options, mode, fields }: Partial<Input> & { file: string },
    most: number,
    signal: AbortSignal,
  ): Promise<{ reply: Exclude<BinaryReply, { problem: string }>; state: string }> {
    const { node, worker, seconds = Infinity } = this.program;
    if (!worker) throw new Error('The packaged reader for binary files is missing.');
    const header = options?.header;
    // > Some agents always name a mode, and `auto` asks for nothing special.
    const isPlain = (!mode || mode === 'auto' || mode === 'get') && !match && !fields;
    const request: BinaryRequest = {
      ...{ kind, where: source.key, name: source.name, size, most, header, limit, isPlain },
      ...(isArchive(kind) && { member: part, isSearch: match !== undefined }),
      paths: paths ?? (part === undefined ? undefined : [part]),
    };
    const bytesOf = async () => {
      if (source instanceof InnerFile) {
        if (kind === 'sqlite')
          throw new Refusal(`${file} is a database in an archive. Unpack it first.`);
        return kind === 'safetensors' ? headerIn(file, source.content) : source.content;
      }
      // > SQLite opens its file itself, and takes only the pages that it needs.
      if (kind === 'sqlite') return Buffer.alloc(0);
      return kind === 'safetensors' ? headerOf(source) : (await source.bytes(LARGEST_BINARY)).bytes;
    };
    const lookUp = async () => {
      const state = await source.stamp();
      if (state === undefined) throw changedMeanwhile(file); // < It was there a moment ago.
      // > What came out of an older archive must not be kept for the newer one.
      if (source instanceof InnerFile && source.state !== state) throw changedMeanwhile(file);
      const key = JSON.stringify([source.key, state, header]);
      const known = this.converted.get(key);
      // > SQL is answered by the program, and not from the text of the workbook.
      const isAsked = known?.sheets && request.paths;
      return { state, key, kept: known && !isAsked ? { converted: known } : undefined };
    };
    // > What is kept needs no reading, so it does not wait for the large files of other calls.
    const now = await lookUp();
    if (now.kept) return { reply: now.kept, state: now.state };
    const read = async () => {
      signal.throwIfAborted();
      // > Another call may have converted the file while this one waited.
      const { state, key, kept } = await lookUp();
      if (kept) return { reply: kept, state };
      const bytes = await bytesOf();
      const limits = {
        ...{ megabytes: LARGE.megabytes, output: LARGEST_CONVERTED },
        seconds: Math.min(LARGE.seconds, seconds),
      };
      const reply = await runProgram<BinaryReply>(node, worker, request, bytes, limits, signal);
      signal.throwIfAborted();
      if (!reply)
        throw new Refusal(`${overLimits(file, limits)} A script of your own may take more.`);
      if ((await source.stamp()) !== state) throw changedMeanwhile(file);
      if ('problem' in reply) throw new Refusal(`${file}: ${reply.problem}`);
      if ('converted' in reply) this.keep(key, reply.converted);
      return { reply, state };
    };
    // > A small file can unpack to a large one, and each reader may take the memory for a large file. Only
    // > SQLite reads no more than it needs.
    return this.queue.inTurn(kind === 'sqlite' ? size : Infinity, read, signal);
  }

  private keep(key: string, made: Converted): void {
    const { converted } = this;
    converted.set(key, made);
    let length = [...converted.values()].reduce((sum, { text }) => sum + text.length, 0);
    for (const [oldest, { text }] of converted) {
      if (converted.size <= KEPT.files && length <= KEPT.characters) break;
      converted.delete(oldest);
      length -= text.length;
    }
  }

  async explore(
    source: DiskFile | InnerFile,
    size: number,
    kind: BinaryKind,
    request: Input,
    signal: AbortSignal,
    share: number,
  ): Promise<object | string> {
    const { file } = request;
    const most = roomFor(request, share);
    const { reply, state } = await this.contentOf(source, size, kind, request, most, signal);
    if ('answer' in reply) {
      const { file: _, part, paths, limit, maxOutputTokens, options, mode, ...others } = request;
      const wrong = given(others);
      if (mode && !['auto', 'get', 'select'].includes(mode)) wrong.push(`\`mode: ${mode}\``);
      if (wrong.length > 0)
        throw new Refusal(
          `${wrong.join(', ')} cannot be used here. ` +
            (kind === 'sqlite' || part || paths?.some(isStatement)
              ? 'Ask with a `select` statement in `paths`.'
              : 'Name a file inside after a colon.'),
        );
      return `${file}: ${reply.answer}`;
    }
    if ('texts' in reply) {
      const texts = textsOf(file, reply.texts);
      const found =
        texts.length === 0
          ? `${file} holds no text to search${request.paths ? ' in these paths' : ''}.`
          : matchesIn(texts, request.match!, most - NOT_UNPACKED, request.limit);
      return reply.others === 0 ? found : `${found}\n${notUnpacked(reply.others)}`;
    }
    if ('member' in reply) {
      const { name, content } = reply.member;
      const bytes = Buffer.from(content, 'base64');
      // > A single packed file is the file itself, so its name does not change.
      const isWhole = kind === 'gzip' && name === source.name.replace(/\.gz$/i, '');
      const inside = isWhole ? file : `${file}:${name}`;
      const found = new InnerFile(source, state, inside, name, bytes);
      const { part, paths, ...rest } = request;
      const isNamed = part !== undefined;
      const own = isWhole && isNamed ? withPart(name, ':', part) : [];
      if (own.length > 1)
        throw new Refusal(`${file} is one packed file. Name one part of it in each call.`);
      const next: Input = isWhole
        ? { ...rest, ...(paths && { paths }), ...own[0], file }
        : { ...rest, ...(isNamed && paths && { paths }), file: inside };
      const inner = binaryKind(name, bytes.subarray(0, START));
      // !! A file can be made so that it unpacks to itself, and this would never end.
      if (isWhole && inner === 'gzip')
        throw new Refusal(`${file} is packed twice with gzip. Unpack it first.`);
      return inner
        ? this.explore(found, bytes.length, inner, next, signal, share)
        : this.texts.explore(found, next, signal, share);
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
    const made = new InnerFile(source, state, file, source.name, Buffer.from(text), {
      format,
      isRows,
    });
    return this.texts.explore(made, { ...query, file, maxOutputTokens, paths }, signal, share);
  }
}
