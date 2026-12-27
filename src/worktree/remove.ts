/** Removes a merged worktree and its branch, and refuses while work could be lost. */
import { lstat, readdir, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { Checkout, some } from '../git/checkout.js';
import { gitReason } from '../git/reason.js';
import { expectedFailure, Stop, stop } from '../git/turns.js';
import { GitHub } from '../git/github.js';
import { readGit } from '../git/read.js';
import type { DeliverResult } from '../tools/outcome.js';
import { rules, samePlace, within } from '../place/paths.js';
import { excerpt, hostPath, inItsTime, type Place, type Run, windowsDrive } from '../place/run.js';
import { isListed, withoutLinks, worktreesRoot } from './folders.js';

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
  const below = await readGit(run, place, ['rev-parse', '--show-prefix'], {
    ...{ signal, timeoutSeconds: 30 },
  });
  if (below.timedOut)
    stop('failure', 'GIT_NO_ANSWER', `Git did not finish ${inItsTime(below)} in ${directory}.`);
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

  // > Through a link in WSL, or the share, the worktree can lie on the drive where the session runs.
  const drive = place.distro ? windowsDrive(directory) : undefined;
  if (session && !session.distro && drive && within(session, session.directory, drive))
    stop('blocked', 'SESSION_RUNS_THERE', `This session runs in ${drive}.`);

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
      const problem = gitReason(removed);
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
  // > The worktree is gone, so the answer must say that also when Git does not answer now.
  const tip = await home.commit(`refs/heads/${branch}`).catch(() => 'unknown' as const);
  const deleted = tip === head && (await home.deleteBranch(branch));
  if (deleted && deleted.code === 0) return success;
  const kept = `The worktree is gone, but the branch ${branch} is still there. ${deleted ? gitReason(deleted) : tip === 'unknown' ? 'Git did not say where it ends.' : 'It moved in the meantime.'}`;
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
    const result = await checkout.ask(args, { timeoutSeconds: 120 });
    if (result.code !== 0)
      stop('failure', 'STATUS_FAILED', `Git did not list the files: ${gitReason(result)}`);
    return result.stdout.split('\0').filter(Boolean);
  };
  const entries = await list([
    ...['status', '--porcelain=v1', '-z', '--no-renames'],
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
      const expected = expectedFailure(error);
      if (!expected) throw error; // < The log gets it, and nothing was removed yet.
      advice = `It may be merged by a squash or a rebase, but GitHub could not be asked: ${(expected.message ?? expected.code ?? '').replace(/\.?$/, '.')}\nRepeat the call once GitHub answers. If it was merged without a squash, a fetch is enough.`;
    }
  }
  return stop(
    'blocked',
    'NOT_MERGED',
    `${into} does not contain ${branch ?? head} as far as this repository knows. ${advice}`,
  );
}
