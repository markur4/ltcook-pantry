/** Creates a branch in its own worktree, and finds the commit that a new one starts from. */
import { lstat } from 'node:fs/promises';
import { type Checkout } from '../git/checkout.js';
import { gitReason } from '../git/reason.js';
import { stop } from '../git/turns.js';
import { routeTo, unreachable } from '../git/remote.js';
import type { DeliverResult } from '../tools/outcome.js';
import { rules, windowsPath, within } from '../place/paths.js';
import { excerpt, hostPath } from '../place/run.js';
import { isListed, withoutLinks, worktreesRoot } from './folders.js';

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
  const problem = added.code !== 0 && gitReason(added);
  const listed = await isListed(checkout, (worktree) => worktree.branch === branch);
  if (listed === undefined) {
    const message = `Git could not say whether ${directory} was created. ${problem || ''}`.trim();
    return { status: 'unknown', code: 'CREATION_UNCONFIRMED', message };
  }
  if (!listed) {
    // > Git makes the branch first, and keeps it when the worktree fails.
    // > Something may be left, so no answer must not end this as a plain failure.
    const tip = () => checkout.commit(`refs/heads/${branch}`).catch(() => 'unknown' as const);
    if ((await tip()) === commit) await checkout.deleteBranch(branch);
    const kept = await tip();
    const left = [
      ...(kept ? [`${kept === 'unknown' ? 'perhaps ' : ''}the branch ${branch}`] : []),
      ...((await onDisk()) ? [`the folder ${directory}`] : []),
    ];
    const reason = problem || 'Git gave no reason.';
    return left.length
      ? { status: 'partial', code: 'NOT_CREATED', message: `${reason}\nLeft: ${left.join(', ')}.` }
      : { status: 'failure', code: 'NOT_CREATED', message: reason };
  }
  // > The author's own worktree script writes and needs the same note.
  const setting = `branch.${branch}.agentWorktreeBase`;
  const noted = await checkout.git(['config', setting, commit]);
  const data = {
    ...{ checkout: directory, ...windowsPath({ ...place, directory }) },
    ...{ branch, base: from.name, commit },
  };
  if (!problem && noted.code !== 0) {
    const message = `The worktree is complete, but Git could not note its base in \`${setting}\`. ${excerpt(noted)}`;
    return { status: 'partial', code: 'BASE_NOT_NOTED', message: message.trim(), data };
  }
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
