/** Merges the verified commit into the target branch, through GitHub or locally. */
import { type Checkout } from '../git/checkout.js';
import { type Committed } from '../git/commit.js';
import { gitReason } from '../git/reason.js';
import { remoteHead } from '../git/remote.js';
import { stop } from '../git/turns.js';
import { excerpt } from '../place/run.js';
import { DeliverFailure, type DeliverResult } from './seam.js';
import {
  type BeforeMutation,
  describe,
  type OnUnexpectedError,
  refused,
  requireGitHub,
  success,
} from './shared.js';
import { cleanUp, deleteLocalBranch } from './clean-up.js';

interface MergeInput {
  target?: string;
  head: string;
  message?: string;
}

export async function merge(
  checkout: Checkout,
  input: MergeInput,
  beforeMutation: BeforeMutation,
  onUnexpectedError: OnUnexpectedError,
): Promise<DeliverResult> {
  const branch = await checkout.requireBranch();
  const head = await checkout.read(['rev-parse', 'HEAD']);
  if (head !== input.head)
    stop(
      'blocked',
      'HEAD_CHANGED',
      `${branch} is at ${head}, not at the commit you verified. Verify that commit, then repeat the call with it as \`head\`.`,
    );
  const hasRemote = Boolean(await checkout.read(['remote']));
  return hasRemote
    ? mergePullRequest(checkout, branch, input, beforeMutation, onUnexpectedError)
    : mergeLocally(checkout, branch, input, beforeMutation, onUnexpectedError);
}

async function mergePullRequest(
  checkout: Checkout,
  branch: string,
  { head, message, target: named }: MergeInput,
  beforeMutation: BeforeMutation,
  onUnexpectedError: OnUnexpectedError,
): Promise<DeliverResult> {
  const { remote, login, github } = await requireGitHub(checkout, branch);
  let pr =
    (await github.pullRequest(branch)) ??
    stop(
      'blocked',
      'NO_PULL_REQUEST',
      `${branch} has no pull request. Open one with git_deliver_pr.`,
    );
  if (pr.head.sha !== head)
    stop(
      'blocked',
      'PR_HEAD_CHANGED',
      `The pull request ends at ${pr.head.sha}, not at ${head}. Push this checkout with git_deliver_push if it is newer. Otherwise fetch the newer commits and verify them.`,
    );
  if (named && pr.base.ref !== named)
    stop(
      'blocked',
      'OTHER_TARGET',
      `The pull request targets ${pr.base.ref}. Leave out \`target\` to merge it there, or change it with \`gh pr edit ${pr.number} --base ${named}\`.`,
    );

  if (!pr.merged_at) {
    if (pr.state === 'closed')
      stop(
        'blocked',
        'PR_CLOSED',
        `Pull request ${pr.number} was closed without merging. Ask the user whether it should be reopened.`,
      );
    const wasDraft = pr.draft;
    if (wasDraft) {
      await beforeMutation('mark the pull request ready');
      const ready = await github.ready(pr);
      if (ready.code !== 0) return refused(ready, 'PR_NOT_READY');
    }
    await beforeMutation('merge the pull request');
    const merged = await github.merge(pr, head, message);
    pr = await github.reload(pr);
    if (!pr.merged_at) {
      const result = refused(merged, 'PR_NOT_MERGED');
      return wasDraft && result.status === 'failure' ? { ...result, status: 'partial' } : result;
    }
  }

  const into = pr.base.ref;
  const tracking = `refs/remotes/${remote}/${into}`;
  const data = { commit: pr.merge_commit_sha, target: into, pullRequest: describe(pr) };
  const left = await cleanUp(checkout, onUnexpectedError, async (attempt) => {
    await attempt('delete the remote branch', async () => {
      const current = await remoteHead(checkout, { remote, login }, branch);
      if (current.failure) return current.failure.message;
      if (!current.commit) return undefined;
      if (current.commit !== head) return 'It has newer commits.';
      await beforeMutation('delete the remote branch');
      const ref = `refs/heads/${branch}`;
      // > The lease deletes the branch only while it still ends at the merged commit.
      const lease = `--force-with-lease=${ref}:${head}`;
      const deleted = await checkout.git([...login, 'push', lease, '--', remote, `:${ref}`], {
        timeoutSeconds: 180,
      });
      return deleted.code === 0 ? undefined : gitReason(deleted);
    });
    await attempt(`update local ${into}`, async () => {
      await beforeMutation('fetch');
      const fetched = await checkout.git(
        [...login, 'fetch', '--no-tags', '--', remote, `+refs/heads/${into}:${tracking}`],
        { timeoutSeconds: 180 },
      );
      if (fetched.code !== 0) return gitReason(fetched);
      const other = await checkout.checkoutOf(into);
      await other?.requireIdle();
      const place = other ?? (await checkoutFor(checkout, into, tracking, beforeMutation));
      await beforeMutation(`update local ${into}`);
      // > Somebody may have changes there. Git keeps them, and refuses when the update would
      // > overwrite one. The options hold for ignored files and against the user's settings.
      const updated = await place.git([
        ...['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--quiet'],
        tracking,
      ]);
      return updated.code === 0 ? undefined : gitReason(updated);
    });
    await attempt('delete the local branch', () =>
      deleteLocalBranch(checkout, branch, head, into, data, beforeMutation, tracking),
    );
  });
  return merged(data, left);
}

async function mergeLocally(
  checkout: Checkout,
  branch: string,
  { head, message, target: named }: MergeInput,
  beforeMutation: BeforeMutation,
  onUnexpectedError: OnUnexpectedError,
): Promise<DeliverResult> {
  const into = named ?? (await checkout.target(undefined));
  if (branch === into)
    stop(
      'blocked',
      'TARGET_BRANCH',
      `${branch} is the target branch. Switch to the branch that should be merged.`,
    );
  const tip =
    (await checkout.commit(`refs/heads/${into}`)) ??
    stop('blocked', 'NO_TARGET', `There is no local branch ${into}.`);
  const finish = async (data: Record<string, unknown>) =>
    merged(
      data,
      await cleanUp(checkout, onUnexpectedError, (attempt) =>
        attempt('delete the local branch', () =>
          deleteLocalBranch(checkout, branch, head, into, data, beforeMutation),
        ),
      ),
    );
  if (await checkout.isAncestor(head, tip))
    return finish({ commit: tip, target: into, alreadyMerged: true });

  const preview = await checkout.git(['merge-tree', '--write-tree', '--name-only', tip, head]);
  // > Git answers 1 for a conflict. Everything else is a failure.
  if (preview.timedOut || preview.code > 1)
    throw new DeliverFailure(
      preview.timedOut ? 'GIT_NO_ANSWER' : 'GIT_FAILED',
      `git merge-tree failed: ${gitReason(preview)}`,
    );
  if (preview.code !== 0)
    stop('blocked', 'MERGE_CONFLICT', `Merge ${into} into ${branch} first.\n${excerpt(preview)}`);
  const tree = preview.stdout.split('\n')[0]!;
  await checkout.requireTrackedUnchanged();
  await checkout.requireIdle();

  const place = await checkoutFor(checkout, into, undefined, beforeMutation);
  const isExpected = async (where: Checkout) => (await where.find(['write-tree'])) === tree;
  /** Return to the state before this call, unless someone else staged work in the meantime. */
  const undo = async (): Promise<boolean> => {
    const own = place.detached();
    if (await own.commit('MERGE_HEAD')) {
      if (!(await isExpected(own))) return false;
      await own.change(['merge', '--abort']);
    }
    if (place === checkout && (await own.commit('HEAD')) === tip)
      await own.change(['switch', '--quiet', branch]);
    return true;
  };

  let recorded: Committed;
  try {
    await beforeMutation(`merge into ${into}`);
    // > Committing separately keeps one path for hooks, signing and the unsigned fallback.
    const started = await place.git([
      ...['merge', '--no-ff', '--no-commit', '--no-overwrite-ignore', '--quiet'],
      head,
    ]);
    // > It may have replaced some files already, so this must not end as `failure`.
    if (started.timedOut)
      throw new DeliverFailure('GIT_NO_ANSWER', `git merge failed: ${gitReason(started)}`);
    recorded =
      started.code === 0 && (await isExpected(place))
        ? await place.record(message ?? `Merge branch '${branch}' into ${into}`, beforeMutation)
        : {
            code: 'MERGE_NOT_STARTED',
            message:
              started.code === 0
                ? 'Git staged something else than the merge that was checked before.'
                : gitReason(started),
          };
  } catch (error) {
    await undo().catch(() => {}); // < The original error matters more.
    throw error;
  }
  if (!('code' in recorded)) {
    const addedByHooks = await place.differences(tree, recorded.commit);
    const { data } = success(recorded, addedByHooks);
    return finish({ ...data, target: into });
  }
  // > A problem while undoing must not hide why there is no merge, or that something may be left.
  const undone = await undo().catch(() => undefined);
  if (undone) return { status: 'failure', ...recorded };
  if (undone === undefined)
    return {
      status: 'unknown',
      code: 'MERGE_LEFT_OPEN',
      message: `${place.place.directory} may still be on ${into} with an uncommitted merge, because Git did not confirm that it was undone.\n${recorded.message}`,
    };
  return {
    status: 'partial',
    code: 'MERGE_LEFT_OPEN',
    message: `${place.place.directory} is on ${into} with an uncommitted merge. Something else was staged there since, by a hook or another process, so it was not undone.\n${recorded.message}`,
  };
}

function merged(data: Record<string, unknown>, left: string[]): DeliverResult {
  return left.length
    ? { status: 'partial', code: 'MERGED_CLEANUP_LEFT', data: { ...data, left } }
    : { status: 'success', data };
}

// -- Merge helpers

/** A clean checkout on the target branch: the worktree that has it, else this one. */
async function checkoutFor(
  checkout: Checkout,
  into: string,
  start: string | undefined,
  beforeMutation: BeforeMutation,
): Promise<Checkout> {
  const other = await checkout.checkoutOf(into);
  if (other) {
    await other.requireTrackedUnchanged();
    await other.requireIdle();
    return other;
  }
  await checkout.requireTrackedUnchanged();
  await beforeMutation(`switch to ${into}`);
  const exists = await checkout.commit(`refs/heads/${into}`);
  const args = exists || !start ? [into] : ['--create', into, '--track', start];
  const switched = await checkout.git(['switch', '--quiet', '--no-overwrite-ignore', ...args]);
  if (switched.code !== 0) {
    const reason = gitReason(switched);
    // > A hook can fail after the switch, and a switch that was stopped may have replaced files.
    // > Without an answer, the checkout may be on the target branch too.
    if (switched.timedOut || (await checkout.branch().catch(() => into)) === into)
      throw new DeliverFailure(
        'SWITCH_FAILED',
        `${checkout.place.directory} may be on ${into} now. ${reason}`,
      );
    stop('failure', 'SWITCH_FAILED', reason);
  }
  return checkout;
}
