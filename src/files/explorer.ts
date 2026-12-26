/** Reads one file or folder for `file_inspect`, with the reader that its content needs. */
import { readCode } from '../code/code.js';
import { sizeText } from './binary/converted.js';
import { BinaryFiles, notUnpacked, overviewOf, textsOf } from './binary-files.js';
import type { FolderReader } from './folder.js';
import { checkCodeInputs, CODE_TOKENS, isSearch, roomFor, type Input } from './input.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import { isArchive, kindOf, placeOf, sourceOf, type Call } from './parts.js';
import type { Searched } from './search.js';
import { Refusal } from '../tools/tool.js';
import { DiskFile, MEGABYTE } from './source.js';
import type { TextFiles } from './text-files.js';

/** A question ranks every part of a file, which takes longer than reading it. */
const LARGEST_QUESTIONED = 2 * MEGABYTE;

/** An archive gives its texts only to a search, so a question asks with a pattern that fits them all. */
const ALL_TEXTS = '';

export class Explorer {
  constructor(
    private readonly folders: FolderReader,
    private readonly texts: TextFiles,
    private readonly binaries: BinaryFiles,
  ) {}

  async explore(request: Input, call: Call, share = Infinity): Promise<object | string> {
    const { signal, checkout } = call;
    const { file, names, around, lines, match, paths } = request;
    const source = sourceOf(file, call);
    if (await source.isFolder()) {
      if (names || around !== undefined || lines)
        throw new Refusal(
          `${file} is a folder. Name a file to read a part of it, or use code_trace to find where something is declared.`,
        );
      checkCodeInputs(request, 'A folder');
      const place = placeOf(file, call.home);
      const about = { folder: file, match, paths, most: roomFor(request, share) };
      return match !== undefined && isSearch(request)
        ? this.folders.search(place, { ...about, match, limit: request.limit }, signal)
        : this.folders.read(place, { ...about, checkout }, signal);
    }
    // > No text under this number of characters has more bytes.
    const size = await source.size();
    const kind = request.options?.format ? undefined : await kindOf(source);
    return kind
      ? this.binaries.explore(source as DiskFile, size, kind, request, signal, share)
      : this.texts.explore(source, request, signal, share);
  }

  /** The texts of a file or folder, for a question. */
  async sourcesOf(
    file: string,
    paths: readonly string[] | undefined,
    call: Call,
  ): Promise<
    { written: Searched[]; others: number; isFolder?: boolean } & ({} | { overview: string })
  > {
    const source = sourceOf(file, call);
    if (await source.isFolder()) {
      const place = placeOf(file, call.home);
      const found = await this.folders.sources(place, { folder: file, paths }, call.signal);
      if ('problem' in found) throw new Refusal(found.problem);
      return { ...found, isFolder: true };
    }
    const size = await source.size();
    const kind = await kindOf(source);
    if (kind && source instanceof DiskFile) {
      const most = estimateCharacters(CODE_TOKENS);
      const asked = isArchive(kind)
        ? { file, paths: paths && [...paths], match: ALL_TEXTS }
        : { file };
      const { reply } = await this.binaries.contentOf(source, size, kind, asked, most, call.signal);
      if ('texts' in reply) {
        const found = { written: textsOf(file, reply.texts), others: 0 };
        if (reply.others === 0) return found;
        return { ...found, overview: `${file}: ${notUnpacked(reply.others)}` };
      }
      if ('answer' in reply)
        return { written: [], others: 0, overview: `${file}: ${reply.answer}` };
      if ('member' in reply)
        throw new Refusal(`${file} is one packed file. Open it without a question.`);
      const { format, text } = reply.converted;
      if (format === 'markdown') return { written: [{ file, text, isDocument: true }], others: 0 };
      // > A question to a table starts with what the table holds.
      return { written: [], others: 0, overview: overviewOf(file, reply.converted, most) };
    }
    if (size > LARGEST_QUESTIONED)
      throw new Refusal(
        `${file} has ${sizeText(size)}, and a question reads up to ${LARGEST_QUESTIONED / MEGABYTE} MiB of a file. Search it with \`match\`.`,
      );
    const { bytes } = await source.read(LARGEST_QUESTIONED);
    const text = new TextDecoder().decode(bytes);
    return { written: [{ file, text, code: readCode(file, text) }], others: 0 };
  }
}
