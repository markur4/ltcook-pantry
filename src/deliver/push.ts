/** Pushes the current branch and reads the remote back to confirm that it arrived. */
import { type Checkout } from '../git/checkout.js';
import { remoteHead, routeTo, unreachable } from '../git/remote.js';
import { stop } from '../git/turns.js';
import { excerpt } from '../place/run.js';
import { type DeliverResult } from './seam.js';
import { type BeforeMutation } from './shared.js';

export async function push(
  checkout: Checkout,
  { target: named, via }: { target?: string; via?: 'gh' },
  beforeMutation: BeforeMutation,
): Promise<DeliverResult> {
  const branch = await checkout.requireBranch();
  const remote =
    (await checkout.remote(branch)) ??
    stop('blocked', 'NO_REMOTE', 'The repository has no remote to push to.');
  if (branch === (named ?? (await checkout.target(remote))))
    stop('blocked', 'TARGET_BRANCH', `${branch} is the target branch. Push a working branch.`);
  const head = await checkout.read(['rev-parse', 'HEAD']);

  const route = await routeTo(checkout, remote, via);
  const before = await remoteHead(checkout, route, branch);
  if (before.failure) return { status: 'failure', ...before.failure };
  const data = { branch, remote, head };
  if (before.commit === head) return { status: 'success', data: { ...data, alreadyPushed: true } };
  if (before.commit && !(await checkout.isAncestor(before.commit, head)))
    stop(
      'blocked',
      'REMOTE_HAS_OTHER_COMMITS',
      `${remote}/${branch} is at ${before.commit}, which this branch does not contain. Fetch and merge it first.`,
    );

  await beforeMutation('push');
  const ref = `refs/heads/${branch}`;
  const pushed = await checkout.git(
    [...route.login, 'push', '--porcelain', '--set-upstream', '--', remote, `${ref}:${ref}`],
    { timeoutSeconds: 180 },
  );
  const after = await remoteHead(checkout, route, branch);
  if (after.commit === head) return { status: 'success', data };
  const unchanged = !after.failure && after.commit === before.commit;
  if (unchanged && pushed.timedOut) return { status: 'failure', ...unreachable(route, pushed) };
  return {
    status: unchanged ? 'failure' : 'unknown',
    code: unchanged ? 'PUSH_REJECTED' : 'PUSH_UNCONFIRMED',
    // > A push that ran out of time printed nothing that could explain it.
    message: pushed.timedOut ? unreachable(route, pushed).message : excerpt(pushed),
  };
}
