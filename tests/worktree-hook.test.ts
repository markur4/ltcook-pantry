import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hookBranch, worktreeHook } from '../src/worktree/hook.js';
import { cleanKitchens, kitchen, withGit } from './kitchen.js';

afterEach(cleanKitchens);

type Kitchen = ReturnType<typeof kitchen>;

/** The hook as Claude Code calls it, with the fields that Claude Code sends. */
const hook = ({ run }: Kitchen, event: string, fields: object) =>
  worktreeHook(run, event, JSON.stringify({ session_id: 's', hook_event_name: event, ...fields }));

test('names the branch after the worktree, or makes a branch name of it', () => {
  expect(hookBranch('fix/slow-start')).toBe('fix/slow-start');
  expect(hookBranch('bold-oak-a3f2')).toBe('claude/bold-oak-a3f2');
  expect(hookBranch('My Idea!')).toBe('claude/my-idea');
  expect(() => hookBranch('!!!')).toThrow('INVALID_NAME');
});

test('creates the worktree from the newest target branch and prints only its folder', async () => {
  const place = kitchen({ remote: true });
  const newest = place.cook('elsewhere');
  place.git('push', '--quiet', 'origin', 'elsewhere:main');
  place.git('switch', '--quiet', 'main');

  const outcome = await hook(place, 'create', { name: 'bold-oak', cwd: place.repo });
  const directory = place.at('worktrees/menu/claude/bold-oak');
  expect(outcome).toEqual({ code: 0, stdout: `${directory}\n`, stderr: '' });
  expect(place.git('-C', directory, 'rev-parse', 'HEAD')).toBe(newest);
  expect(place.git('-C', directory, 'branch', '--show-current')).toBe('claude/bold-oak');
});

test('starts from the last fetch when the remote does not answer', async () => {
  const place = kitchen({
    remote: true,
    ssh: 'echo "Permission denied (publickey)." >&2; exit 255',
  });
  const known = place.git('rev-parse', 'origin/main');

  const outcome = await hook(place, 'create', { name: 'feat/pie', cwd: place.repo });
  expect(outcome).toMatchObject({ code: 0, stdout: `${place.at('worktrees/menu/feat/pie')}\n` });
  expect(outcome.stderr).toContain(
    'The fetch failed, so the worktree starts from the last fetched origin/main. Permission denied',
  );
  expect(place.git('rev-parse', 'feat/pie')).toBe(known);
});

test('fails without a folder when the branch exists', async () => {
  const place = kitchen();
  place.git('branch', 'feat/pie');
  const outcome = await hook(place, 'create', { name: 'feat/pie', cwd: place.repo });
  expect(outcome).toMatchObject({ code: 1, stdout: '' });
  expect(outcome.stderr).toContain('BRANCH_EXISTS');
});

test('removes a merged worktree and refuses one with unsaved work', async () => {
  const place = kitchen();
  const created = await hook(place, 'create', { name: 'feat/pie', cwd: place.repo });
  const directory = created.stdout.trim();
  writeFileSync(path.join(directory, 'pie.md'), 'pie\n');
  place.git('-C', directory, 'add', '.');
  place.git('-C', directory, 'commit', '--quiet', '-m', 'pie');

  const early = await hook(place, 'remove', { worktree_path: directory });
  expect(early).toMatchObject({ code: 1, stdout: '' });
  expect(early.stderr).toContain('NOT_MERGED');

  place.git('merge', '--quiet', '--no-ff', '-m', 'Merge pie', 'feat/pie');
  writeFileSync(path.join(directory, 'note.txt'), 'only here\n');
  expect((await hook(place, 'remove', { worktree_path: directory })).stderr).toContain(
    'UNCOMMITTED_CHANGES',
  );
  expect(existsSync(directory)).toBe(true);

  place.git('-C', directory, 'clean', '--quiet', '--force');
  expect(await hook(place, 'remove', { worktree_path: directory })).toEqual({
    code: 0,
    stdout: '',
    stderr: `Removed ${directory} and the branch feat/pie, merged in main.\n`,
  });
  expect(existsSync(directory)).toBe(false);
});

test('says what is wrong with the input or the event', async () => {
  const place = kitchen();
  const nameless = await hook(place, 'create', { name: '!!!', cwd: place.repo });
  expect(nameless.stderr).toContain('name "!!!". Use letters or digits');
  expect((await worktreeHook(place.run, 'create', 'pie')).stderr).toContain('is not JSON');
  const unexpected = await hook(place, 'create', { cwd: place.repo });
  expect(unexpected).toMatchObject({ code: 1, stdout: '' });
  expect(unexpected.stderr).toContain('not as expected');
  expect(await worktreeHook(place.run, 'move', '{}')).toMatchObject({
    code: 1,
    stdout: '',
    stderr: expect.stringContaining('worktree-hook create'),
  });
});

test('an unexpected error goes to the log and not to the agent', async () => {
  const place = kitchen();
  const errors: unknown[] = [];
  const secret = new Error('https://cook:hunter2@example.invalid');
  const outcome = await worktreeHook(
    withGit(place.run, 'worktree', () => Promise.reject(secret)),
    'create',
    JSON.stringify({ name: 'feat/pie', cwd: place.repo }),
    { onUnexpectedError: (error) => errors.push(error) },
  );
  expect(outcome).toMatchObject({ code: 1, stdout: '' });
  expect(outcome.stderr).toContain('UNEXPECTED_ERROR');
  expect(outcome.stderr).not.toContain('hunter2');
  expect(errors).toEqual([secret]);
});

test('the packaged command reads standard input and prints only the folder', () => {
  const place = kitchen();
  const packaged = path.join(import.meta.dir, '../plugin/server/pantry.mjs');
  const answer = (event: string, fields: object, cwd = place.repo) =>
    spawnSync('node', [packaged, 'worktree-hook', event], {
      cwd,
      env: place.env,
      input: JSON.stringify(fields),
      encoding: 'utf8',
    });

  const created = answer('create', { name: 'feat/pie', cwd: place.repo });
  expect(created).toMatchObject({ status: 0, stdout: `${place.at('worktrees/menu/feat/pie')}\n` });
  // > Claude Code starts the command in the worktree that it asks to remove.
  const directory = created.stdout.trim();
  expect(answer('remove', { worktree_path: directory, cwd: directory }, directory)).toMatchObject({
    status: 0,
    stdout: '',
  });
  expect(existsSync(created.stdout.trim())).toBe(false);
  expect(answer('remove', {})).toMatchObject({ status: 1, stdout: '' });
});
