/**
 * Writes a new folder completely or not at all. The files are written to a folder beside it with
 * another name, which then takes its name. When something fails, only what the call made is removed.
 */
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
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

/** Makes a folder and those above it that are missing. Returns what it made, the deepest first. */
async function makeFolders(folder: string): Promise<string[]> {
  try {
    await mkdir(folder);
    return [folder];
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return [];
    const above = path.dirname(folder);
    if (codeOf(error) !== 'ENOENT' || above === folder) throw error;
    const made = await makeFolders(above);
    await mkdir(folder);
    return [folder, ...made];
  }
}

/** On Windows, a virus scanner that still reads a new file blocks its folder for a moment. */
async function renamePatiently(from: string, to: string): Promise<void> {
  for (const pause of PAUSES) {
    try {
      return await rename(from, to);
    } catch (error) {
      const isBlocked = ['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error) ?? '');
      if (process.platform !== 'win32' || !isBlocked) throw error;
      await wait(pause);
    }
  }
  return rename(from, to);
}

/**
 * @param files Their names must be distinct and lie inside the folder, which the caller checks.
 * @throws A `Refusal` when the folder exists or a file cannot be written. Nothing remains then.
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
  let made: string[] = [];
  let hasDraft = false;
  try {
    made = await makeFolders(parent);
    await mkdir(draft);
    hasDraft = true; // < Only from here on does the draft belong to this call.
    for (const file of files) {
      signal.throwIfAborted();
      const place = path.join(draft, ...file.name.split('/'));
      await mkdir(path.dirname(place), { recursive: true });
      await writeFile(place, file.bytes, { flag: 'wx' });
    }
    // > Linux would rename the draft over an empty folder that appeared meanwhile.
    await checkNew(target);
    await renamePatiently(draft, folder);
  } catch (error) {
    if (hasDraft) await rm(draft, { recursive: true, force: true }).catch(() => undefined);
    // < `rmdir` removes only an empty folder, so what others put there stays.
    for (const empty of made) await rmdir(empty).catch(() => undefined);
    signal.throwIfAborted();
    throw error instanceof Refusal ? error : notWritten(name, error);
  }
}
