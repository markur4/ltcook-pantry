/** What an agent reads when Git or GitHub fails: the real reason, the same in every tool. */
import { afterEach, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { createColgrep } from '../src/code-trace/colgrep.js';
import { createCodeTraceTool } from '../src/code-trace/tool.js';
import { createTurns } from '../src/git/turns.js';
import { createDeliverEngine } from '../src/deliver/engine.js';
import { unreachable } from '../src/git/remote.js';
import { createDeliverTools, type DeliverResult } from '../src/deliver/seam.js';
import type { Run, RunResult } from '../src/place/run.js';
import { createWorktreeTools } from '../src/worktree/tools.js';
import { cleanKitchens, kitchen, withGit } from './kitchen.js';

afterEach(cleanKitchens);

const late: RunResult = { code: 1, stdout: '', stderr: '', timedOut: true, seconds: 30 };

/** Deliver and the worktree tools, where `reply` answers for one command. */
function withReply(
  { run, repo }: ReturnType<typeof kitchen>,
  command: string,
  reply: RunResult,
  errors: unknown[] = [],
) {
  const own = withGit(run, command, () => Promise.resolve(reply));
  const inTurn = createTurns();
  const onUnexpectedError = (error: unknown) => errors.push(error);
  const tools = [
    ...createDeliverTools({
      engine: createDeliverEngine({ run: own, inTurn, onUnexpectedError }),
      host: { authorize: async () => ({ allowed: true, scopeId: 'test', scope: undefined }) },
      onUnexpectedError,
    }),
    ...createWorktreeTools({ run: own, inTurn }),
  ];
  return (name: string, input: object = {}) =>
    tools
      .find((tool) => tool.name === `git_${name}`)!
      .invoke(input, {
        workspace: repo,
        signal: new AbortController().signal,
      }) as Promise<DeliverResult>;
}

test('a damaged index is named in every tool, and no other start is advised', async () => {
  const { deliver, worktree, write, at } = kitchen({ remote: true });
  write('pie.md', 'pie');
  writeFileSync(at('menu/.git/index'), 'broken');
  const reason: DeliverResult = {
    status: 'failure',
    code: 'GIT_FAILED',
    message: expect.stringMatching(/index/),
  };
  expect(await deliver('status')).toEqual(reason);
  expect(await deliver('commit', { paths: ['pie.md'], message: 'x' })).toEqual(reason);
  const created = await worktree('create', { branch: 'feat/pie' });
  expect(created).toEqual(reason);
  expect(created.message).not.toContain('without a fetch');
});

test('Git that does not answer in time is named as that', async () => {
  const call = withReply(kitchen(), 'status', late);
  expect(await call('deliver_status')).toEqual({
    ...{ status: 'failure', code: 'GIT_NO_ANSWER' },
    message: 'git status did not finish within 30 seconds.',
  });
  const listing = withReply(kitchen(), 'list', late);
  expect(await listing('worktree_create', { branch: 'feat/pie' })).toMatchObject({
    ...{ status: 'failure', code: 'GIT_NO_ANSWER' },
  });
});

test("another user's folder and a broken setting keep Git's own words", async () => {
  const place = kitchen();
  const refusal = "fatal: detected dubious ownership in repository at '/srv/menu'";
  const call = withReply(place, 'rev-parse', {
    ...late,
    code: 128,
    stderr: refusal,
    timedOut: false,
  });
  expect(await call('deliver_status')).toEqual({
    ...{ status: 'failure', code: 'GIT_FAILED', message: refusal },
  });
  writeFileSync(place.at('menu/.git/config'), '[broken');
  expect(await place.deliver('status')).toMatchObject({
    ...{ code: 'GIT_FAILED', message: expect.stringContaining('bad config') },
  });
});

test('a merge that Git could not check in time is not called a conflict', async () => {
  const place = kitchen();
  const head = place.cook('pie');
  expect(await withReply(place, 'merge-tree', late)('deliver_merge', { head })).toMatchObject({
    ...{ status: 'failure', code: 'GIT_NO_ANSWER' },
  });
});

test('a cleanup step that ran out of time is left and not called done', async () => {
  const place = kitchen({ remote: true });
  const head = place.cook('pie');
  await place.deliver('push');
  await place.deliver('pr', { title: 'Pie' });
  expect(await withReply(place, 'fetch', late)('deliver_merge', { head })).toMatchObject({
    ...{ status: 'partial', code: 'MERGED_CLEANUP_LEFT' },
    data: {
      left: expect.arrayContaining(['update local main: Git did not finish within 30 seconds.']),
    },
  });
});

test('a hook that fails after the switch does not make the merge a plain failure', async () => {
  const place = kitchen();
  const head = place.cook('pie');
  place.script('menu/.git/hooks/post-checkout', 'exit 1');
  const result = await place.deliver('merge', { head });
  expect(result).toMatchObject({ status: 'unknown', code: 'SWITCH_FAILED' });
  expect(result.message).toContain('may be on main now');
});

test('a local file that cannot be opened is no problem of the remote', () => {
  const codeOf = (stderr: string) =>
    unreachable({ remote: 'origin', login: [] }, { ...late, stderr, timedOut: false }).code;
  expect(codeOf("error: cannot open '.git/FETCH_HEAD': Permission denied")).toBe('GIT_FAILED');
  expect(codeOf("fatal: unable to access '.git/config': Permission denied")).toBe('GIT_FAILED');
  for (const words of [
    'git@github.com: Permission denied (publickey).',
    "fatal: unable to access 'https://github.com/cook/menu.git/': Could not connect",
    'remote: Internal Server Error',
  ])
    expect(codeOf(words)).toBe('REMOTE_UNAVAILABLE');
});

test('GitHub that does not answer in time is named as that', async () => {
  const place = kitchen({ remote: true });
  place.cook('pie');
  await place.deliver('push');
  const call = withReply(place, 'gh', late);
  const problem = {
    ...{ code: 'GITHUB_NO_ANSWER', message: 'GitHub did not answer within 60 seconds.' },
  };
  expect(await call('deliver_pr', { title: 'Pie' })).toEqual({ status: 'failure', ...problem });
  expect(await call('deliver_status', { pullRequest: 1 })).toEqual({
    ...{ status: 'failure', ...problem },
  });
  expect(await call('deliver_status')).toMatchObject({
    ...{
      status: 'success',
      data: { branch: 'pie', pullRequest: null, pullRequestProblem: problem },
    },
  });
});

test('a write that GitHub did not confirm in time is unknown and says so', async () => {
  const place = kitchen({ remote: true });
  place.cook('pie');
  await place.deliver('push');
  const call = withReply(place, 'POST', late);
  expect(await call('deliver_pr', { title: 'Pie' })).toEqual({
    ...{ status: 'unknown', code: 'PR_NOT_OPENED' },
    message: 'GitHub did not answer within 60 seconds.',
  });
});

test('an answer of GitHub in another form is named as that', async () => {
  const place = kitchen({ remote: true });
  place.cook('pie');
  for (const stdout of ['[{"number":"one"}]', '<html>']) {
    const call = withReply(place, 'gh', { ...late, code: 0, stdout, timedOut: false });
    expect((await call('deliver_status')).data).toMatchObject({
      ...{ pullRequest: null, pullRequestProblem: { code: 'GITHUB_ANSWER_UNKNOWN' } },
    });
  }
});

test('an unexpected error leaves a gap in the status and reaches the log', async () => {
  const place = kitchen({ remote: true });
  place.cook('pie');
  const errors: unknown[] = [];
  const reply = Promise.reject(new Error('https://me:hunter2@host'));
  reply.catch(() => {});
  const engine = createDeliverEngine({
    run: withGit(place.run, 'gh', () => reply),
    onUnexpectedError: (error) => errors.push(error),
  });
  const result = await engine.status!.prepare({})({
    ...{ scope: undefined, workspace: place.repo, signal: new AbortController().signal },
    beforeMutation: async () => {},
  });
  expect(result).toMatchObject({
    ...{ status: 'success', data: { pullRequestProblem: { code: 'UNEXPECTED_ERROR' } } },
  });
  expect(JSON.stringify(result)).not.toContain('hunter2');
  expect(errors).toHaveLength(1);
});

test('a removal says that a squash may hide behind GitHub that does not answer', async () => {
  const place = kitchen({ remote: true });
  const { data } = await place.worktree('create', { branch: 'feat/pie' });
  const checkout = data!.checkout as string;
  writeFileSync(`${checkout}/pie.md`, 'pie');
  place.git('-C', checkout, 'add', '.');
  place.git('-C', checkout, 'commit', '--quiet', '-m', 'pie');
  const removed = await withReply(place, 'gh', late)('worktree_remove', { checkout });
  expect(removed).toMatchObject({ status: 'blocked', code: 'NOT_MERGED' });
  expect(removed.message).toContain('GitHub did not answer within 60 seconds.');
  expect(removed.message).not.toContain('fetch first');
});

test('a refusal names the next step', async () => {
  const { deliver, cook, write, git } = kitchen({ remote: true });
  const head = cook('pie');
  expect((await deliver('pr', { title: 'Pie' })).message).toContain('git_deliver_push');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  expect((await deliver('pr', { target: 'other' })).message).toContain('gh pr edit 1 --base other');
  const other = git('rev-parse', 'main');
  expect((await deliver('merge', { head: other })).message).toContain('as `head`');
  expect((await deliver('merge', { head, target: 'other' })).message).toContain('--base other');
  expect((await deliver('commit', { paths: ['pie.md'], message: 'x' })).message).toContain(
    'git_deliver_status',
  );
  writeFileSync(`${git('rev-parse', '--absolute-git-dir')}/CHERRY_PICK_HEAD`, `${head}\n`);
  write('soup.md', 'soup');
  expect((await deliver('commit', { paths: ['soup.md'], message: 'x' })).message).toContain(
    'git cherry-pick --abort',
  );
  expect(deliver('merge', { head: head.slice(0, 7) })).rejects.toThrow('Give the full commit ID');
});

test('code_trace says why it does not know what changed', async () => {
  const { run, repo, write } = kitchen();
  write('oven.ts', 'export const heat = 180;\n');
  const broken: RunResult = { code: 128, stdout: '', stderr: 'fatal: cold', timedOut: false };
  for (const [command, reply, reason] of [
    ['merge-base', late, 'Git did not finish within 30 seconds, so no file comes first.'],
    ['diff', late, 'since "HEAD" are not known: Git did not finish within 30 seconds, so no file'],
    ['ls-files', broken, 'since "HEAD" are not known: fatal: cold, so no file comes first.'],
  ] as const) {
    // > The search lists the new files with the same command, and that answer stays.
    const own: Run = Object.assign(
      (...[place, program, args, options]: Parameters<Run>) =>
        args.includes(command) && !args.includes('--')
          ? Promise.resolve(reply)
          : run(place, program, args, options),
      { commandLine: run.commandLine },
    );
    const tool = createCodeTraceTool(own, createColgrep(own));
    const answer = await tool.invoke(
      { names: ['heat'], base: 'HEAD', code: 'none' },
      { workspace: repo, signal: new AbortController().signal },
    );
    expect(answer).toContain(reason);
    expect(answer).toContain('oven.ts:1');
  }
});
