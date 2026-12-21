/** Where worktrees lie, which of them Git lists, and how their folders are called without links. */
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Checkout } from '../git/checkout.js';
import { stop } from '../git/turns.js';
import { rules } from '../place/paths.js';

/** Whether Git lists such a worktree, or undefined when Git cannot say. */
export async function isListed(
  checkout: Checkout,
  wanted: (worktree: { directory: string; branch?: string }) => boolean,
): Promise<boolean | undefined> {
  const worktrees = await checkout.worktrees().catch(() => undefined);
  return worktrees?.some(wanted);
}

/** Where all worktrees lie, as the user's environment in the repository's place says. */
export async function worktreesRoot({ run, place, signal }: Checkout): Promise<string> {
  let root = process.env.AGENT_WORKTREES || path.join(homedir(), '_WORKTREES');
  if (place.distro || process.platform !== 'win32') {
    const script = 'printf %s "${AGENT_WORKTREES:-$HOME/_WORKTREES}"';
    const told = await run(place, 'sh', ['-c', script], { signal, timeoutSeconds: 30 });
    root = told.stdout;
  }
  if (!rules(place).isAbsolute(root))
    stop('blocked', 'INVALID_ROOT', `AGENT_WORKTREES must be an absolute path, not "${root}".`);
  return root;
}

/**
 * The same folders as they are called without links, which is how Git calls a checkout. Only the
 * part below the deepest folder that can be entered stays as it is, such as a folder that does
 * not exist yet.
 */
export async function withoutLinks(
  { run, place, signal }: Checkout,
  folders: readonly string[],
): Promise<string[]> {
  if (!place.distro && process.platform === 'win32') return Promise.all(folders.map(followLinks));
  // > Windows cannot follow the links of a distribution, so this runs where the folders are.
  const script = `for folder do
  rest=
  until real=$(cd -P -- "$folder" 2>/dev/null && pwd -P); do
    rest="/\${folder##*/}$rest"
    folder=\${folder%/*}
    folder=\${folder:-/}
  done
  printf '%s%s\\0' "$real" "$rest"
done`;
  const told = await run(place, 'sh', ['-c', script, 'sh', ...folders], {
    ...{ signal, timeoutSeconds: 30 },
  });
  const found = told.stdout.split('\0').slice(0, -1);
  if (told.code !== 0 || found.length !== folders.length)
    stop('failure', 'LINKS_UNKNOWN', `No answer whether ${folders[0]} leads through a link.`);
  return found.map((folder) => rules(place).normalize(folder)); // < Below `/` a slash is doubled.
}

/** `withoutLinks` for one folder of this Windows, which has no `sh`. */
async function followLinks(folder: string): Promise<string> {
  const real = await realpath(folder).catch(() => undefined);
  const above = path.dirname(folder);
  if (real || above === folder) return real ?? folder;
  return path.join(await followLinks(above), path.basename(folder));
}
