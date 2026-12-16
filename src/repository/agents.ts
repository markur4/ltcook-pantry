/** Finds the Claude Code sessions on this computer that are working right now. */
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import { hostPath, locate, type Place, type Run } from '../place/run.js';

/** A folder in which Claude Code keeps one file per open session. */
export interface SessionFolder {
  directory: string;
  /** Its sessions run on this system, so a process ID can be looked up. */
  local: boolean;
}

export interface BusyAgent {
  name: string;
  /** Where the session was started. It may work somewhere else. */
  directory: string;
  since: Date;
}

// !! Claude Code documents no such file. One that looks different is skipped, so a new version
// !! can make this list empty and nothing else.
const sessionFile = z.object({
  pid: z.number().int().positive(),
  sessionId: z.string(),
  cwd: z.string(),
  name: z.string(),
  status: z.literal('busy'),
  statusUpdatedAt: z.number(),
});

/** Where sessions are recorded: on this system, and on the other side of WSL. */
export async function sessionFolders(
  run: Run,
  place: Place,
  signal: AbortSignal,
): Promise<SessionFolder[]> {
  const own = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');
  const folders = [{ directory: path.join(own, 'sessions'), local: true }];
  if (place.distro) {
    const script = 'printf %s "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"';
    const told = await run(place, 'sh', ['-c', script], { signal, timeoutSeconds: 5 });
    if (told.code === 0)
      folders.push({
        directory: hostPath({ ...place, directory: told.stdout }, 'sessions'),
        local: false,
      });
  } else if (process.env.WSL_DISTRO_NAME) {
    // > Windows lets a user read only the own folder, so the others yield nothing.
    const users = '/mnt/c/Users';
    for (const user of await readdir(users).catch(() => []))
      folders.push({ directory: path.join(users, user, '.claude', 'sessions'), local: false });
  }
  return folders;
}

/** The busy sessions except the one that asks, the longest busy one last. */
export async function busyAgents(
  folders: readonly SessionFolder[],
  ownSession?: string,
): Promise<BusyAgent[]> {
  const found = await Promise.all(folders.map(busyIn));
  return found
    .flat()
    .filter(({ sessionId }) => sessionId !== ownSession)
    .sort((a, b) => b.statusUpdatedAt - a.statusUpdatedAt)
    .map(({ name, cwd, statusUpdatedAt }) => ({
      name,
      // > A Windows session names a folder in WSL by its network path.
      directory: locate(cwd, undefined, 'win32').directory,
      since: new Date(statusUpdatedAt),
    }));
}

async function busyIn({ directory, local }: SessionFolder) {
  // > The files beside them hold keys. Only the session files are opened.
  const files = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith('.json'));
  const sessions = await Promise.all(
    files.map(async (name) => {
      try {
        return sessionFile.parse(JSON.parse(await readFile(path.join(directory, name), 'utf8')));
      } catch {
        return undefined; // < Idle, half written, or of another version.
      }
    }),
  );
  return (
    sessions
      .filter((session) => session !== undefined)
      // > The session that asks has started this process. Its ID changes with /clear.
      .filter(({ pid }) => !local || (pid !== process.ppid && isRunning(pid)))
  );
}

/** A session that crashed leaves its file behind. */
function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
