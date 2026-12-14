// A stand-in for the GitHub CLI. It keeps pull requests in a file and merges in a real bare repository.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const { FAKE_GH_STATE: file, FAKE_GH_REPOSITORY: bare } = process.env;
const state = JSON.parse(readFileSync(file, 'utf8'));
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

const args = process.argv.slice(2);
if (args.join(' ') === 'auth git-credential get') {
  console.log('username=cook\npassword=login-of-gh');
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
  const endpoint = url.replace('repos/cook/menu/', '');
  const pr = state.pulls.find(
    ({ number }) => number === Number(/^pulls\/(\d+)/.exec(endpoint)?.[1]),
  );
  if (endpoint.startsWith('commits/')) {
    reply = {
      total_count: 2,
      check_runs: [
        { name: 'lint', status: 'completed', conclusion: 'success' },
        { name: 'test', status: 'completed', conclusion: 'failure' },
      ],
    };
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
      writeFileSync(file, JSON.stringify(state));
      console.error('connection reset');
      process.exit(1);
    }
  } else if (pr) reply = view(pr);
  else {
    const branch = new URL(url, 'https://x').searchParams.get('head');
    reply = state.pulls
      .filter(({ head }) => `cook:${head}` === branch)
      .map(view)
      .reverse();
  }
}
writeFileSync(file, JSON.stringify(state));
if (reply) console.log(JSON.stringify(reply));
