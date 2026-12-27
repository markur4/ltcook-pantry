/**
 * Writes a new folder completely or not at all. The files are written to a folder beside it with
 * another name, which then takes its name. When something fails, only what the call made is removed.
 */
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Refusal } from '../tools/tool.js';

export interface NewFile {
  /** Its path below the folder, with `/` between the parts. */
  name: string;
  bytes: Uint8Array;
}

/** The folder as the agent named it, and as this process writes it. */
export interface NewFolder {
  name: string;
  folder: string;
}

/** Milliseconds before each new attempt to rename. */
const PAUSES = [50, 200, 800];

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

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
 * @throws A `Refusal` when the folder exists or a file cannot be written. Nothing remains then, or
 * the message names the draft that could not be removed.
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
    for (const file of files) {
      signal.throwIfAborted();
      const place = path.join(draft, ...file.name.split('/'));
      await mkdir(path.dirname(place), { recursive: true });
      await writeFile(place, file.bytes, { flag: 'wx' });
    }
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
