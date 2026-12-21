/** Types and helpers that more than one deliver feature uses. */
import { type Checkout } from '../git/checkout.js';
import { GitHub, gitHubReason, type PullRequest } from '../git/github.js';
import { stop } from '../git/turns.js';
import { type RunResult } from '../place/run.js';
import { type DeliverOperation, type DeliverResult } from './seam.js';

export type OnUnexpectedError = (error: unknown, tool: string) => void;
export type BeforeMutation = DeliverOperation<unknown>['beforeMutation'];

/** Pull requests need the GitHub CLI's login anyway, so Git uses it here too and no SSH key. */
export async function requireGitHub(checkout: Checkout, branch: string | undefined) {
  const remote =
    (await checkout.remote(branch)) ??
    stop('blocked', 'NO_REMOTE', 'The repository has no remote.');
  const github =
    (await GitHub.of(checkout, remote)) ??
    stop('blocked', 'NOT_ON_GITHUB', `${remote} is not a GitHub repository.`);
  return { remote, login: await github.login(checkout, remote), github };
}

/** GitHub answers a refusal with a 4xx status. Anything else may have taken effect. */
export function refused(result: RunResult, code: string): DeliverResult {
  const certain = /HTTP 4\d\d/.test(result.stderr);
  return { status: certain ? 'failure' : 'unknown', code, message: gitHubReason(result) };
}

/** A repository's own hooks may add files to a commit. The agent should hear about them. */
export function success(data: Record<string, unknown>, addedByHooks: string[]): DeliverResult {
  return { status: 'success', data: { ...data, ...(addedByHooks.length && { addedByHooks }) } };
}

export function describe(pr: PullRequest) {
  return {
    number: pr.number,
    url: pr.html_url,
    state: pr.merged_at ? 'merged' : pr.state,
    draft: pr.draft,
    head: pr.head.sha,
    target: pr.base.ref,
  };
}
