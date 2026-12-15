/** Comments and reviews on a pull request: what others wrote, and what the pantry wrote. */
import * as z from 'zod';
import { stop } from './checkout.js';
import { gh, type GitHubCaller } from './github.js';
import { excerpt } from '../place/run.js';

// ===============================================================
// == Reading

export interface PullRequestComment {
  kind: 'comment' | 'review' | 'line comment';
  /** Missing for a deleted account. */
  author?: string;
  /** Written with the account that asks, by an agent or by its owner. */
  sameAccount: boolean;
  /** The comment's name, when the pantry wrote it with the account that asks. */
  name?: string;
  /** When it was sent or last edited. */
  at: string;
  text: string;
  url: string;
  /** What the review decided. Its line comments carry it too. */
  verdict?: string;
  path?: string;
  /** Missing when the line has changed since. */
  line?: number;
  /** The part of the change that a line comment is about, as a diff. */
  code?: string;
}

export interface PullRequestComments {
  /** When the last commit reached GitHub. Missing when GitHub does not say. */
  pushedAt?: string;
  /**
   * Oldest first. At most the newest 100 comments, the newest 100 reviews and the first 100 line
   * comments of each review.
   */
  comments: PullRequestComment[];
  /** How many comments, reviews and line comments exist beyond those. */
  notRead: number;
}

const author = z.object({ login: z.string() }).nullable(); // < Null for a deleted account.
const comment = z.object({
  fullDatabaseId: z.string(),
  author,
  viewerDidAuthor: z.boolean(),
  body: z.string(),
  createdAt: z.string(),
  lastEditedAt: z.string().nullable(),
  url: z.string(),
});
const review = z.object({
  author,
  viewerDidAuthor: z.boolean(),
  state: z.string(),
  body: z.string(),
  submittedAt: z.string().nullable(), // < Null while its author still writes it.
  lastEditedAt: z.string().nullable(),
  url: z.string(),
  comments: z.object({
    totalCount: z.number(),
    nodes: z.array(
      z.object({
        path: z.string(),
        line: z.number().nullable(),
        body: z.string(),
        diffHunk: z.string(),
        lastEditedAt: z.string().nullable(),
        url: z.string(),
      }),
    ),
  }),
});
const conversation = z.object({
  headRefOid: z.string(),
  headRefName: z.string(),
  headRepository: z.object({ nameWithOwner: z.string() }).nullable(), // < Null for a deleted fork.
  comments: z.object({ totalCount: z.number(), nodes: z.array(comment) }),
  reviews: z.object({ totalCount: z.number(), nodes: z.array(review) }),
});
const commentFields =
  'fullDatabaseId author { login } viewerDidAuthor body createdAt lastEditedAt url';

/**
 * Read what was written about a pull request. It needs no checkout, only a place in which `gh`
 * can run. The caller decides whose comments count. Throws when GitHub cannot be asked.
 */
export async function readComments({
  repository,
  number,
  ...caller
}: GitHubCaller & { repository: string; number: number }): Promise<PullRequestComments> {
  const found = conversation.parse(
    await askPullRequest(
      caller,
      { repository, number },
      `headRefOid headRefName headRepository { nameWithOwner }
      comments(last: 100) { totalCount nodes { ${commentFields} } }
      reviews(last: 100) { totalCount nodes {
        author { login } viewerDidAuthor state body submittedAt lastEditedAt url
        comments(first: 100) { totalCount nodes { path line body diffHunk lastEditedAt url } }
      } }`,
    ),
  );
  const comments = [
    ...found.comments.nodes.map(fromComment),
    ...found.reviews.nodes.flatMap(fromReview),
  ].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
  const lists = [
    found.comments,
    found.reviews,
    ...found.reviews.nodes.map((each) => each.comments),
  ];
  const notRead = lists.reduce((sum, { totalCount, nodes }) => sum + totalCount - nodes.length, 0);
  return { pushedAt: await pushTime(caller, found), comments, notRead };
}

function fromComment(node: z.infer<typeof comment>): PullRequestComment {
  const { name, text } = unmark(node.body);
  const own = node.viewerDidAuthor && name !== undefined;
  return {
    kind: 'comment',
    author: node.author?.login,
    sameAccount: node.viewerDidAuthor,
    // > Anyone can copy the marker, so it counts only in a comment of the same account.
    ...(own && { name }),
    at: latest(node.createdAt, node.lastEditedAt),
    text: own ? text : node.body.trim(),
    url: node.url,
  };
}

/** A review and its line comments, which GitHub sends together. */
function fromReview(node: z.infer<typeof review>): PullRequestComment[] {
  const { submittedAt } = node;
  if (!submittedAt) return [];
  const shared = {
    author: node.author?.login,
    sameAccount: node.viewerDidAuthor,
    verdict: node.state.toLowerCase().replaceAll('_', ' '),
  };
  const lines = node.comments.nodes.map(
    ({ path, line, body, diffHunk, lastEditedAt, url }): PullRequestComment => ({
      kind: 'line comment',
      ...shared,
      // > GitHub dates a line comment when its author began to write it, not when it was sent.
      at: latest(submittedAt, lastEditedAt),
      text: body.trim(),
      url,
      path,
      ...(line !== null && { line }),
      code: diffHunk,
    }),
  );
  const text = node.body.trim();
  // > GitHub wraps each single line comment into a review that says nothing itself.
  if (!text && node.state === 'COMMENTED') return lines;
  const at = latest(submittedAt, node.lastEditedAt);
  return [{ kind: 'review', ...shared, at, text, url: node.url }, ...lines];
}

function latest(sent: string, edited: string | null): string {
  return edited && Date.parse(edited) > Date.parse(sent) ? edited : sent;
}

/** A commit only says when it was made, so this asks GitHub's log of the branch. */
async function pushTime(
  caller: GitHubCaller,
  { headRefOid, headRefName, headRepository }: z.infer<typeof conversation>,
): Promise<string | undefined> {
  if (!headRepository) return undefined;
  const ref = encodeURIComponent(`refs/heads/${headRefName}`);
  const log = await gh(caller, [
    ...['api', '--hostname', 'github.com'],
    `repos/${headRepository.nameWithOwner}/activity?ref=${ref}&per_page=100`,
  ]);
  if (log.code !== 0) return undefined;
  return z
    .array(z.object({ after: z.string(), timestamp: z.string() }))
    .parse(JSON.parse(log.stdout))
    .find(({ after }) => after === headRefOid)?.timestamp; // < The newest comes first.
}

async function askPullRequest(
  caller: GitHubCaller,
  { repository, number }: { repository: string; number: number },
  fields: string,
): Promise<unknown> {
  const [owner, name] = repository.split('/');
  const query = `query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${fields} } }
  }`;
  const asked = await gh(
    caller,
    ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
    JSON.stringify({ query, variables: { owner, name, number } }),
  );
  if (/Could not resolve to a PullRequest/.test(asked.stderr))
    stop('blocked', 'NO_PULL_REQUEST', `${repository} has no pull request ${number}.`);
  if (asked.code !== 0) throw new Error(`GitHub request failed: ${excerpt(asked)}`);
  return z
    .object({ data: z.object({ repository: z.object({ pullRequest: z.unknown() }) }) })
    .parse(JSON.parse(asked.stdout)).data.repository.pullRequest;
}

// ===============================================================
// == Comments with a name

export interface NamedComment {
  id: string;
  url: string;
  text: string;
}

/** The comment that the pantry wrote under this name with the same account. */
export async function findNamed(
  caller: GitHubCaller,
  pullRequest: { repository: string; number: number },
  name: string,
): Promise<NamedComment | undefined> {
  const page = z.object({
    comments: z.object({
      pageInfo: z.object({ hasPreviousPage: z.boolean(), startCursor: z.string().nullable() }),
      nodes: z.array(comment),
    }),
  });
  let before: string | null = null;
  do {
    const answer = await askPullRequest(
      caller,
      pullRequest,
      `comments(last: 100, before: ${JSON.stringify(before)}) {
        pageInfo { hasPreviousPage startCursor } nodes { ${commentFields} }
      }`,
    );
    const { pageInfo, nodes }: z.infer<typeof page>['comments'] = page.parse(answer).comments;
    const found = nodes.findLast((node) => fromComment(node).name === name);
    if (found) return { id: found.fullDatabaseId, url: found.url, text: fromComment(found).text };
    before = pageInfo.hasPreviousPage ? pageInfo.startCursor : null;
  } while (before);
  return undefined;
}

/** GitHub does not show this line. It tells the pantry which comment to update. */
export function mark(name: string, text: string): string {
  return `<!-- pantry: ${name} -->\n${text}`;
}

function unmark(body: string): { name?: string; text: string } {
  const [line, name] = /^<!-- pantry: (.+) -->\s*/.exec(body) ?? [''];
  return { name, text: body.slice(line.length).trim() };
}
