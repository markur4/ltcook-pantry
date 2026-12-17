/** The `git_worktree_create` and `git_worktree_remove` tools. */
import { lstat, readdir, realpath, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import { Checkout, type createTurns, some, Stop, stop } from '../deliver/checkout.js';
import { GitHub } from '../deliver/github.js';
import { routeTo, unreachable, via } from '../deliver/remote.js';
import { DeliverFailure, type DeliverResult } from '../deliver/seam.js';
import { excerpt, hostPath, locate, type Place, type Run, windowsDrive } from '../place/run.js';
import type { Tool } from '../tools/tool.js';

const creation = z.strictObject({
  branch: z
    .string()
    .regex(/^[a-z][a-z0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use <type>/<words-with-hyphens>.')
    .describe('Name of the new branch as <type>/<words-with-hyphens>, such as `fix/slow-start`.'),
  base: z
    .string()
    .regex(/^[^-]/, 'Name a commit or a branch, which cannot begin with a hyphen.')
    .optional()
    .describe('Commit or branch to start from. Defaults to the newest state of the target branch.'),
  checkout: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Absolute path of any checkout of the repository. Defaults to the project directory.',
    ),
  via: via.describe("Fetch with the GitHub CLI's login, for when the SSH key does not answer."),
});

const removal = z.strictObject({
  checkout: z.string().min(1).describe('Absolute path of the worktree to remove.'),
  target: z
    .string()
    .min(1)
    .optional()
    .describe('Branch that must contain the work. Defaults to main.'),
  discard: z
    .array(z.string().min(1))
    .default([])
    .describe('Ignored files and folders that may go, spelled as an earlier call named them.'),
});

export function createWorktreeTools({
  run,
  inTurn,
}: {
  run: Run;
  inTurn: ReturnType<typeof createTurns>;
}): Tool[] {
  return [
    {
      name: 'git_worktree_create',
      description:
        'Create a branch in its own worktree, so that work on it leaves the current checkout alone. Use it in place of `git worktree add`: without a `base` it fetches and starts from the newest target branch, and every worktree lies at `~/_WORKTREES/<repository>/<branch>`, or below `$AGENT_WORKTREES` when that is set. Returns the folder, the base and the commit. It installs no dependencies. For a branch that exists already, use plain git.',
      inputSchema: schema(creation),
      readOnly: false,
      async invoke(raw, { workspace, signal }) {
        const { checkout, ...input } = creation.parse(raw);
        const home = locate(workspace);
        return reported(
          inTurn(signal, async () => {
            const place = checkout === undefined ? home : locate(checkout, home);
            return create(await Checkout.open(run, place, signal), input);
          }),
        );
      },
    },
    {
      name: 'git_worktree_remove',
      description:
        'Remove a finished worktree and its local branch. Use it in place of `git worktree remove` and `git branch -D`: it refuses while the branch is not merged, a file is uncommitted, or this session runs there, and it names ignored files such as `.env`, which git deletes without a word. Returns what was removed and where the branch was merged. To drop work that is not merged, ask the user and use plain git.',
      inputSchema: schema(removal),
      readOnly: false,
      async invoke(raw, { workspace, signal }) {
        const input = removal.parse(raw);
        const home = locate(workspace);
        return reported(
          inTurn(signal, () => remove(run, locate(input.checkout, home), home, input, signal)),
        );
      },
    },
  ];
}

/**
 * Answers with an expected failure, as Deliver's seam does. Both tools ask Git about what they
 * changed in ways that do not throw, so a failure comes from before the first change.
 */
function reported(work: Promise<DeliverResult>): Promise<DeliverResult> {
  return work.catch((error: unknown) => {
    if (!(error instanceof DeliverFailure)) throw error;
    return { status: 'failure', code: error.code, message: error.message };
  });
}

function schema(input: z.ZodType): Tool['inputSchema'] {
  return { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' };
}

// ===============================================================
// == Create

/** Where a new branch starts: a name to report and, when it can be mistaken, its complete ref. */
export interface Start {
  name: string;
  ref?: string;
}

/**
 * Create the branch and its worktree. Without a `base`, `start` decides where it begins, and
 * by default that is the target branch as the remote has it now.
 */
export async function create(
  checkout: Checkout,
  { branch, base, via }: { branch: string; base?: string; via?: 'gh' },
  start: (checkout: Checkout, remote: string | undefined) => Promise<Start> = (on, remote) =>
    newestTarget(on, remote, via),
): Promise<DeliverResult> {
  const { place } = checkout;
  const { join, basename } = rules(place);
  const worktrees = await checkout.worktrees();
  const directory = join(
    await worktreesRoot(checkout),
    basename(worktrees[0]!.directory),
    ...branch.split('/'),
  );
  const [real = directory, ...checkouts] = await withoutLinks(checkout, [
    directory,
    ...worktrees.map((worktree) => worktree.directory),
  ]);
  const around = checkouts.find((folder) => within(place, real, folder));
  if (around) stop('blocked', 'INSIDE_CHECKOUT', `${real} would lie inside ${around}.`);
  const onDisk = () => lstat(hostPath({ ...place, directory })).catch(() => undefined);
  if (await onDisk()) stop('blocked', 'PATH_TAKEN', `${directory} exists already.`);

  const remote = await checkout.remote();
  const exists = async () => {
    for (const ref of [`refs/heads/${branch}`, remote && `refs/remotes/${remote}/${branch}`])
      if (ref && (await checkout.commit(ref)))
        stop('blocked', 'BRANCH_EXISTS', `${branch} exists already (${ref}).`);
  };
  await exists();
  const from: Start = base === undefined ? await start(checkout, remote) : { name: base };
  await exists(); // < The fetch may have brought it.
  const commit =
    (await checkout.commit(from.ref ?? `refs/heads/${from.name}`)) ??
    (await checkout.commit(from.ref ?? from.name)) ??
    stop('blocked', 'NO_BASE', `${from.name} names no commit here.`);

  const added = await checkout.git(
    ['worktree', 'add', '--quiet', '--no-track', '-b', branch, '--', directory, commit],
    { timeoutSeconds: 180 },
  );
  const problem = added.timedOut
    ? 'Git did not finish in time.'
    : added.code !== 0 && excerpt(added);
  const listed = await isListed(checkout, (worktree) => worktree.branch === branch);
  if (listed === undefined) {
    const message = `Git could not say whether ${directory} was created. ${problem || ''}`.trim();
    return { status: 'unknown', code: 'CREATION_UNCONFIRMED', message };
  }
  if (!listed) {
    // > Git makes the branch first, and keeps it when the worktree fails.
    if ((await checkout.commit(`refs/heads/${branch}`)) === commit)
      await checkout.git(['branch', '--delete', '--force', '--', branch]);
    const left = [
      ...((await checkout.commit(`refs/heads/${branch}`)) ? [`the branch ${branch}`] : []),
      ...((await onDisk()) ? [`the folder ${directory}`] : []),
    ];
    const reason = problem || 'Git gave no reason.';
    return left.length
      ? { status: 'partial', code: 'NOT_CREATED', message: `${reason}\nLeft: ${left.join(', ')}.` }
      : { status: 'failure', code: 'NOT_CREATED', message: reason };
  }
  // > The author's own worktree script writes and needs the same note.
  await checkout.git(['config', `branch.${branch}.agentWorktreeBase`, commit]);
  const data = {
    ...{ checkout: directory, ...windowsPath({ ...place, directory }) },
    ...{ branch, base: from.name, commit },
  };
  if (!problem) return { status: 'success', data };
  const message = `The worktree exists, but files may be missing or a post-checkout hook may have failed. Check it before you use it.\n${problem}`;
  return { status: 'partial', code: 'CREATED_WITH_PROBLEM', message, data };
}

/** The target branch as the remote has it now. The complete ref cannot be mistaken for a tag. */
export async function newestTarget(
  checkout: Checkout,
  remote: string | undefined,
  via?: 'gh',
  timeoutSeconds = 120,
): Promise<Start> {
  const target = await checkout.target(remote);
  if (!remote) return { name: target, ref: `refs/heads/${target}` };
  const route = await routeTo(checkout, remote, via);
  const fetched = await checkout.git([...route.login, 'fetch', '--quiet', '--', remote], {
    timeoutSeconds,
  });
  if (fetched.code !== 0) {
    const { code, message } = unreachable(route, fetched);
    // > Another start does not help when the repository itself is broken.
    const other = code === 'GIT_FAILED' ? '' : '\nTo start without a fetch, name a `base`.';
    stop('failure', code, message + other);
  }
  return { name: `${remote}/${target}`, ref: `refs/remotes/${remote}/${target}` };
}

/** Whether Git lists such a worktree, or undefined when Git cannot say. */
async function isListed(
  checkout: Checkout,
  wanted: (worktree: { directory: string; branch?: string }) => boolean,
): Promise<boolean | undefined> {
  const worktrees = await checkout.worktrees().catch(() => undefined);
  return worktrees?.some(wanted);
}

/** Where all worktrees lie, as the user's environment in the repository's place says. */
async function worktreesRoot({ run, place, signal }: Checkout): Promise<string> {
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

// ===============================================================
// == Remove

/** Names that belong to one tool, which makes everything below them again. */
const caches = new Set([
  ...['node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache'],
  ...['.ruff_cache', '.tox', '.nox', '.next', '.turbo', '.vite', '.gradle'],
  ...['.eslintcache', '.coverage', '.DS_Store'],
]);
/** General names. They count only when the folder itself is ignored. */
const outputs = new Set(['dist', 'build', 'target', 'coverage', 'htmlcov']);

function canBeRebuilt(ignored: string): boolean {
  const parts = ignored.replace(/\/$/, '').split('/');
  return (
    parts.some((part) => caches.has(part)) ||
    (ignored.endsWith('/') && outputs.has(parts.at(-1)!)) ||
    /\.(?:pyc|tsbuildinfo|egg-info)$/.test(parts.at(-1)!)
  );
}

/**
 * Remove a merged worktree and its branch. `session` is where the calling session runs, which
 * must not be inside the worktree. The hook passes none, because its session is just leaving.
 */
export async function remove(
  run: Run,
  place: Place,
  session: Place | undefined,
  { target, discard }: { target?: string; discard: string[] },
  signal: AbortSignal,
): Promise<DeliverResult> {
  if (!rules(place).isAbsolute(place.directory))
    stop('blocked', 'INVALID_PATH', 'Name the worktree by its absolute path.');
  const checkout = await Checkout.open(run, place, signal);
  const { directory } = checkout.place;
  // > Git answers for every folder inside a checkout. A removal needs the exact one.
  const below = await run(place, 'git', ['rev-parse', '--show-prefix'], {
    ...{ signal, timeoutSeconds: 30 },
  });
  if (below.code !== 0 || below.stdout.trim())
    stop('blocked', 'NOT_A_WORKTREE', `${place.directory} is a folder inside ${directory}.`);
  const worktrees = await checkout.worktrees();
  const main = worktrees[0]!.directory;
  if (within(place, main, directory))
    stop('blocked', 'MAIN_CHECKOUT', `${directory} is the main checkout, not a worktree.`);
  const inner = worktrees.find(
    (other) => other.directory !== directory && within(place, other.directory, directory),
  );
  if (inner)
    stop('blocked', 'CONTAINS_WORKTREE', `The worktree ${inner.directory} lies inside it.`);
  if (session && samePlace(session, place)) {
    // > Git resolves links in the path. A session outside of any checkout keeps its own path.
    // > Without an answer, the session may run there.
    const here = await Checkout.open(run, session, signal).catch((error: unknown) => {
      if (error instanceof Stop && error.result.code !== 'GIT_NO_ANSWER') return { place: session };
      throw error;
    });
    if (within(place, here.place.directory, directory))
      stop('blocked', 'SESSION_RUNS_THERE', `This session runs in ${directory}.`);
  }

  await checkout.requireIdle();
  const merged = await requireMerged(checkout, target); // < May ask GitHub and take a while.
  const { changed, overlooked, ignored } = await unsaved(checkout);
  if (changed.length)
    stop(
      'blocked',
      'UNCOMMITTED_CHANGES',
      `${directory} has uncommitted files: ${some(changed)}. Commit or move them first.`,
    );
  if (overlooked.length)
    stop(
      'blocked',
      'OVERLOOKED_FILES',
      `Git was told to overlook changes in ${some(overlooked)}, so they may have edits that exist only here. Undo that with \`git update-index --no-assume-unchanged --no-skip-worktree -- <file>\`, then look at them.`,
    );
  // > A folder around several of them does not count, because it may hold more than was named.
  const bare = (file: string) => file.replace(/\/$/, '');
  const named = new Set(discard.map(bare));
  const unnamed = ignored.filter((file) => !named.has(bare(file)));
  if (unnamed.length)
    stop(
      'blocked',
      'IGNORED_FILES',
      `Git ignores these files in ${directory}, and the removal would delete them: ${some(unnamed)}. Save what is still needed, then repeat the call and name each of them in \`discard\`.`,
    );

  const { branch, head, into } = merged;
  const home = await checkout.at(main); // < Git cannot remove the folder that it runs in.
  const removed = await home.git(
    // > Git looks once more itself. The setting makes it see untracked files too.
    ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', '--', directory],
    { timeoutSeconds: 180 },
  );
  let message: string | undefined;
  if (removed.code !== 0) {
    // > Once Git has begun to delete files, it also drops the worktree from its list.
    const listed = await isListed(home, (other) => other.directory === directory);
    if (listed && !removed.timedOut)
      return { status: 'failure', code: 'NOT_REMOVED', message: excerpt(removed) };
    // > Windows keeps the folder in which a program runs, also once Git has emptied it.
    const left = await readdir(hostPath(checkout.place)).catch(() => undefined);
    if (listed !== false || left?.length !== 0) {
      const problem = removed.timedOut ? 'Git did not finish in time.' : excerpt(removed);
      return {
        status: listed === undefined ? 'unknown' : 'partial',
        code: 'PARTLY_REMOVED',
        message: `${directory} may be removed only in part${branch ? `, and the branch ${branch} is still there` : ''}. ${problem}`,
      };
    }
    message = `The empty folder ${directory} is still there. A program may be running in it.`;
  }
  const emptied = await removeEmptyParents(home, directory);
  const data = {
    ...{ removed: directory, branch: branch ?? null, mergedIn: merged.by },
    ...(emptied.length ? { alsoRemoved: emptied } : {}),
  };
  const success: DeliverResult = { status: 'success', ...(message && { message }), data };
  if (!branch || branch === into) return success;
  const unmoved = (await home.commit(`refs/heads/${branch}`)) === head;
  const deleted = unmoved && (await home.git(['branch', '--delete', '--force', '--', branch]));
  if (deleted && deleted.code === 0) return success;
  const kept = `The worktree is gone, but the branch ${branch} is still there. ${deleted ? excerpt(deleted) : 'It moved in the meantime.'}`;
  return {
    ...{ status: 'partial', code: 'BRANCH_LEFT', data },
    message: [kept, message].filter(Boolean).join(' '),
  };
}

/**
 * Remove the folders between the worktree and the repository's folder below the worktree root,
 * such as `feat/`, once they are empty. A folder elsewhere, or one with anything left in it,
 * stays. The worktree is gone either way, so a problem here only keeps a folder.
 */
async function removeEmptyParents(checkout: Checkout, directory: string): Promise<string[]> {
  const { place } = checkout;
  const { join, basename, dirname, relative } = rules(place);
  const worktrees = await checkout.worktrees().catch(() => undefined);
  const root = await worktreesRoot(checkout).catch(() => undefined);
  if (!worktrees || !root) return [];
  // > Git named the worktree without links, so the folder around it needs the same spelling.
  const [repository] = await withoutLinks(checkout, [
    join(root, basename(worktrees[0]!.directory)),
  ]).catch(() => []);
  if (!repository) return [];
  const removed: string[] = [];
  for (
    let folder = dirname(directory);
    relative(repository, folder) && within(place, folder, repository);
    folder = dirname(folder)
  ) {
    // > rmdir removes only an empty folder, so nothing that appeared meanwhile is lost.
    const gone = await rmdir(hostPath({ ...place, directory: folder })).then(
      () => true,
      () => false,
    );
    if (!gone) break;
    removed.push(folder);
  }
  return removed;
}

/** Whether a file has no content, or a folder holds only such files. A doubt means no. */
async function isEmpty(file: string): Promise<boolean> {
  try {
    const found = await lstat(file);
    if (!found.isDirectory()) return found.isFile() && found.size === 0;
    for (const name of await readdir(file))
      if (!(await isEmpty(path.join(file, name)))) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Files that may exist only here: changed or untracked ones, those whose changes Git was told
 * to overlook, and ignored ones with content that nothing makes again.
 */
async function unsaved(checkout: Checkout) {
  const list = async (args: string[]) => {
    const result = await checkout.git(args, { timeoutSeconds: 120 });
    if (result.code !== 0)
      stop('failure', 'STATUS_FAILED', excerpt(result) || 'Git did not list the files in time.');
    return result.stdout.split('\0').filter(Boolean);
  };
  const entries = await list([
    ...['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames'],
    // > Named here, because the user's settings may hide untracked files.
    ...['--untracked-files=normal', '--ignored=matching', '--ignore-submodules=none'],
  ]);
  const files = (ignored: boolean) =>
    entries.filter((entry) => entry.startsWith('!!') === ignored).map((entry) => entry.slice(3));
  // > A small letter means "assume unchanged" and S means "skip". A sparse checkout skips
  // > the files that it leaves out, and Git itself looks at those that are there anyway.
  const sparse = (await checkout.find(['config', '--type=bool', 'core.sparseCheckout'])) === 'true';
  const flagged = (await list(['ls-files', '-v', '-z'])).filter((entry) =>
    (sparse ? /^[a-z]/ : /^[a-zS]/).test(entry),
  );
  // > Claude Code leaves empty files such as `.env` behind. Nothing is lost with them.
  const ignored: string[] = [];
  for (const file of files(true))
    if (!canBeRebuilt(file) && !(await isEmpty(hostPath(checkout.place, file.replace(/\/$/, '')))))
      ignored.push(file);
  return { changed: files(false), overlooked: flagged.map((entry) => entry.slice(2)), ignored };
}

/** Stop unless the target has the worktree's commit, here or through a merged pull request. */
async function requireMerged(checkout: Checkout, named: string | undefined) {
  const branch = await checkout.branch();
  const head = await checkout.read(['rev-parse', 'HEAD']);
  const remote = await checkout.remote(branch);
  const into = named ?? (await checkout.target(remote));
  // > Complete refs, because a tag or `HEAD` would answer to a short name too.
  const refs = [`refs/heads/${into}`, ...(remote ? [`refs/remotes/${remote}/${into}`] : [])];
  const known = await Promise.all(refs.map((ref) => checkout.commit(ref)));
  if (!known.some(Boolean)) stop('blocked', 'NO_TARGET', `There is no branch ${into}.`);
  for (const [index, ref] of refs.entries())
    if (known[index] && (await checkout.isAncestor(head, known[index])))
      return { branch, head, into, by: ref.replace(/^refs\/(?:heads|remotes)\//, '') };

  // > A squash or a rebase leaves other commits in the target. GitHub knows which one it merged.
  let advice = 'If it was merged elsewhere, fetch first.';
  if (remote && branch) {
    try {
      const pr = await (await GitHub.of(checkout, remote))?.pullRequest(branch);
      if (pr?.merged_at && pr.head.sha === head && pr.base.ref === into)
        return { branch, head, into, by: `pull request ${pr.number}` };
    } catch (error) {
      checkout.signal.throwIfAborted();
      const expected = error instanceof Stop ? error.result.message : undefined;
      const reason = error instanceof DeliverFailure ? error.message : expected;
      advice = `It may be merged by a squash or a rebase, but GitHub could not be asked${reason ? `: ${reason}` : '.'}\nRepeat the call once GitHub answers. If it was merged without a squash, a fetch is enough.`;
    }
  }
  return stop(
    'blocked',
    'NOT_MERGED',
    `${into} does not contain ${branch ?? head} as far as this repository knows. ${advice}`,
  );
}

// ===============================================================
// == Paths

/** The path rules of the place, which may be a Linux distribution below this Windows. */
function rules(place: Place) {
  return place.distro ? path.posix : path;
}

/** Whether two folders belong to the same system. Windows ignores the case of a distribution. */
function samePlace(one: Place, other: Place): boolean {
  return one.distro?.toLowerCase() === other.distro?.toLowerCase();
}

/**
 * The same folders as they are called without links, which is how Git calls a checkout. Only the
 * part below the deepest folder that can be entered stays as it is, such as a folder that does
 * not exist yet.
 */
async function withoutLinks(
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

/** Whether `directory` is `folder` or lies inside it. Both need the same spelling. */
export function within(place: Place, directory: string, folder: string): boolean {
  const { relative, isAbsolute, sep } = rules(place);
  const way = relative(folder, directory);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** How a Windows session opens the files of a repository in WSL. */
function windowsPath({ distro, directory }: Place) {
  if (!distro) return {};
  const share = `\\\\wsl.localhost\\${distro}${directory.replaceAll('/', '\\')}`;
  return { windowsPath: windowsDrive(directory) ?? share };
}
