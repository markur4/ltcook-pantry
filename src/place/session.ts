/** Finds the folder of a session, and the WSL distribution that its Linux paths belong to. */
import { stat } from 'node:fs/promises';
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

let asked: Promise<string | undefined> | undefined;

/** Asked once, because the answer rarely changes and a stopped WSL takes seconds to start. */
const askOnce = () =>
  (asked ??= defaultDistribution(createRun(process.env, false), new AbortController().signal).catch(
    () => undefined,
  ));

/**
 * The folder of the session. An agent on Windows also names folders of WSL as Linux does, such as
 * `/home/cook/menu`. Beside a workspace in WSL they belong to its distribution. Beside one on a
 * Windows drive nothing says which one is meant, so they belong to the default distribution.
 * @param named The paths that the call names. WSL is asked only when one of them needs it.
 */
export async function sessionPlace(
  workspace: string,
  named: readonly (string | undefined)[],
  { platform = process.platform, ask = askOnce } = {},
): Promise<Place> {
  const home = locate(workspace, undefined, platform);
  if (platform !== 'win32' || home.distro) return home;
  const needsWsl = await Promise.all(
    named.map(
      async (name) =>
        name !== undefined &&
        /^\/(?!\/)/.test(name) &&
        !windowsDrive(name) &&
        // > Windows reads such a path from the root of the current drive.
        !(await stat(name).catch(() => undefined)),
    ),
  );
  const distro = needsWsl.includes(true) ? await ask() : undefined;
  return distro ? { ...home, linuxPathsIn: distro } : home;
}
