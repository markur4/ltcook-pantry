/**
 * Writes a new folder completely or not at all. The files are written to a folder beside it with
 * another name, which then takes its name. When something fails, only what the call made is removed.
 * A file is given as bytes, or as a file to copy, which is read in parts and checked.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Refusal } from '../tools/tool.js';

/** A file of this computer whose copy goes into the new folder. */
export interface CopiedFile {
  /** The path under which this process reads it. */
  path: string;
  /** How the agent names it. */
  shown: string;
  /** What it must still have when it is copied, in lower case. */
  sha256: string;
}

export type NewFile = {
  /** Its path below the folder, with `/` between the parts. */
  name: string;
} & ({ bytes: Uint8Array } | { copy: CopiedFile });

/** The folder as the agent named it, and as this process writes it. */
export interface NewFolder {
  name: string;
  folder: string;
}

/** Milliseconds before each new attempt to rename. */
const PAUSES = [50, 200, 800];

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** A file is read in parts of this size, so that a large one does not fill the memory. */
const PART = 1024 * 1024;

/**
 * Reads a regular file in parts and hashes it.
 * @param take Gets each part, which is valid only until the promise that it returns is kept.
 * @returns The SHA-256 of all parts.
 * @throws The error of the system, and one with the code `ENOTFILE` for what is no regular file.
 */
export async function hashOfFile(
  file: string,
  signal: AbortSignal,
  take?: (part: Buffer) => Promise<void> | void,
): Promise<string> {
  // > Without O_NONBLOCK, a pipe swapped in after a check would block for ever. O_NOFOLLOW refuses
  // > a link that was swapped in. Windows has neither.
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(file, flags);
  try {
    if (!(await handle.stat()).isFile())
      throw Object.assign(new Error('Not a regular file.'), { code: 'ENOTFILE' });
    const digest = createHash('sha256');
    const buffer = Buffer.allocUnsafe(PART);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, PART);
      if (bytesRead === 0) return digest.digest('hex');
      const part = buffer.subarray(0, bytesRead);
      digest.update(part);
      await take?.(part);
    }
  } finally {
    await handle.close();
  }
}

/**
 * Copies one file in parts, and hashes what it copies. It never links.
 * @throws A `Refusal` when the source cannot be read or is no longer the selected one, and the
 * error of the system when the copy cannot be written.
 */
async function copyInto(
  place: string,
  { path: source, shown, sha256 }: CopiedFile,
  folder: string,
  signal: AbortSignal,
): Promise<void> {
  const copy = await open(place, 'wx');
  let isWriting = false;
  let found: string;
  try {
    found = await hashOfFile(source, signal, async (part) => {
      isWriting = true;
      await copy.writeFile(part);
      isWriting = false;
    });
  } catch (error) {
    if (isWriting) throw error;
    signal.throwIfAborted();
    throw new Refusal(
      `${shown} could not be read (${codeOf(error) ?? 'unknown error'}), ` +
        `so ${folder} was not made.`,
    );
  } finally {
    await copy.close();
  }
  if (found !== sha256)
    throw new Refusal(`${shown} changed after it was checked, so ${folder} was not made.`);
}

/** @throws A `Refusal` when something has the name already, also a link that leads nowhere. */
export async function checkNew({ name, folder }: NewFolder): Promise<void> {
  try {
    await lstat(folder);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return;
    throw notWritten(name, error);
  }
  throw new Refusal(`${name} exists. Give the path of a new folder. Nothing was written.`);
}

const notWritten = (name: string, error: unknown) =>
  new Refusal(`${name} could not be written (${codeOf(error) ?? 'unknown error'}).`);

/** Makes one folder unless it is there already. Adds what it made to `made`, the deepest first. */
async function makeFolder(folder: string, made: string[]): Promise<void> {
  try {
    await mkdir(folder);
    made.unshift(folder);
  } catch (error) {
    // > The error does not tell: for the root of a drive that exists, Windows answers EPERM.
    const isFolder = await stat(folder).then(
      (found) => found.isDirectory(),
      () => false,
    );
    if (!isFolder) throw error;
  }
}

/**
 * Makes a folder and those above it that are missing. `made` also names those that were made before
 * an error, so that the caller can remove them.
 */
async function makeFolders(folder: string, made: string[]): Promise<void> {
  try {
    await makeFolder(folder, made);
  } catch (error) {
    const above = path.dirname(folder);
    if (codeOf(error) !== 'ENOENT' || above === folder) throw error;
    await makeFolders(above, made);
    await makeFolder(folder, made);
  }
}

/**
 * Gives the draft its name. On Windows, a virus scanner that still reads a new file blocks its
 * folder for a moment, so a blocked rename is tried again.
 */
async function renameDraft(draft: string, target: NewFolder): Promise<void> {
  for (const pause of [...PAUSES, undefined]) {
    // > Linux would rename the draft over an empty folder that appeared meanwhile.
    await checkNew(target);
    try {
      return await rename(draft, target.folder);
    } catch (error) {
      const isBlocked = ['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error) ?? '');
      if (process.platform !== 'win32' || !isBlocked || pause === undefined) throw error;
      await wait(pause);
    }
  }
}

/**
 * @param files Their names must be distinct and lie inside the folder, which the caller checks.
 * Each copy is read back before the folder gets its name.
 * @throws A `Refusal` when the folder exists, a file cannot be written, or a file to copy cannot be
 * read or is not the selected one. Nothing remains then, or the message names the draft that could
 * not be removed.
 */
export async function writeNewFolder(
  target: NewFolder,
  files: readonly NewFile[],
  signal: AbortSignal,
): Promise<void> {
  const { name, folder } = target;
  const parent = path.dirname(folder);
  const draft = path.join(
    parent,
    `.${path.basename(folder)}.${randomBytes(4).toString('hex')}.tmp`,
  );
  const made: string[] = [];
  let hasDraft = false;
  try {
    await makeFolders(parent, made);
    await mkdir(draft);
    hasDraft = true; // < Only from here on does the draft belong to this call.
    const placeOf = (file: NewFile) => path.join(draft, ...file.name.split('/'));
    for (const file of files) {
      signal.throwIfAborted();
      const place = placeOf(file);
      await mkdir(path.dirname(place), { recursive: true });
      if ('copy' in file) await copyInto(place, file.copy, name, signal);
      else await writeFile(place, file.bytes, { flag: 'wx' });
    }
    // > Read back once, so that a copy that changed on the way never gets the folder's name.
    for (const file of files)
      if ('copy' in file && (await hashOfFile(placeOf(file), signal)) !== file.copy.sha256)
        throw new Refusal(
          `The copy of ${file.copy.shown} was not read back as written, so ${name} was not made.`,
        );
    await renameDraft(draft, target);
  } catch (error) {
    // > What blocks a rename on Windows blocks the removal too, so it is also tried again.
    const removal = { recursive: true, force: true, maxRetries: 4, retryDelay: 100 };
    const isLeft =
      hasDraft &&
      (await rm(draft, removal).then(
        () => false,
        () => true,
      ));
    // < `rmdir` removes only an empty folder, so what others put there stays.
    for (const empty of made) await rmdir(empty).catch(() => undefined);
    signal.throwIfAborted();
    const refusal = error instanceof Refusal ? error : notWritten(name, error);
    if (!isLeft) throw refusal;
    throw new Refusal(
      `${refusal.message} The unfinished folder ${path.basename(draft)} remains beside it.`,
    );
  }
}
