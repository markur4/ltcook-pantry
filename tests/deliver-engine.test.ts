import { afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cleanKitchens, kitchen } from './kitchen.js';
import { createDeliverEngine } from '../src/deliver/engine.js';
import { createTurns } from '../src/git/turns.js';
import { createRun, excerpt, locate, type Run, type RunResult } from '../src/place/run.js';
import { createDeliverTools, type DeliverResult } from '../src/deliver/seam.js';

afterEach(cleanKitchens);

// == Commit

test('commits only the named paths, including deleted and oddly named files', async () => {
  const { deliver, git, write, repo } = kitchen();
  write('src/a b.ts', '1');
  write('src/*.ts', '2');
  write('notes.md', 'private');
  rmSync(path.join(repo, 'menu.md'));
  const result = await deliver('commit', {
    paths: ['./src/', 'menu.md'],
    message: 'feat: 🍲 stew\n\n#### IMPLEMENTATION\nkeeps headings',
  });
  expect(result).toMatchObject({
    status: 'success',
    data: { commit: git('rev-parse', 'HEAD'), signed: false },
  });
  expect(git('log', '-1', '--format=%B')).toBe(
    'feat: 🍲 stew\n\n#### IMPLEMENTATION\nkeeps headings',
  );
  expect(git('status', '--porcelain')).toBe('?? notes.md');
});

test('does not treat a named path as a pattern', async () => {
  const { deliver, git, write } = kitchen();
  write('*.txt', 'literal');
  write('other.txt', 'other');
  expect(await deliver('commit', { paths: ['*.txt'], message: 'x' })).toMatchObject({
    status: 'success',
  });
  expect(git('status', '--porcelain')).toBe('?? other.txt');
});

test('refuses to commit when something else is staged or a path leaves the checkout', async () => {
  const { deliver, git, write, mutations } = kitchen();
  write('mine.md', '1');
  write('theirs.md', '2');
  git('add', 'theirs.md');
  expect(await deliver('commit', { paths: ['mine.md'], message: 'x' })).toMatchObject({
    status: 'blocked',
    code: 'OTHER_CHANGES_STAGED',
    message: expect.stringMatching(/theirs\.md.*`paths`.*git restore --staged/),
  });
  for (const bad of ['../menu', '/etc/passwd', '/'])
    expect(await deliver('commit', { paths: [bad], message: 'x' })).toMatchObject({
      code: 'INVALID_PATH',
    });
  for (const all of ['.', './'])
    expect(await deliver('commit', { paths: [all], message: 'x' })).toMatchObject({
      code: 'INVALID_PATH',
      message: expect.stringContaining('would take every change'),
    });
  expect(mutations).toEqual([]);
});

test('shows why a hook rejected the commit and does not bypass it', async () => {
  const { deliver, git, write, script } = kitchen();
  git('config', 'commit.gpgsign', 'true');
  script('menu/.git/hooks/pre-commit', 'echo "too salty https://me:hunter2@host" >&2; exit 1');
  write('a.md', '1');
  const before = git('rev-parse', 'HEAD');
  const result = await deliver('commit', { paths: ['a.md'], message: 'x' });
  expect(result).toMatchObject({ status: 'partial', code: 'COMMIT_REJECTED' });
  expect(result.message).toContain('too salty');
  expect(result.message).not.toContain('hunter2');
  expect(git('rev-parse', 'HEAD')).toBe(before);
});

test('signs, and commits unsigned only for a signer known to be broken', async () => {
  const { deliver, git, write, script, at, mutations } = kitchen();
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', at('key')]);
  git('config', 'commit.gpgsign', 'true');
  git('config', 'gpg.format', 'ssh');
  git('config', 'user.signingkey', at('key.pub'));
  write('a.md', '1');
  expect(await deliver('commit', { paths: ['a.md'], message: 'a' })).toMatchObject({
    data: { signed: true },
  });

  git('config', 'gpg.ssh.program', script('broken', 'echo "connection refused" >&2; exit 1'));
  write('b.md', '1');
  expect(await deliver('commit', { paths: ['b.md'], message: 'b' })).toMatchObject({
    status: 'success',
    data: { signed: false, signingFailure: expect.stringContaining('connection refused') },
  });
  expect(mutations.at(-1)).toBe('commit without a signature');

  const before = git('rev-parse', 'HEAD');
  for (const reason of ['user canceled', 'agent refused operation', 'something new']) {
    git('config', 'gpg.ssh.program', script('failing', `echo "${reason}" >&2; exit 1`));
    write('c.md', '1');
    expect(await deliver('commit', { paths: ['c.md'], message: 'c' })).toMatchObject({
      status: 'partial',
      code: 'SIGNING_FAILED',
      message: expect.stringContaining(reason),
    });
  }
  expect(git('rev-parse', 'HEAD')).toBe(before);
});

test('names a signer that does not answer, and commits unsigned only on request', async () => {
  const { deliver, git, write, script, at, mutations } = kitchen({ seconds: 2 });
  git('config', 'commit.gpgsign', 'true');
  git('config', 'user.signingkey', 'cook');
  git('config', 'gpg.ssh.program', script('waiting', 'sleep 20'));
  git('config', 'gpg.program', at('waiting'));
  write('a.md', '1');
  const before = git('rev-parse', 'HEAD');
  for (const format of ['ssh', 'openpgp']) {
    git('config', 'gpg.format', format);
    const waited = await deliver('commit', { paths: ['a.md'], message: 'a' });
    expect(waited).toMatchObject({ status: 'partial', code: 'SIGNER_NO_ANSWER' });
    expect(waited.message).toContain('unsigned: true');
  }
  expect(git('rev-parse', 'HEAD')).toBe(before);
  expect(mutations).not.toContain('commit without a signature');

  // > The repeated call also shows that the stopped ones left no lock file behind.
  expect(await deliver('commit', { paths: ['a.md'], message: 'a', unsigned: true })).toMatchObject({
    status: 'success',
    data: { signed: false },
  });
  expect(mutations.at(-1)).toBe('commit without a signature');
}, 15_000);

/** A commit whose Git is ended while it waits for the signer, as Windows does it: without a chance to clean up. */
function endedCommit(
  before: (lock: string) => string,
  ending: (result: RunResult, call: AbortController) => RunResult,
) {
  const place = kitchen();
  const { git, write, script, at, repo } = place;
  git('config', 'commit.gpgsign', 'true');
  git('config', 'gpg.format', 'ssh');
  git('config', 'user.signingkey', 'cook');
  const lock = at('menu/.git/index.lock');
  git('config', 'gpg.ssh.program', script('waiting', `${before(lock)}\nkill -9 $PPID`));
  write('a.md', '1');
  const controller = new AbortController();
  const run: Run = Object.assign(
    async (...call: Parameters<Run>) => {
      const result = await place.run(...call);
      return call[2][0] === 'commit' ? ending(result, controller) : result;
    },
    { commandLine: place.run.commandLine },
  );
  const [commit] = createDeliverTools({
    engine: createDeliverEngine({ run, inTurn: createTurns() }),
    host: { authorize: async () => ({ allowed: true, scopeId: 'test', scope: undefined }) },
    onUnexpectedError: () => {},
  }).filter(({ name }) => name === 'git_deliver_commit');
  const locks = () => readdirSync(at('menu/.git')).filter((name) => name.endsWith('.lock'));
  const input = { paths: ['a.md'], message: 'a' };
  const context = { workspace: repo, signal: controller.signal };
  const ended = commit!.invoke(input, context) as Promise<DeliverResult>;
  return { ...place, lock, locks, ended };
}

const outOfTime = (result: RunResult) => ({ ...result, timedOut: true, seconds: 60 });

test('removes the locks of a commit that could not do so itself, also after a cancelled call', async () => {
  const cancelled = (_: RunResult, call: AbortController) => {
    call.abort();
    throw call.signal.reason;
  };
  for (const [ending, code] of [
    [outOfTime, 'SIGNER_NO_ANSWER'],
    [cancelled, 'CANCELLED'],
  ] as const) {
    const seen = (lock: string) => `ls '${path.dirname(lock)}' > '${lock}s-seen'`;
    const { ended, locks, lock, git, deliver } = endedCommit(seen, ending);
    expect(await ended).toMatchObject({ code });
    // > Without both locks at that time, the rest would prove nothing.
    expect(readFileSync(`${lock}s-seen`, 'utf8')).toMatch(
      /^index\.lock\n[^]*^next-index-\d+\.lock$/m,
    );
    expect(locks()).toEqual([]);
    expect(git('status', '--porcelain')).toBe('A  a.md');
    const again = { paths: ['a.md'], message: 'a', unsigned: true };
    expect(await deliver('commit', again)).toMatchObject({ status: 'success' });
  }
});

test('leaves a lock that another Git took after the ended commit', async () => {
  const taken = (lock: string) => `rm '${lock}'; sleep 0.1; echo theirs > '${lock}'`;
  const { ended, locks, lock } = endedCommit(taken, outOfTime);
  expect(await ended).toMatchObject({ code: 'SIGNER_NO_ANSWER' });
  expect(locks()).toEqual(['index.lock']);
  expect(readFileSync(lock, 'utf8')).toBe('theirs\n');
});

test('names the hook that a commit waited for, also without a signature', async () => {
  const { deliver, git, write, script } = kitchen({ seconds: 2 });
  script('menu/.git/hooks/pre-commit', 'git status > /dev/null; sleep 20');
  write('a.md', '1');
  const before = git('rev-parse', 'HEAD');
  for (const unsigned of [false, true]) {
    const waited = await deliver('commit', { paths: ['a.md'], message: 'a', unsigned });
    expect(waited).toMatchObject({ status: 'partial', code: 'COMMIT_TIMED_OUT' });
    expect(waited.message).toContain('The pre-commit hook');
    expect(waited.message).not.toContain('unsigned: true');
  }
  expect(git('rev-parse', 'HEAD')).toBe(before);
}, 15_000);

test('keeps out a file that another process stages during the commit', async () => {
  const { deliver, git, write, host } = kitchen();
  write('mine.md', '1');
  write('theirs.md', '2');
  host.onMutation = (mutation) => mutation === 'commit' && git('add', 'theirs.md');
  expect(await deliver('commit', { paths: ['mine.md'], message: 'x' })).toMatchObject({
    status: 'success',
  });
  expect(git('show', '--format=', '--name-only')).toBe('mine.md');
  expect(git('status', '--porcelain')).toBe('A  theirs.md');
});

test('changes nothing for a path that does not exist', async () => {
  const { deliver, git, write } = kitchen();
  write('real.md', '1');
  const result = await deliver('commit', { paths: ['real.md', 'typo.md'], message: 'x' });
  expect(result).toMatchObject({ status: 'failure', code: 'NOT_STAGED' });
  expect(git('status', '--porcelain')).toBe('?? real.md');
});

test('names files that a hook added to a commit or a merge', async () => {
  const { deliver, cook, git, write, script } = kitchen();
  cook('pie');
  script('menu/.git/hooks/pre-commit', 'date +%N > index.md; git add index.md');
  write('mine.md', '1');
  expect(await deliver('commit', { paths: ['mine.md'], message: 'x' })).toMatchObject({
    status: 'success',
    data: { addedByHooks: ['index.md'] },
  });
  expect(git('show', '--format=', '--name-only')).toBe('index.md\nmine.md');
  git('reset', '--quiet', '--hard');
  expect(await deliver('merge', { head: git('rev-parse', 'HEAD') })).toMatchObject({
    status: 'success',
    data: { addedByHooks: ['index.md'] },
  });
});

test('makes the first commit of a repository', async () => {
  const { deliver, git, write } = kitchen();
  git('switch', '--quiet', '--orphan', 'fresh');
  write('a.md', '1');
  const result = await deliver('commit', { paths: ['a.md'], message: 'first' });
  expect(result).toMatchObject({ status: 'success' });
  expect(result.data).not.toHaveProperty('addedByHooks');
});

// == Push

test('pushes a branch once and refuses the target branch', async () => {
  const { deliver, git, cook, mutations } = kitchen({ remote: true });
  expect(await deliver('push')).toMatchObject({ status: 'blocked', code: 'TARGET_BRANCH' });
  const head = cook('feat/pie', 'pie');
  expect(await deliver('push')).toMatchObject({ status: 'success', data: { head } });
  expect(git('rev-parse', '@{upstream}')).toBe(head);
  expect(await deliver('push')).toMatchObject({ data: { alreadyPushed: true } });
  expect(mutations).toEqual(['push']);
});

test('never overwrites commits that are only on the remote', async () => {
  const { deliver, git, cook, mutations } = kitchen({ remote: true });
  cook('pie');
  git('push', '--quiet', 'origin', 'pie');
  git('commit', '--quiet', '--amend', '-m', 'rewritten');
  expect(await deliver('push')).toMatchObject({
    status: 'blocked',
    code: 'REMOTE_HAS_OTHER_COMMITS',
  });
  expect(mutations).toEqual([]);
});

test('reports a push the remote rejected', async () => {
  const { deliver, cook, script } = kitchen({ remote: true });
  cook('pie');
  script('remote.git/hooks/pre-receive', 'echo "kitchen closed"; exit 1');
  const result = await deliver('push');
  expect(result).toMatchObject({ status: 'failure', code: 'PUSH_REJECTED' });
  expect(result.message).toContain('kitchen closed');
});

test('says when the SSH key does not answer, and pushes with the GitHub login on request', async () => {
  const kitchenware = { remote: true, ssh: 'sleep 20', seconds: 2 };
  const { deliver, git, cook, at, mutations } = kitchen(kitchenware);
  const logins = () => readFileSync(at('logins'), 'utf8');
  const head = cook('pie');
  const settings = git('config', '--list', '--local');
  const waited = await deliver('push');
  expect(waited).toMatchObject({ status: 'failure', code: 'REMOTE_NO_ANSWER' });
  expect(waited.message).toContain('via: "gh"');
  expect(mutations).toEqual([]);
  expect(logins()).not.toContain('login-of-gh');

  expect(await deliver('push', { via: 'gh' })).toMatchObject({ status: 'success', data: { head } });
  expect(git('rev-parse', '@{upstream}')).toBe(head);
  expect(logins()).toContain('login-of-gh');
  const upstream = ['branch.pie.remote=origin', 'branch.pie.merge=refs/heads/pie'];
  expect(git('config', '--list', '--local').split('\n')).toEqual([
    ...settings.split('\n'),
    ...upstream,
  ]);

  // > The pull request needs the GitHub login anyway, so nothing here waits for the key.
  expect(await deliver('pr', { title: 'Pie' })).toMatchObject({ status: 'success' });
  expect(await deliver('merge', { head })).toMatchObject({ status: 'success' });
  expect(git('branch', '--format=%(refname:short)')).toBe('main');
  expect(git('--git-dir', at('remote.git'), 'branch', '--format=%(refname:short)')).toBe('main');
}, 15_000);

test('names the key when a push runs out of time and cannot be confirmed', async () => {
  // > The first look at the remote succeeds. Everything after it waits.
  const { deliver, cook, at, script } = kitchen({ remote: true, ssh: 'exit 1', seconds: 2 });
  const serve = `for last; do :; done; last="\${last%% *}"; exec git "\${last#git-}" '${at('remote.git')}'`;
  script('ssh', `[ -e '${at('seen')}' ] && sleep 20; touch '${at('seen')}'; ${serve}`);
  cook('pie');
  const waited = await deliver('push');
  expect(waited).toMatchObject({ status: 'unknown', code: 'PUSH_UNCONFIRMED' });
  expect(waited.message).toContain('The SSH key may be locked');
}, 15_000);

test('explains a refused key, and the GitHub login cannot overwrite or leave GitHub', async () => {
  const { deliver, git, cook, mutations } = kitchen({
    remote: true,
    ssh: 'echo "sign_and_send_pubkey: signing failed: agent refused operation" >&2; exit 255',
  });
  cook('pie');
  const refused = await deliver('push');
  expect(refused).toMatchObject({ status: 'failure', code: 'REMOTE_UNAVAILABLE' });
  expect(refused.message).toContain('agent refused operation');
  expect(refused.message).toContain('via: "gh"');

  await deliver('push', { via: 'gh' });
  git('commit', '--quiet', '--amend', '-m', 'rewritten');
  expect(await deliver('push', { via: 'gh' })).toMatchObject({ code: 'REMOTE_HAS_OTHER_COMMITS' });
  git('remote', 'set-url', 'origin', 'git@example.com:cook/menu.git');
  expect(await deliver('push', { via: 'gh' })).toMatchObject({ code: 'NOT_ON_GITHUB' });
  expect((await deliver('push')).message).not.toContain('via: "gh"');
  expect(mutations).toEqual(['push']);
});

// == Pull request

test('opens a pull request for the pushed commit, then updates only what is given', async () => {
  const { deliver, cook, github } = kitchen({ remote: true });
  const head = cook('pie');
  const request = { title: 'Add "pie" & $cream', body: 'Line one\nLine two' };
  expect(await deliver('pr', request)).toMatchObject({ status: 'blocked', code: 'PUSH_FIRST' });
  await deliver('push');
  expect(await deliver('pr')).toMatchObject({ code: 'TITLE_REQUIRED' });
  expect(await deliver('pr', request)).toMatchObject({
    status: 'success',
    data: { number: 1, state: 'open', head, target: 'main', draft: false },
  });
  expect(await deliver('pr', { body: 'Better' })).toMatchObject({ data: { number: 1 } });
  expect(github().pulls).toHaveLength(1);
  expect(github().pulls[0]).toMatchObject({ title: request.title, body: 'Better' });
});

test('says that the pull request is merged, and opens a new one only for a newer commit', async () => {
  const { deliver, git, at, github } = kitchen({ remote: true });
  // > A linked worktree keeps its branch after the merge, while the remote branch is gone.
  const checkout = at('pie');
  git('worktree', 'add', '--quiet', '-b', 'pie', checkout);
  writeFileSync(at('pie', 'pie.md'), 'pie');
  await deliver('commit', { checkout, paths: ['pie.md'], message: 'pie' });
  await deliver('push', { checkout });
  await deliver('pr', { checkout, title: 'Pie', body: 'Baking' });
  const merged = await deliver('merge', { checkout, head: git('rev-parse', 'pie') });
  expect(merged).toMatchObject({ status: 'success', data: { branchKeptAt: checkout } });
  expect(git('ls-remote', '--heads', 'origin')).not.toContain('pie');

  const refused = await deliver('pr', { checkout, body: 'Done' });
  expect(refused).toMatchObject({ status: 'blocked', code: 'PR_MERGED' });
  expect(refused.message).toContain('gh pr edit 1');
  // > A pull request into another branch is new work, so it takes the normal route.
  expect(await deliver('pr', { checkout, target: 'dessert', title: 'Pie' })).toMatchObject({
    code: 'PUSH_FIRST',
  });
  // > The answer is the same when the remote branch outlived the merge.
  git('push', '--quiet', 'origin', 'pie');
  expect(await deliver('pr', { checkout, title: 'Again' })).toMatchObject({ code: 'PR_MERGED' });
  expect(github().pulls).toHaveLength(1);
  expect(github().pulls[0]).toMatchObject({ body: 'Baking' });

  writeFileSync(at('pie', 'cream.md'), 'cream');
  await deliver('commit', { checkout, paths: ['cream.md'], message: 'cream' });
  expect(await deliver('pr', { checkout, title: 'Cream' })).toMatchObject({ code: 'PUSH_FIRST' });
  await deliver('push', { checkout });
  expect(await deliver('pr', { checkout, title: 'Cream' })).toMatchObject({
    status: 'success',
    data: { number: 2, state: 'open' },
  });
});

test('says when the GitHub CLI is missing, and status still shows local facts', async () => {
  const { deliver, cook } = kitchen({ remote: true, gh: false });
  cook('pie');
  await deliver('push');
  const refused = await deliver('pr', { title: 'x' });
  expect(refused).toMatchObject({ status: 'blocked', code: 'GH_UNAVAILABLE' });
  expect(refused.message).toContain('not found on the PATH the pantry uses');
  expect(await deliver('push', { via: 'gh' })).toMatchObject({ code: 'GH_UNAVAILABLE' });
  expect(await deliver('status')).toMatchObject({
    data: {
      ...{ branch: 'pie', pullRequest: null },
      pullRequestProblem: {
        code: 'GH_UNAVAILABLE',
        message: expect.stringContaining('not found on the PATH the pantry uses'),
      },
    },
  });
});

test('says when Git is missing, with the PATH that was searched', async () => {
  const { repo, at } = kitchen();
  const [status] = createDeliverTools({
    // > This folder holds the stand-in `gh` and no `git`.
    engine: createDeliverEngine({
      run: createRun({ ...process.env, PATH: at('bin') }, false),
    }),
    host: { authorize: async () => ({ allowed: true, scopeId: 'test', scope: undefined }) },
    onUnexpectedError: () => {},
  });
  const refused = (await status!.invoke(
    {},
    { workspace: repo, signal: new AbortController().signal },
  )) as DeliverResult;
  expect(refused).toMatchObject({ status: 'blocked', code: 'GIT_UNAVAILABLE' });
  expect(refused.message).toContain('The pantry searched the PATH it was started with.');
});

// == Merge

test('merges a draft pull request and cleans up everywhere', async () => {
  const { deliver, cook, git } = kitchen({ remote: true });
  const head = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie', draft: true });
  expect(await deliver('status')).toMatchObject({
    data: { pullRequest: { draft: true }, checks: { total: 2, pending: 0, failed: ['test'] } },
  });
  const result = await deliver('merge', { head, message: 'merge: 🥧 pie\n\nDetails' });
  expect(result).toMatchObject({
    status: 'success',
    data: { target: 'main', pullRequest: { state: 'merged' } },
  });
  expect(git('branch', '--show-current')).toBe('main');
  expect(git('rev-parse', 'HEAD')).toBe(result.data!.commit as string);
  expect(git('rev-parse', 'HEAD^2')).toBe(head);
  expect(git('branch', '--format=%(refname:short)')).toBe('main');
  expect(git('ls-remote', '--heads', 'origin')).not.toContain('pie');
});

test('merges nothing but the verified commit', async () => {
  const { deliver, cook, git, write, mutations } = kitchen({ remote: true });
  const verified = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  write('late.md', 'late');
  await deliver('commit', { paths: ['late.md'], message: 'late' });
  const late = git('rev-parse', 'HEAD');
  mutations.length = 0;
  expect(await deliver('merge', { head: verified })).toMatchObject({ code: 'HEAD_CHANGED' });
  expect(await deliver('merge', { head: late })).toMatchObject({ code: 'PR_HEAD_CHANGED' });
  expect(mutations).toEqual([]);
});

test('reports a merge GitHub refused and leaves the branch alone', async () => {
  const { deliver, cook, git, at, github } = kitchen({ remote: true });
  const head = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  writeFileSync(at('gh.json'), JSON.stringify({ ...github(), refuseMerge: true }));
  const result = await deliver('merge', { head });
  expect(result).toMatchObject({ status: 'failure', code: 'PR_NOT_MERGED' });
  expect(result.message).toContain('Required review is missing');
  expect(git('branch', '--show-current')).toBe('pie');
});

test('keeps a merge on record when cleanup is blocked, and finishes it when repeated', async () => {
  const { deliver, cook, write, git, repo } = kitchen({ remote: true });
  const head = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  write('menu.md', 'unsaved work');
  expect(await deliver('merge', { head })).toMatchObject({
    status: 'partial',
    code: 'MERGED_CLEANUP_LEFT',
    data: {
      pullRequest: { state: 'merged' },
      left: [
        expect.stringContaining('uncommitted files: menu.md'),
        'delete the local branch: The main checkout is still on it.',
      ],
    },
  });
  expect(readFileSync(path.join(repo, 'menu.md'), 'utf8')).toBe('unsaved work');
  git('checkout', '--', 'menu.md');
  expect(await deliver('merge', { head })).toMatchObject({ status: 'success' });
  expect(git('branch', '--format=%(refname:short)')).toBe('main');
});

test('updates the target in a checkout with other changes, and overwrites none of them', async () => {
  const { deliver, git, at, write, repo } = kitchen({ remote: true });
  git('config', 'merge.autostash', 'true'); // < Would mix the changes into the update.
  write('salt.md', 'a pinch\n');
  write('.git/info/exclude', 'secret.md\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'salt');
  git('push', '--quiet', 'origin', 'main');
  const checkout = at('pie');
  git('worktree', 'add', '--quiet', '-b', 'pie', checkout);
  const serve = async (file: string) => {
    writeFileSync(path.join(checkout, file), 'from the branch\n');
    git('-C', checkout, 'add', '--force', file);
    git('-C', checkout, 'commit', '--quiet', '-m', file);
    await deliver('push', { checkout });
    await deliver('pr', { checkout, title: file });
    return deliver('merge', { checkout, head: git('rev-parse', 'pie') });
  };
  const read = (file: string) => readFileSync(path.join(repo, file), 'utf8');

  write('menu.md', 'unsaved soup\n');
  write('new.md', 'staged\n');
  git('add', 'new.md');
  write('scratch.md', 'untracked\n'); // < Not added by the branch, so the update keeps it.
  expect(await serve('pie.md')).toMatchObject({
    status: 'success',
    data: { branchKeptAt: checkout },
  });
  expect(git('rev-parse', 'main')).toBe(git('rev-parse', 'origin/main'));
  expect([read('pie.md'), read('menu.md'), read('scratch.md')]).toEqual([
    'from the branch\n',
    'unsaved soup\n',
    'untracked\n',
  ]);
  expect(git('status', '--porcelain')).toBe('M menu.md\nA  new.md\n?? scratch.md');

  // > The same file, then an ignored one that the branch adds.
  for (const file of ['menu.md', 'secret.md']) {
    write(file, 'mine\n');
    expect(await serve(file)).toMatchObject({
      status: 'partial',
      code: 'MERGED_CLEANUP_LEFT',
      data: { branchKeptAt: checkout, left: [expect.stringContaining(file)] },
    });
    expect(read(file)).toBe('mine\n');
    git('checkout', '--', 'menu.md');
    if (file === 'menu.md') git('merge', '--quiet', '--ff-only', 'origin/main');
  }
});

test('merges locally when there is no remote', async () => {
  const { deliver, cook, git } = kitchen();
  const head = cook('pie');
  const before = git('rev-parse', 'main');
  const result = await deliver('merge', { head, message: 'merge: 🥧 pie' });
  expect(result).toMatchObject({ status: 'success', data: { target: 'main' } });
  expect(git('log', '-1', '--format=%P %s')).toBe(`${before} ${head} merge: 🥧 pie`);
  expect(git('branch', '--format=%(refname:short)')).toBe('main');
});

test('merges from a linked worktree into the checkout that has the target', async () => {
  const { deliver, git, at, repo } = kitchen();
  git('worktree', 'add', '--quiet', '-b', 'pie', at('pie'));
  writeFileSync(at('pie', 'pie.md'), 'pie');
  const checkout = at('pie');
  await deliver('commit', { checkout, paths: ['pie.md'], message: 'pie' });
  const head = git('rev-parse', 'pie');
  expect(await deliver('merge', { checkout, head })).toMatchObject({
    status: 'success',
    data: { branchKeptAt: checkout },
  });
  expect(git('rev-parse', 'main^2')).toBe(head);
  expect(existsSync(path.join(repo, 'pie.md'))).toBe(true);
});

test('leaves both branches unchanged when a local merge conflicts or a hook rejects it', async () => {
  const { deliver, git, write, cook, script } = kitchen();
  const pie = cook('pie');
  const main = git('rev-parse', 'main');
  script('menu/.git/hooks/pre-commit', 'echo "no merging today" >&2; exit 1');
  const rejected = await deliver('merge', { head: pie });
  expect(rejected).toMatchObject({ status: 'failure', code: 'COMMIT_REJECTED' });
  expect(git('branch', '--show-current')).toBe('pie');
  rmSync(path.join(git('rev-parse', '--absolute-git-dir'), 'hooks/pre-commit'));

  git('switch', '--quiet', '-c', 'spicy', 'main');
  write('menu.md', 'chili\n');
  git('commit', '--quiet', '-am', 'chili');
  const spicy = git('rev-parse', 'HEAD');
  git('switch', '--quiet', 'pie');
  write('menu.md', 'curry\n');
  git('commit', '--quiet', '-am', 'curry');
  expect(await deliver('merge', { head: git('rev-parse', 'HEAD'), target: 'spicy' })).toMatchObject(
    { status: 'blocked', code: 'MERGE_CONFLICT' },
  );
  expect(git('rev-parse', 'main', 'spicy').split('\n')).toEqual([main, spicy]);
  expect(git('status', '--porcelain')).toBe('');
});

test('notices a merge that succeeded although its answer was lost', async () => {
  const { deliver, cook, git, at, github } = kitchen({ remote: true });
  const head = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  writeFileSync(at('gh.json'), JSON.stringify({ ...github(), loseReply: true }));
  expect(await deliver('merge', { head })).toMatchObject({ status: 'success' });
  expect(git('rev-parse', 'HEAD^2')).toBe(head);
});

test('reports a pull request GitHub refused to open', async () => {
  const { deliver, cook, at, github } = kitchen({ remote: true });
  cook('pie');
  await deliver('push');
  writeFileSync(at('gh.json'), JSON.stringify({ ...github(), refusePull: true }));
  expect(await deliver('pr', { title: 'Pie' })).toMatchObject({
    status: 'failure',
    code: 'PR_NOT_OPENED',
    message: expect.stringContaining('No commits between'),
  });
});

test('keeps a remote branch that received newer commits', async () => {
  const { deliver, cook, git, host } = kitchen({ remote: true });
  const head = cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  host.onMutation = (mutation) => {
    if (mutation !== 'delete the remote branch') return;
    const newer = git('commit-tree', `${head}^{tree}`, '-p', head, '-m', 'newer');
    git('push', '--quiet', 'origin', `${newer}:refs/heads/pie`);
  };
  expect(await deliver('merge', { head })).toMatchObject({
    status: 'partial',
    code: 'MERGED_CLEANUP_LEFT',
  });
  expect(git('ls-remote', '--heads', 'origin')).toContain('refs/heads/pie');
});

test('undoes a local merge that was stopped halfway', async () => {
  const { deliver, cook, git, host } = kitchen();
  const head = cook('pie');
  const before = git('for-each-ref');
  for (const step of ['merge into main', 'commit']) {
    host.onMutation = (mutation) => {
      if (mutation === step) throw new Error('stopped');
    };
    expect(await deliver('merge', { head })).toMatchObject({ code: 'UNEXPECTED_ERROR' });
    expect(git('branch', '--show-current')).toBe('pie');
    expect(git('for-each-ref')).toBe(before);
    expect(git('status', '--porcelain')).toBe('');
  }
  host.onMutation = undefined;
  expect(await deliver('merge', { head })).toMatchObject({ status: 'success' });
});

test('undoes a local merge when the call is cancelled while a hook runs', async () => {
  const { deliver, cook, git, script, at } = kitchen();
  const head = cook('pie');
  script('menu/.git/hooks/pre-commit', `touch '${at('waiting')}'; sleep 20`);
  const controller = new AbortController();
  const merging = deliver('merge', { head }, controller.signal);
  while (!existsSync(at('waiting'))) await Bun.sleep(20);
  controller.abort();
  expect(await merging).toMatchObject({ status: 'unknown', code: 'CANCELLED' });
  expect(git('branch', '--show-current')).toBe('pie');
  expect(git('status', '--porcelain')).toBe('');
});

test('does not discard what a failing hook staged during a merge', async () => {
  const { deliver, cook, script, repo } = kitchen();
  const head = cook('pie');
  script('menu/.git/hooks/pre-commit', 'echo precious > theirs.md; git add theirs.md; exit 1');
  expect(await deliver('merge', { head })).toMatchObject({
    status: 'partial',
    code: 'MERGE_LEFT_OPEN',
  });
  expect(readFileSync(path.join(repo, 'theirs.md'), 'utf8')).toBe('precious\n');
});

// == Permission

test('changes nothing anywhere when the host refuses', async () => {
  const { deliver, cook, git, write, host, at, github } = kitchen({ remote: true });
  const local = kitchen();
  const pie = local.cook('pie');
  const snapshot = () => [
    git('for-each-ref'),
    git('status', '--porcelain'),
    git('--git-dir', at('remote.git'), 'for-each-ref'),
    github().pulls,
    local.git('for-each-ref'),
    local.git('symbolic-ref', 'HEAD'),
  ];
  const refused = async (call: () => Promise<DeliverResult>) => {
    const before = snapshot();
    host.refuses = local.host.refuses = true;
    expect(await call()).toMatchObject({ status: 'blocked', code: 'AUTHORIZATION_WITHDRAWN' });
    host.refuses = local.host.refuses = false;
    expect(snapshot()).toEqual(before);
  };
  const head = cook('pie');
  await refused(() => deliver('push'));
  await deliver('push');
  await refused(() => deliver('pr', { title: 'Pie' }));
  await deliver('pr', { title: 'Pie', draft: true });
  await refused(() => deliver('pr', { title: 'Other' }));
  await refused(() => deliver('merge', { head }));
  await refused(() => local.deliver('merge', { head: pie }));
  write('a.md', '1');
  await refused(() => deliver('commit', { paths: ['a.md'], message: 'a' }));
});

// == Running commands

test('runs overlapping calls one after another', async () => {
  const { deliver, git, write } = kitchen();
  const names = ['a', 'b', 'c', 'd'];
  for (const name of names) write(`${name}.md`, name);
  const results = await Promise.all(
    names.map((name) => deliver('commit', { paths: [`${name}.md`], message: name })),
  );
  expect(results.map(({ status }) => status)).toEqual(names.map(() => 'success'));
  expect(git('log', '--format=%s', '-4').split('\n').sort()).toEqual(names);
});

test('stops a command that takes too long, with everything it started', async () => {
  const { repo, at } = kitchen();
  const late = at('late');
  const result = await createRun(process.env, false)(
    { directory: repo },
    'git',
    ['-c', `alias.wait=!sleep 2; touch '${late}'`, 'wait'],
    { signal: new AbortController().signal, timeoutSeconds: 0.3 },
  );
  expect(result.timedOut).toBe(true);
  await Bun.sleep(2200);
  expect(existsSync(late)).toBe(false);
});

test('ends a command that ignores the request to stop', async () => {
  const { repo, at } = kitchen();
  const { timedOut } = await createRun(process.env, false)(
    { directory: repo },
    'sh',
    ['-c', `trap '' TERM; sleep 8; touch '${at('late')}'`],
    { signal: new AbortController().signal, timeoutSeconds: 0.3 },
  );
  expect(timedOut).toBe(true);
  expect(existsSync(at('late'))).toBe(false);
}, 10_000);

test('finds repositories inside WSL from Windows', () => {
  const home = locate('\\\\wsl.localhost\\Fedora\\home\\cook\\menu', undefined, 'win32');
  expect(home).toEqual({ distro: 'Fedora', directory: '/home/cook/menu' });
  expect(locate('//wsl$/Fedora/srv', undefined, 'win32')).toEqual({
    distro: 'Fedora',
    directory: '/srv',
  });
  expect(locate('/home/cook/pie', home, 'win32')).toEqual({
    distro: 'Fedora',
    directory: '/home/cook/pie',
  });
  expect(locate('C:\\menu', home, 'win32')).toEqual({ directory: 'C:\\menu' });
  expect(locate('/home/cook/menu', undefined, 'linux')).toEqual({ directory: '/home/cook/menu' });
});

test('removes credentials from output shown to an agent', () => {
  const stderr =
    'https://me:hunter2@host ghp_abc123 Authorization: Bearer xyz API_KEY=s3cret password: pw fine';
  const shown = excerpt({ stdout: '', stderr });
  for (const secret of ['hunter2', 'abc123', 'xyz', 's3cret', ' pw'])
    expect(shown).not.toContain(secret);
  expect(shown).toContain('fine');
});
