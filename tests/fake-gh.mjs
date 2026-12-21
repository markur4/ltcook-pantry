// A stand-in for the GitHub CLI. It keeps pull requests in a file and merges in a real bare repository.
import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const { FAKE_GH_STATE: file, FAKE_GH_REPOSITORY: bare } = process.env;
const state = JSON.parse(readFileSync(file, 'utf8'));
// > Status reads this file from several calls at once, so none may find it half written.
const save = () => {
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(state));
  renameSync(`${file}.${process.pid}`, file);
};
const git = (...args) =>
  execFileSync('git', ['-C', bare, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const fail = (status, message) => {
  console.error(`gh: ${message} (HTTP ${status})`);
  process.exit(1);
};
const tip = (branch) => git('rev-parse', `refs/heads/${branch}`);
const view = (pr) => ({
  ...pr,
  head: { ref: pr.head, sha: pr.merged_at || pr.state === 'closed' ? pr.sha : tip(pr.head) },
  base: { ref: pr.base },
});
// > A list never says whether a pull request merges. Only a request for one pull request does.
const listed = (pr) => {
  const shown = view(pr);
  delete shown.mergeable;
  return shown;
};

const args = process.argv.slice(2);
if (args.join(' ') === 'auth git-credential get') {
  console.log('username=cook\npassword=login-of-gh');
  process.exit();
}
// > Status asks for these while it asks for the checks, so they do not write the file.
if (args[3] === 'graphql') {
  if (state.refuse === 'graphql') fail(502, 'Bad gateway');
  const { query, variables } = JSON.parse(readFileSync(0, 'utf8'));
  const pr = state.pulls.find(({ number }) => number === variables.number);
  if (!pr) {
    console.error(`gh: Could not resolve to a PullRequest with the number of ${variables.number}.`);
    process.exit(1);
  }
  const written = ({ login, ...node }, index) => ({
    ...{ url: `${pr.html_url}#${index}`, lastEditedAt: null, ...node },
    ...{ author: login && { login }, viewerDidAuthor: login === 'cook' },
  });
  const comments = (state.comments ?? [])
    .map((node, index) => written({ fullDatabaseId: String(index), ...node }, index))
    .filter(({ pull }) => pull === pr.number);
  const reviews = (state.reviews ?? []).map(({ comments = [], ...node }, index) => ({
    ...written(node, `review${index}`),
    comments: {
      totalCount: comments.length,
      nodes: comments.slice(0, 100).map((line) => ({ url: '', lastEditedAt: null, ...line })),
    },
  }));
  const end = Number(/before: "(\d+)"/.exec(query)?.[1] ?? comments.length);
  const start = Math.max(0, end - 100);
  const pullRequest = {
    ...{ headRefOid: view(pr).head.sha, headRefName: pr.head },
    headRepository: { nameWithOwner: 'cook/menu' },
    comments: {
      totalCount: comments.length,
      pageInfo: { hasPreviousPage: start > 0, startCursor: String(start) },
      nodes: comments.slice(start, end),
    },
    reviews: { totalCount: reviews.length, nodes: reviews },
  };
  console.log(JSON.stringify({ data: { repository: { pullRequest } } }));
  process.exit();
}
if (args[3]?.startsWith('repos/cook/menu/activity?')) {
  if (state.refuse === 'activity') fail(403, 'Resource not accessible');
  console.log(JSON.stringify(state.pushes ?? []));
  process.exit();
}

state.calls.push(args.slice(0, 6).join(' '));
let reply;
if (args[0] === 'pr' && args[1] === 'ready') {
  state.pulls.find(({ number }) => number === Number(args[2])).draft = false;
} else {
  const [, , , url] = args;
  const method = args[5];
  const body = args.includes('--input') ? JSON.parse(readFileSync(0, 'utf8')) : {};
  if (!url.startsWith('repos/cook/menu/') && url !== 'rate_limit') fail(404, 'Not Found');
  const endpoint = url.replace('repos/cook/menu/', '');
  const pr = state.pulls.find(
    ({ number }) => number === Number(/^pulls\/(\d+)/.exec(endpoint)?.[1]),
  );
  if (endpoint.startsWith('commits/')) {
    if (state.refuse === 'checks') fail(502, 'Bad gateway');
    const known = state.checks ?? [
      { name: 'lint', status: 'completed', conclusion: 'success' },
      { name: 'test', status: 'completed', conclusion: 'failure' },
    ];
    const end = Number(/[?&]page=(\d+)/.exec(endpoint)?.[1] ?? 1) * 100;
    // > `lateChecks` start after the first page was read, and GitHub lists the newest first.
    const late = end > 100 ? (state.lateChecks ?? []) : [];
    const runs = [
      ...late.map((run, at) => ({ id: 10_000 + at, ...run })),
      ...known.map((run, at) => ({ id: at + 1, ...run })),
    ];
    reply = { total_count: runs.length, check_runs: runs.slice(end - 100, end) };
  } else if (endpoint.startsWith('issues/')) {
    if (state.refuse === 'comments') fail(403, 'Conversation is locked');
    state.comments ??= [];
    let [, pull, id] = /^issues\/(?:(\d+)\/comments|comments\/(\d+))$/.exec(endpoint);
    if (method === 'PATCH') Object.assign(state.comments[id], body);
    else {
      const createdAt = new Date().toISOString();
      id = state.comments.push({ pull: Number(pull), login: 'cook', createdAt, ...body }) - 1;
    }
    reply = { html_url: `https://github.com/cook/menu/pull/${state.comments[id].pull}#${id}` };
    if (state.loseReply) {
      save();
      console.error('connection reset');
      process.exit(1);
    }
  } else if (method === 'POST') {
    if (state.pulls.some(({ head, state }) => head === body.head && state === 'open'))
      fail(422, 'A pull request already exists');
    if (state.refusePull) fail(422, 'No commits between main and pie');
    const number = state.pulls.length + 1;
    state.pulls.push({
      ...{ ...body, number, state: 'open', merged_at: null, merge_commit_sha: null },
      html_url: `https://github.com/cook/menu/pull/${number}`,
    });
    reply = {};
  } else if (method === 'PATCH') {
    Object.assign(pr, body);
    reply = view(pr);
  } else if (method === 'PUT') {
    if (pr.draft) fail(405, 'Pull Request is still a draft');
    if (body.merge_method !== 'merge') fail(405, 'Merge commits only');
    if (state.refuseMerge) fail(405, 'Required review is missing');
    if (tip(pr.head) !== body.sha) fail(409, 'Head branch was modified');
    const tree = git('merge-tree', '--write-tree', tip(pr.base), body.sha);
    const parents = ['-p', tip(pr.base), '-p', body.sha];
    const merge = git('commit-tree', tree, ...parents, '-m', body.commit_title ?? 'Merge');
    git('update-ref', `refs/heads/${pr.base}`, merge);
    Object.assign(pr, {
      state: 'closed',
      merged_at: 'now',
      merge_commit_sha: merge,
      sha: body.sha,
    });
    reply = { merged: true };
    if (state.loseReply) {
      save();
      console.error('connection reset');
      process.exit(1);
    }
  } else if (state.refuse === 'pull' && endpoint.startsWith('pulls/')) fail(502, 'Bad gateway');
  else if (pr) reply = { mergeable: true, ...view(pr) };
  else if (/^pulls\/\d+$/.test(endpoint)) fail(404, 'Not Found');
  else if (endpoint.startsWith('pulls?state=open&sort=updated&direction=desc&')) {
    const limit = Number(new URL(url, 'https://x').searchParams.get('per_page'));
    reply = state.pulls
      .filter(({ state }) => state === 'open')
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, limit)
      .map(listed);
  } else {
    const branch = new URL(url, 'https://x').searchParams.get('head');
    reply = state.pulls
      .filter(({ head }) => `cook:${head}` === branch)
      .map(listed)
      .reverse();
  }
}
save();
if (reply) console.log(JSON.stringify(reply));
