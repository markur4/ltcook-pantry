/** Where `file_inspect` reads a file from, and the checks that every file has to pass. */
import { isUtf8 } from 'node:buffer';
import { constants } from 'node:fs';
import { lstat, open, stat } from 'node:fs/promises';
import { checksum, sizeText } from './binary/converted.js';
import { Refusal } from '../tools/tool.js';
import type { InspectFormat } from './inspect/adapters.js';

export const MEGABYTE = 1024 * 1024;

export interface Snapshot {
  bytes: Buffer;
  size: number;
  /** Changes with the file. */
  stamp: string;
}

/** A file on the disk, one that Git keeps in a commit, or one inside a binary file. */
export interface FileSource {
  /** Its path without a revision. The ending tells the format. */
  readonly name: string;
  /** Tells it from every other file. */
  readonly key: string;
  isFolder(): Promise<boolean>;
  size(): Promise<number>;
  /** The first characters, in which a script names its language. */
  start(): Promise<string>;
  /** What changes with the file. Nothing when it cannot be read. */
  stamp(): Promise<string | undefined>;
  read(largest: number): Promise<Snapshot>;
}

/**
 * A file that is no text is refused, with what can be said about it anyway. Both checks work on the
 * bytes, because the text of a large file would double the memory.
 */
export function checkText(file: string, bytes: Buffer): void {
  const problem = !isUtf8(bytes)
    ? 'is not UTF-8 text.'
    : bytes.includes(0)
      ? 'is not a text file.'
      : undefined;
  if (problem)
    throw new Refusal(`${file} ${problem} It has ${sizeText(bytes.length)}, ${checksum(bytes)}`);
}

/** The marks with which Windows programs begin a text of two bytes per character. */
const UTF_16 = { fffe: 'utf-16le', feff: 'utf-16be' } as const;
type Utf16 = (typeof UTF_16)[keyof typeof UTF_16];

/** The text of a file as UTF-8. PowerShell and older Windows programs write UTF-16. */
export function asText(file: string, bytes: Buffer): Buffer {
  const encoding = UTF_16[bytes.toString('hex', 0, 2) as keyof typeof UTF_16];
  const text = encoding && decoded(bytes, encoding);
  if (text) return text;
  checkText(file, bytes); // < What only begins like UTF-16 is described by its own bytes.
  return bytes;
}

/** Nothing for bytes that are no text in this encoding, such as those of a program. */
function decoded(bytes: Buffer, encoding: Utf16): Buffer | undefined {
  try {
    const text = Buffer.from(new TextDecoder(encoding, { fatal: true }).decode(bytes));
    return text.includes(0) ? undefined : text;
  } catch {
    return undefined;
  }
}

/** Why the system did not give a file away. Its own message is left out, because it holds the full path. */
function unreadable(file: string, error: unknown): Refusal {
  const { code } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT' || code === 'ENOTDIR') return new Refusal(`There is no file at ${file}.`);
  if (code === 'EACCES' || code === 'EPERM')
    return new Refusal(`${file} cannot be read: the user of the pantry has no permission for it.`);
  const reason = code && /^E[A-Z0-9]+$/.test(code) ? ` (${code})` : ''; // < Such as EBUSY or EIO.
  return new Refusal(`${file} cannot be read${reason}.`);
}

export const changedMeanwhile = (file: string) =>
  new Refusal(`${file} changed while it was read. Try again.`);

/** The first characters are enough for the line in which a script names its language. */
const START = 200;
const SEARCHED = 'Search it with Grep, or read it with Read and offset and limit.';

export class DiskFile implements FileSource {
  readonly name: string;

  /** @param file How the agent names it. @param key The path under which this process reads it. */
  constructor(
    private readonly file: string,
    readonly key: string,
  ) {
    this.name = file;
  }

  async isFolder(): Promise<boolean> {
    return (await stat(this.key).catch(() => undefined))?.isDirectory() ?? false;
  }

  async isLink(): Promise<boolean> {
    return (await lstat(this.key).catch(() => undefined))?.isSymbolicLink() ?? false;
  }

  async size(): Promise<number> {
    const found = await stat(this.key).catch((error: unknown) => {
      throw unreadable(this.file, error);
    });
    // > Only a regular file is opened: reading a pipe or a device could wait forever.
    if (!found.isFile()) throw new Refusal(`${this.file} is not a file.`);
    return found.size;
  }

  async start(): Promise<string> {
    return (await this.part(0, START)).toString('utf8');
  }

  /** Some bytes of the file, or fewer where it ends. */
  async part(from: number, length: number): Promise<Buffer> {
    const handle = await this.open();
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  /** Without O_NONBLOCK, a pipe swapped in after the check would block for ever. */
  private open() {
    return open(this.key, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(
      (error: unknown) => {
        throw unreadable(this.file, error);
      },
    );
  }

  async stamp(): Promise<string | undefined> {
    return (await this.state())?.stamp;
  }

  /** What identifies the state of the file. */
  private async state(): Promise<{ stamp: string; size: number } | undefined> {
    const found = await stat(this.key, { bigint: true }).catch(() => undefined);
    if (!found) return undefined;
    const { dev, ino, size, mtimeNs, ctimeNs } = found;
    return { stamp: [dev, ino, size, mtimeNs, ctimeNs].join(':'), size: Number(size) };
  }

  async read(largest: number): Promise<Snapshot> {
    const snapshot = await this.bytes(largest, SEARCHED);
    return { ...snapshot, bytes: asText(this.file, snapshot.bytes) };
  }

  /** The whole file, whatever it holds. @param hint What else can be done with a larger one. */
  async bytes(largest: number, hint = ''): Promise<Snapshot> {
    const { file } = this;
    await this.size();
    let bytes: Buffer;
    const before = await this.state();
    if (!before) throw changedMeanwhile(file); // < It was there a moment ago.
    const { size } = before;
    if (size > largest)
      throw new Refusal(
        `${file} has ${size.toLocaleString('en-US')} bytes. file_inspect reads up to ${largest / MEGABYTE} MiB of this format. ${hint}`.trim(),
      );
    const handle = await this.open();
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
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw unreadable(file, error);
    } finally {
      await handle.close();
    }
    if ((await this.stamp()) !== before.stamp || bytes.length !== size)
      throw changedMeanwhile(file);
    return { bytes, ...before };
  }
}

/** A file in an archive, or the text that a binary file was turned into. It changes when that file does. */
export class InnerFile implements FileSource {
  readonly key: string;
  /** For a converted file, whose own name tells another format. */
  readonly format?: InspectFormat;
  /** Each line of a converted file is a complete row. */
  readonly isRows?: boolean;

  /** @param file How the agent names it. @param state The stamp of the outer file when it was read. */
  constructor(
    private readonly outer: FileSource,
    private readonly state: string,
    readonly file: string,
    readonly name: string,
    readonly content: Buffer,
    converted: { format?: InspectFormat; isRows?: boolean | undefined } = {},
  ) {
    this.key = `${outer.key}\n${file}`;
    if (converted.format) this.format = converted.format;
    if (converted.isRows) this.isRows = true;
  }

  async isFolder(): Promise<boolean> {
    return false;
  }

  async size(): Promise<number> {
    return this.content.length;
  }

  async start(): Promise<string> {
    return this.content.toString('utf8', 0, START);
  }

  stamp(): Promise<string | undefined> {
    return this.outer.stamp();
  }

  async read(largest: number): Promise<Snapshot> {
    const { content, file } = this;
    const size = content.length;
    if (size > largest)
      throw new Refusal(
        `${file} has ${sizeText(size)}. file_inspect reads up to ${largest / MEGABYTE} MiB of such a file. Unpack it to search it with Grep.`,
      );
    return { bytes: asText(file, content), size, stamp: this.state };
  }
}
