/** Finds the folder of a session, and the WSL distribution that its Linux paths belong to. */
import { existsSync } from 'node:fs';
import { createRun, locate, windowsDrive, type Place, type Run } from './run.js';

/** The distribution that `wsl.exe` uses when a command names none. */
export async function defaultDistribution(
  run: Run,
  signal: AbortSignal,
): Promise<string | undefined> {
  const asked = await run(
    { directory: '.' },
    'wsl.exe',
    ['--exec', 'printenv', 'WSL_DISTRO_NAME'],
    { signal, timeoutSeconds: 60 },
  );
  return (asked.code === 0 && asked.stdout.trim()) || undefined;
}

/**
 * Keeps the first answer, because it rarely changes and a stopped WSL takes seconds to start. Without
 * an answer it asks again, as WSL may only have been too slow.
 */
export function askUntilFound(ask: () => Promise<string | undefined>) {
  let answer: Promise<string | undefined> | undefined;
  return () =>
    (answer ??= ask()
      .catch(() => undefined)
      .then((distro) => {
        if (!distro) answer = undefined;
        return distro;
      }));
}

const askWsl = askUntilFound(() =>
  defaultDistribution(createRun(process.env, false), new AbortController().signal),
);

/** Whether a path is written as Linux does. A drive below `/mnt` is one of Windows and needs no WSL. */
const isLinuxPath = (name: string | undefined): name is string =>
  name !== undefined && /^\/(?!\/)/.test(name) && !windowsDrive(name);

/**
 * Whether Windows has the path, which it reads from the root of the current drive. In
 * `/notes/soup.md:Setup` the file ends before a mark.
 */
const isOnWindows = (name: string) =>
  existsSync(name) ||
  [...name.matchAll(/[:#?]/g)].some(({ index }) => existsSync(name.slice(0, index)));

/**
 * The folder of the session. An agent on Windows also names folders of WSL as Linux does, such as
 * `/home/cook/menu`. Beside a workspace in WSL they belong to its distribution. Beside one on a
 * Windows drive nothing says which one is meant, so they belong to the default distribution.
 * @param named The paths that the call names. WSL is asked only when one of them needs it.
 * @param options.writes Whether the call writes one of them. A new file exists nowhere yet, so when
 * Windows has another of the paths, all of them stay there. The result must not land in WSL unseen.
 */
export async function sessionPlace(
  workspace: string,
  named: readonly (string | undefined)[],
  { platform = process.platform, ask = askWsl, writes = false } = {},
): Promise<Place> {
  const home = locate(workspace, undefined, platform);
  if (platform !== 'win32' || home.distro) return home;
  const onWindows = named.filter(isLinuxPath).map(isOnWindows);
  const needsWsl = onWindows.includes(false) && !(writes && onWindows.includes(true));
  const distro = needsWsl ? await ask() : undefined;
  return distro ? { ...home, linuxPathsIn: distro } : home;
}
