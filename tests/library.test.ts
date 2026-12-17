/**
 * Uses the pantry as another program does: by the names that `exports` in package.json offers,
 * and with a host of its own. Programs outside this repository depend on those names and their
 * signatures. A change that makes this file fail, here or in the type check, breaks them too.
 */
import { afterEach, expect, test } from 'bun:test';
import { readComments } from 'ltcook-pantry/deliver/comments';
import { createDeliverEngine } from 'ltcook-pantry/deliver/engine';
import {
  createDeliverTools,
  type DeliverHost,
  type DeliverResult,
} from 'ltcook-pantry/deliver/seam';
import { createOverviewTool } from 'ltcook-pantry/overview/tool';
import { createRun, excerpt, type Run } from 'ltcook-pantry/place/run';
import { Refusal } from 'ltcook-pantry/tools/tool';
import { cleanKitchens, kitchen } from './kitchen.js';

afterEach(cleanKitchens);
const { signal } = new AbortController();

/**
 * The host of a program that delivers one branch. It asks Git for the branch with `run`,
 * and it never allows a merge.
 */
function guard(branch: string, run: Run): DeliverHost<undefined> {
  return {
    async authorize({ action, workspace }, signal) {
      if (action === 'merge') return { allowed: false, reason: 'A person merges.' };
      const head = await run({ directory: workspace }, 'git', ['symbolic-ref', '--short', 'HEAD'], {
        signal,
        timeoutSeconds: 30,
      });
      return head.stdout.trim() === branch
        ? { allowed: true, scopeId: branch, scope: undefined }
        : { allowed: false, reason: `Only ${branch} is delivered.` };
    },
  };
}

test('a program delivers one branch through its own host, and merges nothing', async () => {
  const { env, repo, git, write, github } = kitchen({ remote: true });
  const run = createRun(env, false);
  const tools = createDeliverTools({
    engine: createDeliverEngine({ run }),
    host: guard('pie', run),
  });
  const deliver = (action: string, input: object = {}) =>
    tools
      .find(({ name }) => name === `git_deliver_${action}`)!
      .invoke(input, { workspace: repo, signal }) as Promise<DeliverResult>;
  const main = git('rev-parse', 'main');
  const pie = { paths: ['pie.md'], message: 'add pie' };

  write('pie.md', 'apple\n');
  expect(await deliver('commit', pie)).toEqual({
    status: 'blocked',
    code: 'NOT_AUTHORIZED',
    message: 'Only pie is delivered.',
  });

  git('switch', '--quiet', '-c', 'pie');
  expect(await deliver('status')).toMatchObject({ status: 'success', data: { branch: 'pie' } });
  expect(await deliver('commit', pie)).toMatchObject({ status: 'success' });
  expect(await deliver('commit', pie)).toMatchObject({ code: 'NOTHING_TO_COMMIT' });
  expect(await deliver('push', { via: 'gh', target: 'main' })).toMatchObject({ status: 'success' });
  expect(
    await deliver('pr', { title: 'Pie', body: 'Apple.', target: 'main', draft: true }),
  ).toMatchObject({ status: 'success', data: { url: 'https://github.com/cook/menu/pull/1' } });
  expect(await deliver('merge', { head: git('rev-parse', 'HEAD') })).toMatchObject({
    status: 'blocked',
    message: 'A person merges.',
  });

  expect(github().pulls).toMatchObject([{ head: 'pie', state: 'open', draft: true }]);
  expect(git('ls-remote', 'origin', 'main')).toStartWith(main);
});

test('a program reads the comments on a pull request without a checkout', async () => {
  const { env, deliver, cook } = kitchen({ remote: true });
  cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  await deliver('comment', { name: 'report', body: 'Baked' });
  const question = {
    ...{ run: createRun(env, false), place: { directory: '/' }, signal },
    ...{ repository: 'cook/menu', number: 1 },
  };
  expect(await readComments(question)).toMatchObject({
    comments: [
      { kind: 'comment', author: 'cook', sameAccount: true, name: 'report', text: 'Baked' },
    ],
    notRead: 0,
  });
});

test('a program reads the overview as text, and why a command failed', async () => {
  const { env, repo, write } = kitchen();
  const run = createRun(env, false);
  write('package.json', '{ "scripts": { "simmer": "x" } }');
  expect(await createOverviewTool(run).invoke({}, { workspace: repo, signal })).toContain('simmer');

  const gone = createOverviewTool(run).invoke(
    { checkout: `${repo}/gone` },
    { workspace: repo, signal },
  );
  expect(await gone.catch((error: unknown) => error)).toBeInstanceOf(Refusal);

  const failed = await run({ directory: repo }, 'git', ['switch', 'cake'], {
    signal,
    timeoutSeconds: 30,
  });
  expect(failed.code).not.toBe(0);
  expect(excerpt(failed)).toContain('cake');
});
