/** Removes a merged branch and runs the cleanup steps, so that one failure leaves the others. */
import { type Checkout } from '../git/checkout.js';
import { gitReason } from '../git/reason.js';
import { expectedFailure } from '../git/turns.js';
import { UNEXPECTED } from './seam.js';
import { type BeforeMutation, type OnUnexpectedError } from './shared.js';

export async function deleteLocalBranch(
  checkout: Checkout,
  branch: string,
  head: string,
  into: string,
  data: Record<string, unknown>,
  beforeMutation: BeforeMutation,
  /** The target branch as the remote has it. The local one may be behind. */
  tracking?: string,
): Promise<string | undefined> {
  const tip = await checkout.commit(`refs/heads/${branch}`);
  if (!tip) return undefined;
  if (tip !== head) return 'It has newer commits.';
  const contained =
    (await checkout.isAncestor(head, `refs/heads/${into}`)) ||
    (tracking !== undefined && (await checkout.isAncestor(head, tracking)));
  if (!contained) return `${into} does not have it.`;
  const user = await checkout.checkoutOf(branch);
  if (user) {
    const [main] = await checkout.worktrees();
    if (user.place.directory === main!.directory) return 'The main checkout is still on it.';
    data.branchKeptAt = user.place.directory; // < Whoever owns that worktree removes it.
    data.next =
      'Once no session works in that worktree, remove it and its branch with `git_worktree_remove`.';
    return undefined;
  }
  await beforeMutation('delete the local branch');
  const deleted = await checkout.deleteBranch(branch);
  return deleted.code === 0 ? undefined : gitReason(deleted);
}

/** Run every cleanup step and collect what is left. The merge stands, so no step may hide it. */
export async function cleanUp(
  { signal }: Checkout,
  onUnexpectedError: OnUnexpectedError,
  steps: (
    attempt: (step: string, work: () => Promise<string | undefined>) => Promise<void>,
  ) => Promise<void>,
): Promise<string[]> {
  const left: string[] = [];
  await steps(async (step, work) => {
    const problem = await work().catch((error: unknown) => {
      const expected = expectedFailure(error);
      if (expected) return expected.message ?? expected.code;
      if (signal.aborted) return 'The call was cancelled.';
      onUnexpectedError(error, 'git_deliver_merge');
      return UNEXPECTED;
    });
    if (problem) left.push(`${step}: ${problem}`);
  });
  return left;
}
