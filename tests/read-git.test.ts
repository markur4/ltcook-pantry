/** Tools that only read start no program that the settings of a repository name, and say when Git is late. */
import { afterEach, expect, test } from 'bun:test';
import { existsSync, rmSync } from 'node:fs';
import { createColgrep } from '../src/code-trace/colgrep.js';
import { createCodeTraceTool } from '../src/code-trace/tool.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { createDeliverEngine } from '../src/deliver/engine.js';
import { createTurns } from '../src/git/turns.js';
import { createOverviewTool } from '../src/overview/tool.js';
import type { Run, RunResult } from '../src/place/run.js';
import { createDeliverTools, type DeliverResult } from '../src/deliver/seam.js';
import { createWorktreeTools } from '../src/worktree/tools.js';
import { cleanKitchens, kitchen } from './kitchen.js';
import { answering } from './answering.js';

afterEach(cleanKitchens);

const { signal } = new AbortController();
const late: RunResult = { code: 1, stdout: '', stderr: '', timedOut: true, seconds: 30 };

test('a look at a repository starts no program that its settings name', async () => {
  const { run, repo, at, git, write, script, deliver } = kitchen();
  write('oven.ts', 'export const heat = () => 180;\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'oven');
  write('menu.md', 'stew\n');
  git('config', 'core.fsmonitor', script('monitor', `touch '${at('started')}'`));
  git('status');
  expect(existsSync(at('started'))).toBe(true); // < Plain Git starts it.

  const inspect = answering(createFileInspectTool({ run }));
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
    expect(JSON.stringify(answer), name).toMatch(/heat|menu\.md|uncommitted file/);
    expect(existsSync(at('started')), name).toBe(false);
  }
});

test('the state of a repository starts no program that checks signatures', async () => {
  const { run, repo, at, git, write, script } = kitchen();
  const signer = `touch '${at('started')}'
cat > /dev/null
echo '[GNUPG:] SIG_CREATED ' >&2
printf '%s\\n' '-----BEGIN PGP SIGNATURE-----' '' 'pie' '-----END PGP SIGNATURE-----'`;
  git('config', 'gpg.program', script('signer', signer));
  git('config', 'log.showSignature', 'true');
  write('pie.md', 'pie\n');
  git('add', '.');
  git('commit', '--quiet', '--gpg-sign', '-m', 'pie');
  rmSync(at('started'));
  git('log', '-1');
  expect(existsSync(at('started'))).toBe(true); // < Plain Git starts it.

  rmSync(at('started'));
  const answer = await createOverviewTool(run).invoke(
    { parts: ['state'] },
    { workspace: repo, signal },
  );
  expect(JSON.stringify(answer)).toContain('last commit');
  expect(existsSync(at('started'))).toBe(false);
});

test('settings that add a column or whole paths do not change what is read', async () => {
  const { run, repo, at, git, write } = kitchen();
  write('oven.ts', 'export const heat = () => 180;\n');
  git('config', 'grep.column', 'true');
  git('config', 'grep.fullName', 'true');
  const trace = createCodeTraceTool(run, createColgrep(run, { cache: at('cache') }));
  expect(await trace.invoke({ names: ['heat'] }, { workspace: repo, signal })).toContain(
    '1 | export const heat = () => 180;',
  );
});

test('a search leaves out submodules, as the list of files does', async () => {
  const { run, repo, at, git, write } = kitchen();
  write('oven.ts', 'export const heat = () => 180;\n');
  // > `git submodule` is a script, which the stand-in Git programs do not have.
  git('init', '--quiet', 'grill');
  write('grill/grill.ts', 'export const heat = () => 300;\n');
  git('-C', 'grill', 'add', '.');
  git('-C', 'grill', 'commit', '--quiet', '-m', 'grill');
  write('.gitmodules', '[submodule "grill"]\n\tpath = grill\n\turl = ../grill\n');
  git('add', '.gitmodules', 'grill');
  git('config', 'submodule.grill.active', 'true');
  git('config', 'submodule.recurse', 'true');
  expect(git('grep', '-l', 'heat')).toContain('grill/grill.ts');
  const trace = createCodeTraceTool(run, createColgrep(run, { cache: at('cache') }));
  const found = await trace.invoke({ names: ['heat'] }, { workspace: repo, signal });
  expect(found).toContain('oven.ts');
  expect(found).not.toContain('grill.ts');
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
  expect(removed.message).toContain('Git did not say where it ends.');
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

test('a local merge that Git does not confirm as undone names the reason and what is left', async () => {
  const { run, repo, at, git, cook, script } = kitchen();
  const head = cook('pie');
  const merge = (own: Run) =>
    createDeliverTools({
      engine: createDeliverEngine({ run: own }),
      host: { authorize: async () => ({ allowed: true, scopeId: 'test', scope: undefined }) },
    })
      .find(({ name }) => name === 'git_deliver_merge')!
      .invoke({ head }, { workspace: repo, signal }) as Promise<DeliverResult>;
  const lateAfter = (hook: string, lookup: string) =>
    lateFor(run, (args) => args.includes(lookup) && existsSync(at(hook)));

  script('menu/.git/hooks/post-checkout', `touch '${at('switched')}'; echo 'No pan.' >&2; exit 1`);
  const switched = await merge(lateAfter('switched', 'symbolic-ref'));
  expect(switched).toMatchObject({ status: 'unknown', code: 'SWITCH_FAILED' });
  expect(switched.message).toContain('No pan.');

  rmSync(at('menu/.git/hooks/post-checkout'));
  git('switch', '--quiet', 'pie');
  script('menu/.git/hooks/pre-commit', `touch '${at('refused')}'; echo 'Too salty.' >&2; exit 1`);
  const refused = await merge(lateAfter('refused', 'MERGE_HEAD^{commit}'));
  expect(refused).toMatchObject({ status: 'unknown', code: 'MERGE_LEFT_OPEN' });
  expect(refused.message).toContain('Too salty.');
});
