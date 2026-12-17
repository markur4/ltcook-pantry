/** Tools that only read start no program that the settings of a repository name, and say when Git is late. */
import { afterEach, expect, test } from 'bun:test';
import { existsSync, rmSync } from 'node:fs';
import { createColgrep } from '../src/code-trace/colgrep.js';
import { createCodeTraceTool } from '../src/code-trace/tool.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { createTurns } from '../src/git/turns.js';
import { createOverviewTool } from '../src/overview/tool.js';
import type { Run, RunResult } from '../src/place/run.js';
import type { DeliverResult } from '../src/deliver/seam.js';
import { createWorktreeTools } from '../src/worktree/tools.js';
import { cleanKitchens, kitchen } from './kitchen.js';

afterEach(cleanKitchens);

const { signal } = new AbortController();
const late: RunResult = { code: 1, stdout: '', stderr: '', timedOut: true };

test('a look at a repository starts no program that its settings name', async () => {
  const { run, repo, at, git, write, script, deliver } = kitchen();
  write('oven.ts', 'export const heat = () => 180;\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'oven');
  write('menu.md', 'stew\n');
  git('config', 'core.fsmonitor', script('monitor', `touch '${at('started')}'`));
  git('status');
  expect(existsSync(at('started'))).toBe(true); // < Plain Git starts it.

  const inspect = createFileInspectTool({ run });
  const trace = createCodeTraceTool(run, createColgrep(run, { cache: at('cache') }));
  const overview = createOverviewTool(run);
  const ask = (tool: typeof inspect, input: object) =>
    tool.invoke(input, { workspace: repo, signal });
  const looks: Record<string, () => Promise<unknown>> = {
    'file_inspect changes': () => ask(inspect, { file: 'changes' }),
    'file_inspect on a folder': () => ask(inspect, { file: '.' }),
    code_trace: () => ask(trace, { names: ['heat'] }),
    'code_trace with base': () => ask(trace, { names: ['heat'], base: 'main' }),
    git_deliver_status: () => deliver('status'),
    'repo_env_overview state': () => ask(overview, { parts: ['state'] }),
  };
  for (const [name, look] of Object.entries(looks)) {
    rmSync(at('started'), { force: true });
    const answer = await look();
    expect(JSON.stringify(answer), name).toMatch(/heat|menu|uncommitted/);
    expect(existsSync(at('started')), name).toBe(false);
  }
});

test('settings that add a column or whole paths do not change what is read', async () => {
  const { run, repo, at, git, write } = kitchen();
  write('oven.ts', 'export const heat = () => 180;\n');
  git('config', 'grep.column', 'true');
  git('config', 'grep.fullName', 'true');
  const trace = createCodeTraceTool(run, createColgrep(run, { cache: at('cache') }));
  expect(await trace.invoke({ names: ['heat'] }, { workspace: repo, signal })).toContain(
    '
1 | export const heat = () => 180;',
  );
});

/** Git that is late for what `when` picks. */
const lateFor = (run: Run, when: (args: readonly string[]) => boolean): Run =>
  Object.assign(
    (...[place, program, args, options]: Parameters<Run>) =>
      program === 'git' && when(args) ? Promise.resolve(late) : run(place, program, args, options),
    { commandLine: run.commandLine },
  );

const worktrees =
  (run: Run, workspace: string) =>
  (action: string, input: object): Promise<DeliverResult> =>
    createWorktreeTools({ run, inTurn: createTurns() })
      .find(({ name }) => name === `git_worktree_${action}`)!
      .invoke(input, { workspace, signal }) as Promise<DeliverResult>;

test('a lookup that runs out of time is not taken for "not found"', async () => {
  const { run, repo, worktree, at } = kitchen();
  await worktree('create', { branch: 'feat/pie' });
  const checkout = at('worktrees/menu/feat/pie');
  for (const command of ['symbolic-ref', '--is-ancestor', '--show-prefix']) {
    const call = worktrees(
      lateFor(run, (args) => args.includes(command)),
      repo,
    );
    expect(await call('remove', { checkout }), command).toMatchObject({
      ...{ status: 'failure', code: 'GIT_NO_ANSWER' },
    });
    expect(existsSync(checkout)).toBe(true);
  }
});

test('Git that is late after the change does not make it a plain failure', async () => {
  const { run, repo, worktree, at, git } = kitchen();
  await worktree('create', { branch: 'feat/pie' });
  const checkout = at('worktrees/menu/feat/pie');
  // > As if Git stopped to answer once the worktree was gone.
  const afterwards = lateFor(
    run,
    (args) => args.includes('refs/heads/feat/pie^{commit}') && !existsSync(checkout),
  );
  const removed = await worktrees(afterwards, repo)('remove', { checkout });
  expect(removed).toMatchObject({ status: 'partial', code: 'BRANCH_LEFT' });
  expect(removed.message).toContain('Git did not say in time where it ends.');
  expect(git('branch', '--list', 'feat/pie')).toContain('feat/pie');

  // > The first two looks ask whether the name is free. The creation itself fails.
  let looks = 0;
  const broken = lateFor(
    run,
    (args) =>
      args.includes('add') || (args.includes('refs/heads/feat/tart^{commit}') && ++looks > 2),
  );
  const created = await worktrees(broken, repo)('create', { branch: 'feat/tart' });
  expect(created).toMatchObject({ status: 'partial', code: 'NOT_CREATED' });
  expect(created.message).toContain('perhaps the branch feat/tart');
});
