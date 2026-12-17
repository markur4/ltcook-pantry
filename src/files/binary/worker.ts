/**
 * Reads one binary file that `file_inspect` sends, apart from the server. A damaged or hostile file can
 * then only end this program.
 */
import { readFileSync, writeSync } from 'node:fs';
import { InspectParseError } from '../inspect/parse-error.js';
import {
  isTar,
  listArchive,
  memberOf,
  readTar,
  textsIn,
  unpackGzip,
  type Archive,
} from './archive.js';
import { sizeText, type Converted } from './converted.js';
import { readImage } from './image.js';
import { isStatement, type BinaryKind } from './kinds.js';
import { mainPart, type Parts } from './office.js';
import { readPdf } from './pdf.js';
import { readSafetensors } from './safetensors.js';
import { aboutWorkbook, readWorkbook } from './sheet.js';
import { readSlides } from './slides.js';
import { readSheets, readSqlite } from './sqlite.js';
import { readWord } from './word.js';
import { readZip } from './zip.js';

export interface BinaryRequest {
  kind: BinaryKind;
  /** Only SQLite opens the file itself. All others get its bytes. */
  where?: string;
  name: string;
  size: number;
  /** An archive: the one file inside that is wanted. */
  member?: string | undefined;
  paths?: string[] | undefined;
  /** An archive: give the texts of all files, for a search. */
  isSearch?: boolean;
  /** A workbook: a path is the name of a sheet, and its rows are wanted as they are. */
  isPlain?: boolean;
  limit?: number | undefined;
  header?: boolean | undefined;
  /** Characters that a finished answer may have. */
  most: number;
}

export type BinaryReply =
  | { answer: string }
  | { converted: Converted }
  /** One file from an archive, in Base64. */
  | { member: { name: string; content: string } }
  /** For a search, with the number of files that are not among the texts. */
  | { texts: { file: string; text: string }[]; others: number }
  | { problem: string };

/** A larger file inside an archive is hardly one to read. */
const LARGEST_MEMBER = 50 * 1024 * 1024;
/** One packed file goes to the server as Base64, which is a third longer, and the server takes 256 MiB. */
const LARGEST_PACKED = 190 * 1024 * 1024;

async function reply(request: BinaryRequest, bytes: Buffer): Promise<BinaryReply> {
  switch (request.kind) {
    case 'image':
      return { converted: readImage(bytes) };
    case 'pdf':
      return { converted: await readPdf(bytes) };
    case 'safetensors':
      return { converted: readSafetensors(bytes, request.size) };
    case 'sqlite':
      return { answer: readSqlite(request.where!, request) };
    case 'tar':
      return fromArchive(readTar(bytes), request, 'tar archive');
    case 'gzip': {
      const content = unpackGzip(bytes);
      if (isTar(content)) return fromArchive(readTar(content), request, 'tar archive');
      if (content.length > LARGEST_PACKED)
        throw new InspectParseError('structure-limit', 'The file is too large after unpacking.');
      const name = request.name.replace(/\.gz$/i, '');
      return { member: { name, content: content.toString('base64') } };
    }
    case 'zip': {
      const parts = readZip(bytes);
      return office(parts, request) ?? fromArchive(parts, request, 'ZIP archive');
    }
  }
}

function office(parts: Parts, request: BinaryRequest): BinaryReply | undefined {
  const main = mainPart(parts);
  if (main?.startsWith('xl/')) {
    const sheets = readWorkbook(parts, main, request.header);
    const isTable = (path: string) =>
      isStatement(path) || (request.isPlain && sheets.some(({ name }) => name === path));
    return request.paths?.every(isTable)
      ? { answer: readSheets(sheets, request) }
      : { converted: aboutWorkbook(parts, sheets) };
  }
  if (main?.startsWith('word/')) return { converted: readWord(parts, main) };
  if (main?.startsWith('ppt/')) return { converted: readSlides(parts, main) };
  return undefined;
}

function fromArchive(
  archive: Archive,
  { member: wanted, paths, isSearch, size, most }: BinaryRequest,
  kind: string,
): BinaryReply {
  // > An agent may also name the file in `paths`, where a folder takes globs.
  const only = wanted ?? (paths?.length === 1 ? paths[0] : undefined);
  const member = only === undefined ? undefined : memberOf(archive, only);
  if (wanted !== undefined && !member)
    throw new InspectParseError(
      'path-missing',
      `It holds no file ${JSON.stringify(wanted)}, or several that end so. List its files without a part.`,
    );
  if (member) {
    if (member.size > LARGEST_MEMBER)
      throw new InspectParseError(
        'structure-limit',
        `${member.name} has ${sizeText(member.size)}, which is too large to read here.`,
      );
    return { member: { name: member.name, content: member.read().toString('base64') } };
  }
  if (isSearch) return textsIn(archive, paths);
  return { answer: listArchive(archive, `${kind}, ${sizeText(size)}`, paths, most) };
}

// !! A library that prints a warning would break the answer on the standard output.
console.log = console.error;
const input = readFileSync(0);
const end = input.indexOf('\n');
const request = JSON.parse(input.toString('utf8', 0, end)) as BinaryRequest;
let answer: BinaryReply;
try {
  answer = await reply(request, input.subarray(end + 1));
} catch (error) {
  answer = {
    problem:
      error instanceof InspectParseError
        ? error.message
        : 'The file is damaged, or has an unusual form.',
  };
}
const output = Buffer.from(JSON.stringify(answer));
for (let at = 0; at < output.length;) at += writeSync(1, output, at);
