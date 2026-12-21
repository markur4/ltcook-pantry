/** Shows a checkout, its branch and its pull request, with the comments and checks on it. */
import { type Checkout } from '../git/checkout.js';
import { GitHub, type PullRequest } from '../git/github.js';
import { expectedFailure, stop } from '../git/turns.js';
import { readComments, type PullRequestComment } from './comments.js';
import { DeliverFailure, type DeliverResult, UNEXPECTED } from './seam.js';
import { describe, type OnUnexpectedError } from './shared.js';

export async function status(
  checkout: Checkout,
  { target: named, ...choice }: { target?: string } & StatusChoice,
): Promise<DeliverResult> {
  const branch = await checkout.branch();
  const remote = await checkout.remote(branch);
  const into = named ?? (await checkout.target(remote));
  const head = await checkout.commit('HEAD');
  const changes = await checkout.changes();

  const distance = async (other: string) => {
    const counts = await checkout.distance('HEAD', other);
    return counts && { name: other, ...counts };
  };
  const compared = (await distance(into)) ?? (remote && (await distance(`${remote}/${into}`)));
  // > Before the first commit no branch exists yet, also not the one that the work will go into.
  if (named !== undefined && head && !compared)
    stop(
      'blocked',
      'NO_TARGET',
      `There is no branch ${into}${remote ? `, neither here nor on ${remote} as of the last fetch` : ''}.`,
    );
  const upstream = branch && (await checkout.find(['rev-parse', '--abbrev-ref', '@{upstream}']));

  return {
    status: 'success',
    data: {
      checkout: checkout.place.directory,
      branch: branch ?? null,
      head: head ?? null,
      target: compared || into,
      upstream: (upstream && (await distance(upstream))) || null,
      changes: changes.slice(0, 50).map(({ state, path }) => `${state} ${path}`),
      ...(changes.length > 50 && { moreChanges: changes.length - 50 }),
      ...(remote &&
        branch &&
        branch !== into &&
        (await pullRequestState(checkout, remote, branch, choice))),
    },
  };
}

interface StatusChoice {
  commentsSince?: string;
  onUnexpectedError: OnUnexpectedError;
}

/** Why a part of a status is missing. */
function problemOf(error: unknown, onUnexpectedError: OnUnexpectedError) {
  const expected = expectedFailure(error);
  if (expected) return expected;
  onUnexpectedError(error, 'git_deliver_status');
  return { code: 'UNEXPECTED_ERROR', message: UNEXPECTED };
}

/** Local facts stay useful when GitHub cannot be reached. */
async function pullRequestState(
  checkout: Checkout,
  remote: string,
  branch: string,
  choice: StatusChoice,
) {
  try {
    const github = await GitHub.of(checkout, remote);
    const pr = await github?.pullRequest(branch);
    if (!github || !pr) return { pullRequest: null };
    return await details(github, pr, { ...choice, ownText: false });
  } catch (error) {
    checkout.signal.throwIfAborted();
    return { pullRequest: null, pullRequestProblem: problemOf(error, choice.onUnexpectedError) };
  }
}

/** A pull request by its number, whatever this checkout is on. */
export async function anyPullRequest(
  github: GitHub,
  number: number,
  choice: StatusChoice,
): Promise<DeliverResult> {
  const pr = await github.numbered(number);
  const { pullRequest, ...rest } = await details(github, pr, {
    ...choice,
    ownText: true,
  }).catch((error: unknown) => {
    if (!(error instanceof DeliverFailure)) throw error;
    const name = `${github.repository}#${number}`;
    throw new DeliverFailure(error.code, `A request for ${name} failed: ${error.message}`);
  });
  const text = shorten(pr.body?.trim() ?? '', shownText);
  return {
    status: 'success',
    data: {
      repository: github.repository,
      pullRequest: { ...pullRequest, branch: pr.head.ref, text },
      ...rest,
    },
  };
}

interface CommentChoice extends StatusChoice {
  /** Show also the text of what the pantry wrote. An agent knows it on its own branch only. */
  ownText: boolean;
}

async function details(github: GitHub, pr: PullRequest, choice: CommentChoice) {
  const [checks, comments, mergeable] = await Promise.all([
    github.checks(pr.head.sha),
    commentState(github, pr.number, choice),
    pr.state === 'open' ? github.mergeable(pr) : undefined,
  ]);
  return {
    pullRequest: {
      ...describe(pr),
      title: pr.title,
      ...(mergeable !== undefined && { mergeable }),
      ...(pr.merged_at && { mergeCommit: pr.merge_commit_sha }),
    },
    checks,
    ...comments,
  };
}

const shownComments = 20;
/** How many characters of a comment, and of a pull request's own text, are shown. */
const shownComment = 2000;
const shownText = 6000;

function shorten(text: string, limit: number): string {
  const more = text.length - limit;
  return more > 0 ? `${text.slice(0, limit)}… (${more} more characters)` : text;
}

/** The pull request and its checks stay useful when the comments cannot be read. */
async function commentState(
  { caller, repository }: GitHub,
  number: number,
  { commentsSince: named, ownText, onUnexpectedError }: CommentChoice,
) {
  try {
    const found = await readComments({ ...caller, repository, number });
    const { pushedAt, comments, notRead } = found;
    // > Without a time of the push, every comment is shown, so that none goes unnoticed.
    const since = named ?? pushedAt;
    const isNew = ({ at }: PullRequestComment) => !since || Date.parse(at) >= Date.parse(since);
    const recent = comments.filter(isNew);
    const earlier = comments.filter((comment) => !isNew(comment) && comment.name === undefined);
    const latest = earlier.at(-1);
    const shown = {
      lastPush: pushedAt ?? null,
      new: recent.slice(-shownComments).map((comment) => show(comment, ownText)),
      ...(recent.length > shownComments && { moreNew: recent.length - shownComments }),
      earlier: earlier.length,
      ...(latest && {
        latestEarlier: { author: latest.author ?? null, at: latest.at, url: latest.url },
      }),
      ...(notRead && { notRead }),
    };
    return { comments: shown };
  } catch (error) {
    caller.signal.throwIfAborted();
    return { comments: null, commentsProblem: problemOf(error, onUnexpectedError) };
  }
}

function show(
  { author, sameAccount, name, text, code: _, ...comment }: PullRequestComment,
  ownText: boolean,
) {
  return {
    ...comment,
    author: author ?? null,
    ...(name !== undefined ? { writtenByPantry: name } : sameAccount && { sameAccount }),
    ...((name === undefined || ownText) && { text: shorten(text, shownComment) }),
  };
}
