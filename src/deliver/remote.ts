/** How Git reaches a remote, and what to say when it does not answer. */
import * as z from 'zod';
import { type Checkout, stop } from './checkout.js';
import { GitHub } from './github.js';
import { excerpt, type RunResult } from '../place/run.js';

/** The caller's choice to use the GitHub CLI's login, as a tool input. */
export const via = z.enum(['gh']).optional();

/** How Git reaches the remote for one action. */
export interface Route {
  remote: string;
  /** Git options that replace the SSH key with the GitHub CLI's login. */
  login: readonly string[];
  /** What to do when the SSH key is the reason that the remote cannot be used. */
  advice?: string;
}

export async function remoteHead(checkout: Checkout, route: Route, branch: string) {
  const ref = `refs/heads/${branch}`;
  const listed = await checkout.git(
    [...route.login, 'ls-remote', '--refs', '--', route.remote, ref],
    { timeoutSeconds: 60 },
  );
  if (listed.code !== 0) return { failure: unreachable(route, listed) };
  const line = listed.stdout.split('\n').find((entry) => entry.endsWith(`\t${ref}`));
  return { commit: line?.split('\t')[0] };
}

/** Say why the remote could not be used. An SSH key that waits looks like a slow network. */
export function unreachable({ remote, advice }: Route, result: RunResult) {
  const keyFailed = /\bagent\b.*(?:refused|failed|error)|denied \(publickey/i.test(result.stderr);
  return {
    code: result.timedOut ? 'REMOTE_NO_ANSWER' : 'REMOTE_UNAVAILABLE',
    message: [
      result.timedOut ? `${remote} did not answer in time.` : excerpt(result),
      ...(advice && (result.timedOut || keyFailed) ? [advice] : []),
    ].join('\n'),
  };
}

/** How to reach a remote. Another route than the remote's own is the caller's choice and never automatic. */
export async function routeTo(checkout: Checkout, remote: string, via?: 'gh'): Promise<Route> {
  const github = await GitHub.of(checkout, remote);
  if (via === 'gh') {
    if (!github) stop('blocked', 'NOT_ON_GITHUB', `${remote} is not a GitHub repository.`);
    await github.requireLogin();
    return { remote, login: await github.login(checkout, remote) };
  }
  const advice =
    'The SSH key may be locked or waiting for an approval on the desktop. Repeat the call once it works';
  const other = ', or pass `via: "gh"` to use the GitHub CLI\'s login';
  return { remote, login: [], advice: `${advice}${github ? other : ''}.` };
}
