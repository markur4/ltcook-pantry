/** Opens or updates a pull request, and writes a named comment on it. */
import { type Checkout } from '../git/checkout.js';
import { GitHub } from '../git/github.js';
import { remoteHead } from '../git/remote.js';
import { stop } from '../git/turns.js';
import { findNamed, mark, type NamedComment } from './comments.js';
import { type DeliverResult } from './seam.js';
import { type BeforeMutation, describe, refused, requireGitHub } from './shared.js';

export async function openPullRequest(
  checkout: Checkout,
  input: { target?: string; title?: string; body?: string; draft: boolean },
  beforeMutation: BeforeMutation,
): Promise<DeliverResult> {
  const branch = await checkout.requireBranch();
  const { remote, login, github } = await requireGitHub(checkout, branch);
  const into = input.target ?? (await checkout.target(remote));
  if (branch === into)
    stop(
      'blocked',
      'TARGET_BRANCH',
      `${branch} is the target branch. Open the pull request from a working branch.`,
    );

  const head = await checkout.read(['rev-parse', 'HEAD']);
  const existing = await github.pullRequest(branch);
  // > A merge removes the remote branch. Asking for a push here would bring it back.
  if (existing?.merged_at && existing.head.sha === head && existing.base.ref === into)
    stop(
      'blocked',
      'PR_MERGED',
      `Pull request ${existing.number} is merged, and ${branch} has no newer commit. To change its title or body, use \`gh pr edit ${existing.number}\`.`,
    );
  const pushed = await remoteHead(checkout, { remote, login }, branch);
  if (pushed.failure) return { status: 'failure', ...pushed.failure };
  if (pushed.commit !== head)
    stop(
      'blocked',
      'PUSH_FIRST',
      `${remote}/${branch} does not have the current commit yet. Push it with git_deliver_push, then repeat the call.`,
    );

  if (existing?.state === 'open') {
    if (input.target && existing.base.ref !== input.target)
      stop(
        'blocked',
        'OTHER_TARGET',
        `The pull request targets ${existing.base.ref}. Leave out \`target\` to keep that, or change it with \`gh pr edit ${existing.number} --base ${input.target}\`.`,
      );
    const { title, body } = input;
    const same = (title ?? existing.title) === existing.title && body === undefined;
    if (!same) {
      await beforeMutation('update the pull request');
      const updated = await github.update(existing, { title, body });
      if (updated.code !== 0) return refused(updated, 'PR_NOT_UPDATED');
    }
    return { status: 'success', data: describe(await github.reload(existing)) };
  }

  const title =
    input.title ?? stop('blocked', 'TITLE_REQUIRED', 'A new pull request needs a title.');
  await beforeMutation('open a pull request');
  const created = await github.create({
    ...{ head: branch, base: into, title },
    ...{ body: input.body ?? '', draft: input.draft },
  });
  // > Look again even after an error, since the request may have arrived.
  const opened = await github.pullRequest(branch);
  if (opened?.state === 'open') return { status: 'success', data: describe(opened) };
  return refused(created, 'PR_NOT_OPENED');
}

export async function comment(
  checkout: Checkout,
  { name, body, pullRequest }: { name: string; body: string; pullRequest?: number },
  beforeMutation: BeforeMutation,
): Promise<DeliverResult> {
  const branch = await checkout.branch();
  const { github } = await requireGitHub(checkout, branch);
  const number =
    pullRequest ??
    (branch ? (await github.pullRequest(branch))?.number : undefined) ??
    stop(
      'blocked',
      'NO_PULL_REQUEST',
      `${branch ?? 'This checkout'} has no pull request. Open one, or name its number.`,
    );
  const find = () => findNamed(checkout, { repository: github.repository, number }, name);
  const text = body.replaceAll('\r\n', '\n');
  const isCurrent = (found: NamedComment) => found.text.replaceAll('\r\n', '\n') === text;
  const done = (change: 'created' | 'updated' | 'none', url: string): DeliverResult => ({
    status: 'success',
    data: { name, pullRequest: number, change, url },
  });

  const existing = await find();
  if (existing && isCurrent(existing)) return done('none', existing.url);
  await beforeMutation(existing ? 'update the comment' : 'write a comment');
  const sent = await github.comment(number, mark(name, text), existing?.id);
  const change = existing ? 'updated' : 'created';
  if (sent.code === 0) return done(change, GitHub.addressOf(sent));
  // > Look again after an error, since the request may have arrived.
  const written = await find();
  return written && isCurrent(written)
    ? done(change, written.url)
    : refused(sent, 'COMMENT_NOT_WRITTEN');
}
