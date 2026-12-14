/** The `worktree_create` and `worktree_remove` tools. */
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import { Checkout, type createTurns, stop } from '../deliver/checkout.js';
import { GitHub } from '../deliver/github.js';
import { routeTo, unreachable, via } from '../deliver/remote.js';
import type { DeliverResult } from '../deliver/seam.js';
import { excerpt, hostPath, locate, type Place, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';

const creation = z.strictObject({
  branch: z
    .string()
    .regex(/^[a-z][a-z0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use <type>/<words-with-hyphens>.')
    .describe('Name of the new branch as <type>/<words-with-hyphens>, such as `fix/slow-start`.'),
  base: z
    .string()
    .regex(/^[^-]/)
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
  discardIgnored: z
    .boolean()
    .default(false)
    .describe('Also delete the ignored files that an earlier call named.'),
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
      name: 'worktree_create',
      description:
        'Create a branch in its own worktree, so that work on it leaves the current checkout alone. Use it in place of `git worktree add`: it fetches first and starts from the newest target branch, and every worktree lies at `~/_WORKTREES/<repository>/<branch>`, or below `$AGENT_WORKTREES` when that is set. It installs no dependencies. For a branch that exists already, use plain git.',
      inputSchema: schema(creation),
      readOnly: false,
      async invoke(raw, { workspace, signal }) {
        const { checkout, ...input } = creation.parse(raw);
        const home = locate(workspace);
        return inTurn(signal, async () => {
          const place = checkout === undefined ? home : locate(checkout, home);
          return create(await Checkout.open(run, place, signal), input);
        });
      },
    },
    {
      name: 'worktree_remove',
      description:
        'Remove a finished worktree and its local branch. Use it in place of `git worktree remove` and `git branch -D`: it refuses while the branch is not merged, a file is uncommitted, or this session runs there, and it names ignored files such as `.env`, which git deletes without a word. To drop work that is not merged, ask the user and use plain git.',
      inputSchema: schema(removal),
      readOnly: false,
      async invoke(raw, { workspace, signal }) {
        const input = removal.parse(raw);
        const home = locate(workspace);
        return inTurn(signal, () => remove(run, locate(input.checkout, home), home, input, signal));
      },
    },
  ];
}

function schema(input: z.ZodType): Tool['inputSchema'] {
  return { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' };
}

// ===============================================================
// == Create

async function create(
  checkout: Checkout,
  { branch, base, via }: { branch: string; base?: string; via?: 'gh' },
): Promise<DeliverResult> {
  const { place } = checkout;
  const { join, basename } = rules(place);
  const worktrees = await checkout.worktrees();
  const directory = join(
    await worktreesRoot(checkout),
    basename(worktrees[0]!.directory),
    ...branch.split('/'),
  );
  const around = worktrees.find((worktree) => within(place, directory, worktree.directory));
  if (around)
    stop('blocked', 'INSIDE_CHECKOUT', `${directory} would lie inside ${around.directory}.`);
  if (await lstat(hostPath({ ...place, directory })).catch(() => undefined))
    stop('blocked', 'PATH_TAKEN', `${directory} exists already.`);

  const remote = await checkout.remote();
  const exists = async () => {
    for (const ref of [`refs/heads/${branch}`, remote && `refs/remotes/${remote}/${branch}`])
      if (ref && (await checkout.commit(ref)))
        stop('blocked', 'BRANCH_EXISTS', `${branch} exists already (${ref}).`);
  };
  await exists();
  const from = base ?? (await newestTarget(checkout, remote, via));
  await exists(); // < The fetch may have brought it.
  const commit =
    (await checkout.commit(from)) ?? stop('blocked', 'NO_BASE', `${from} names no commit here.`);

  const added = await checkout.git(
    ['worktree', 'add', '--quiet', '--no-track', '-b', branch, '--', directory, commit],
    { timeoutSeconds: 180 },
  );
  const created = await checkout.checkoutOf(branch).catch(() => undefined);
  if (!created) {
    // > Git makes the branch first, and keeps it when the worktree fails.
    const left = (await checkout.commit(`refs/heads/${branch}`)) === commit;
    if (left) await checkout.git(['branch', '--delete', '--force', '--', branch]);
    return { status: 'failure', code: 'NOT_CREATED', message: excerpt(added) };
  }
  // > The author's own worktree script writes and needs the same note.
  await checkout.git(['config', `branch.${branch}.agentWorktreeBase`, commit]);
  const data = { checkout: directory, ...windowsPath(created.place), branch, base: from, commit };
  if (added.code === 0) return { status: 'success', data };
  const message = `The worktree exists, but Git reported a problem, for example from a post-checkout hook. Check its files.\n${excerpt(added)}`;
  return { status: 'partial', code: 'CREATED_WITH_PROBLEM', message, data };
}

/** The target branch as the remote has it now. */
async function newestTarget(checkout: Checkout, remote: string | undefined, via?: 'gh') {
  const target = await checkout.target(remote);
  if (!remote) return target;
  const route = await routeTo(checkout, remote, via);
  const fetched = await checkout.git([...route.login, 'fetch', '--quiet', '--', remote], {
    timeoutSeconds: 120,
  });
  if (fetched.code !== 0) {
    const { code, message } = unreachable(route, fetched);
    stop('failure', code, `${message}\nTo start without a fetch, name a \`base\`.`);
  }
  return `${remote}/${target}`;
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

/** Folders and files that a build or an installation makes again. */
const rebuildable = new Set([
  ...['node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache'],
  ...['.ruff_cache', '.tox', '.nox', 'dist', 'build', 'target', 'coverage', 'htmlcov'],
  ...['.coverage', '.next', '.turbo', '.vite', '.gradle', '.eslintcache', '.DS_Store'],
]);
const rebuildableFile = /\.(?:pyc|tsbuildinfo|egg-info)$/;

async function remove(
  run: Run,
  place: Place,
  session: Place,
  { target, discardIgnored }: { target?: string; discardIgnored: boolean },
  signal: AbortSignal,
): Promise<DeliverResult> {
  const checkout = await Checkout.open(run, place, signal);
  const { directory } = checkout.place;
  // > Git answers for every folder inside a checkout. A removal needs the exact one.
  const below = await run(place, 'git', ['rev-parse', '--show-prefix'], {
    ...{ signal, timeoutSeconds: 30 },
  });
  if (below.stdout.trim())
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
  const here = await Checkout.open(run, session, signal).catch(() => ({ place: session }));
  if (here.place.distro === place.distro && within(place, here.place.directory, directory))
    stop('blocked', 'SESSION_RUNS_THERE', `This session runs in ${directory}.`);

  await checkout.requireIdle();
  const { changed, ignored } = await unsaved(checkout);
  if (changed.length)
    stop(
      'blocked',
      'UNCOMMITTED_CHANGES',
      `${directory} has uncommitted files: ${some(changed)}. Commit or move them first.`,
    );
  const merged = await requireMerged(checkout, target);
  if (ignored.length && !discardIgnored)
    stop(
      'blocked',
      'IGNORED_FILES',
      `Git ignores these files in ${directory}, and the removal would delete them: ${some(ignored)}. Save what is still needed, then repeat the call with \`discardIgnored: true\`.`,
    );

  const { branch, head, into } = merged;
  const home = await checkout.at(main); // < Git cannot remove the folder that it runs in.
  const removed = await home.git(['worktree', 'remove', '--', directory], { timeoutSeconds: 180 });
  if (removed.code !== 0) {
    const listed = (await home.worktrees()).some((other) => other.directory === directory);
    return {
      status: listed && !removed.timedOut ? 'failure' : 'partial',
      code: 'NOT_REMOVED',
      message: excerpt(removed) || `Git did not finish the removal of ${directory} in time.`,
    };
  }
  const data = { removed: directory, branch: branch ?? null, mergedIn: merged.by };
  if (!branch || branch === into) return { status: 'success', data };
  const unmoved = (await home.commit(`refs/heads/${branch}`)) === head;
  const deleted = unmoved && (await home.git(['branch', '--delete', '--force', '--', branch]));
  if (deleted && deleted.code === 0) return { status: 'success', data };
  const message = `The worktree is gone, but the branch ${branch} is still there. ${deleted ? excerpt(deleted) : 'It moved in the meantime.'}`;
  return { status: 'partial', code: 'BRANCH_LEFT', message, data };
}

/** Files that exist only here: changed or untracked ones, and ignored ones worth a question. */
async function unsaved(checkout: Checkout) {
  const listed = await checkout.read([
    ...['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames'],
    // > Named here, because the user's settings may hide untracked files.
    ...['--untracked-files=normal', '--ignored=matching', '--ignore-submodules=none'],
  ]);
  const entries = listed.split('\0').filter(Boolean);
  const files = (ignored: boolean) =>
    entries.filter((entry) => entry.startsWith('!!') === ignored).map((entry) => entry.slice(3));
  return {
    changed: files(false),
    ignored: files(true).filter(
      (file) =>
        !rebuildableFile.test(file.replace(/\/$/, '')) &&
        !file.split('/').some((part) => rebuildable.has(part)),
    ),
  };
}

/** Stop unless the target has the worktree's commit, here or through a merged pull request. */
async function requireMerged(checkout: Checkout, named: string | undefined) {
  const branch = await checkout.branch();
  const head = await checkout.read(['rev-parse', 'HEAD']);
  const remote = await checkout.remote(branch);
  const into = named ?? (await checkout.target(remote));
  for (const by of [into, ...(remote ? [`${remote}/${into}`] : [])])
    if ((await checkout.commit(by)) && (await checkout.isAncestor(head, by)))
      return { branch, head, into, by };

  // > A squash or a rebase leaves other commits in the target. GitHub knows which one it merged.
  let problem = '';
  if (remote && branch) {
    try {
      const pr = await (await GitHub.of(checkout, remote))?.pullRequest(branch);
      if (pr?.merged_at && pr.head.sha === head && pr.base.ref === into)
        return { branch, head, into, by: `pull request ${pr.number}` };
    } catch {
      checkout.signal.throwIfAborted();
      problem = ' GitHub could not be asked for a merged pull request.';
    }
  }
  return stop(
    'blocked',
    'NOT_MERGED',
    `${into} does not contain ${branch ?? head} as far as this repository knows.${problem} If it was merged elsewhere, fetch first.`,
  );
}

// ===============================================================
// == Paths

/** The path rules of the place, which may be a Linux distribution below this Windows. */
function rules(place: Place) {
  return place.distro ? path.posix : path;
}

/** Whether `directory` is `folder` or lies inside it. */
function within(place: Place, directory: string, folder: string): boolean {
  const { relative, isAbsolute, sep } = rules(place);
  const way = relative(folder, directory);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** How a Windows session opens the files of a repository in WSL. */
function windowsPath({ distro, directory }: Place) {
  if (!distro) return {};
  return { windowsPath: `\\\\wsl.localhost\\${distro}${directory.replaceAll('/', '\\')}` };
}

function some(files: string[]): string {
  const more = files.length > 20 ? ` and ${files.length - 20} more` : '';
  return files.slice(0, 20).join(', ') + more;
}
