/** Reads a ZIP file, which is also the container of Office files and of Python wheels. */
import { inflateRawSync } from 'node:zlib';
import { InspectParseError } from '../inspect/parse-error.js';

export interface ZipEntry {
  name: string;
  /** Bytes after unpacking, as the list of contents states them. */
  size: number;
  /** What a link in a tar archive points to. */
  target?: string;
  read(): Buffer;
}

/** A small file can unpack to many gigabytes, so all reads of one file share this. */
const MOST_UNPACKED = 400 * 1024 * 1024;
const MOST_ENTRIES = 200_000;

const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const LISTED = 0x02014b50;
const STORED = 0;
const DEFLATED = 8;
/** The list of contents ends with a comment of at most this length. */
const LONGEST_COMMENT = 0xffff;

const broken = () =>
  new InspectParseError('invalid-document', 'The file is not a complete ZIP file.');

/** The contents by name, in the order of the file. */
export function readZip(bytes: Buffer): Map<string, ZipEntry> {
  try {
    return entriesOf(bytes);
  } catch (error) {
    // > A cut or damaged file points outside of itself.
    if (error instanceof RangeError) throw broken();
    throw error;
  }
}

function entriesOf(bytes: Buffer): Map<string, ZipEntry> {
  const { count, start } = listOf(bytes);
  if (count > MOST_ENTRIES)
    throw new InspectParseError('structure-limit', `The archive has ${count} files.`);
  const entries = new Map<string, ZipEntry>();
  let left = MOST_UNPACKED;
  let at = start;
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(at) !== LISTED) throw broken();
    const isEncrypted = (bytes.readUInt16LE(at + 8) & 1) === 1;
    const method = bytes.readUInt16LE(at + 10);
    const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
    const extraEnd = nameEnd + bytes.readUInt16LE(at + 30);
    const name = bytes.toString('utf8', at + 46, nameEnd);
    const { size, packed, offset } = sizesOf(bytes, at, bytes.subarray(nameEnd, extraEnd));
    entries.set(name, {
      name,
      size,
      read() {
        if (isEncrypted)
          throw new InspectParseError('encrypted', `${name} is protected with a password.`);
        if (method !== STORED && method !== DEFLATED)
          throw new InspectParseError(
            'unsupported-construct',
            `${name} is packed with method ${method}, which file_inspect does not read.`,
          );
        const from =
          offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
        const data = bytes.subarray(from, from + packed);
        if (size > left)
          throw new InspectParseError('structure-limit', `${name} is too large after unpacking.`);
        const text = method === STORED ? data : unpack(data, size);
        // !! A hostile file states a small size and unpacks to a large one.
        if (text.length !== size) throw broken();
        left -= size;
        return text;
      },
    });
    at = extraEnd + bytes.readUInt16LE(at + 32);
  }
  return entries;
}

function unpack(data: Buffer, size: number): Buffer {
  try {
    return inflateRawSync(data, { maxOutputLength: Math.max(1, size) });
  } catch {
    throw broken();
  }
}

/** Where the list of contents starts, which the end of the file says. */
function listOf(bytes: Buffer): { count: number; start: number } {
  const first = Math.max(0, bytes.length - 22 - LONGEST_COMMENT);
  for (let at = bytes.length - 22; at >= first; at--) {
    if (bytes.readUInt32LE(at) !== END) continue;
    const count = bytes.readUInt16LE(at + 10);
    const start = bytes.readUInt32LE(at + 16);
    const isLarge = count === 0xffff || start === 0xffffffff;
    if (!isLarge || at < 20 || bytes.readUInt32LE(at - 20) !== LOCATOR_64) return { count, start };
    const end = Number(bytes.readBigUInt64LE(at - 12));
    if (bytes.readUInt32LE(end) !== END_64) throw broken();
    return {
      count: Number(bytes.readBigUInt64LE(end + 32)),
      start: Number(bytes.readBigUInt64LE(end + 48)),
    };
  }
  throw broken();
}

/** Sizes that need more than 32 bits stand in an extra field, in this order and only if needed. */
function sizesOf(bytes: Buffer, at: number, extra: Buffer) {
  let packed = bytes.readUInt32LE(at + 20);
  let size = bytes.readUInt32LE(at + 24);
  let offset = bytes.readUInt32LE(at + 42);
  for (let from = 0; from + 4 <= extra.length; from += 4 + extra.readUInt16LE(from + 2)) {
    if (extra.readUInt16LE(from) !== 1) continue;
    let next = from + 4;
    const large = (value: number) => {
      if (value !== 0xffffffff) return value;
      next += 8;
      return Number(extra.readBigUInt64LE(next - 8));
    };
    size = large(size);
    packed = large(packed);
    offset = large(offset);
    break;
  }
  return { size, packed, offset };
}
