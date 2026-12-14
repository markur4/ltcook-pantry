import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cleanKitchens, kitchen } from './kitchen.js';

afterEach(cleanKitchens);

type Kitchen = ReturnType<typeof kitchen>;

/** Everything that a refused call must leave alone. */
const state = ({ git }: Kitchen) => [git('worktree', 'list'), git('for-each-ref')];

/** A worktree whose branch has one commit. `put` writes a file there, `local` runs Git there. */
async function station(place: Kitchen, branch = 'feat/pie') {
  const created = await place.worktree('create', { branch, base: 'main' });
  const directory = created.data!.checkout as string;
  const local = (...args: string[]) => place.git('-C', directory, ...args);
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), text);
  };
  put('pie.md', 'pie\n');
  put('.gitignore', 'node_modules/\n.env\nnotes/\n*.pyc\n');
  local('add', '.');
  local('commit', '--quiet', '-m', 'pie');
  return { directory, local, put, head: local('rev-parse', 'HEAD') };
}

// == Create

test('creates a branch and its worktree from the newest target branch', async () => {
  const place = kitchen({ remote: true });
  const { git, at, worktree, cook } = place;
  const old = git('rev-parse', 'main');
  const newest = cook('elsewhere');
  git('push', '--quiet', 'origin', 'elsewhere:main');
  git('update-ref', 'refs/remotes/origin/main', old); // < As before the next fetch.

  const directory = at('worktrees/menu/fix/slow-start');
  expect(await worktree('create', { branch: 'fix/slow-start' })).toEqual({
    status: 'success',
    data: { checkout: directory, branch: 'fix/slow-start', base: 'origin/main', commit: newest },
  });
  expect(git('-C', directory, 'status', '--branch', '--porcelain')).toBe('## fix/slow-start');
  expect(git('config', 'branch.fix/slow-start.agentWorktreeBase')).toBe(newest);
});

test('creates nothing when the name, the branch or the place is taken', async () => {
  const place = kitchen({ remote: true });
  const { git, at, worktree, cook } = place;
  cook('feat/cake');
  git('push', '--quiet', 'origin', 'feat/cake:feat/tart');
  git('update-ref', '-d', 'refs/remotes/origin/feat/tart'); // < Not fetched yet.
  mkdirSync(at('worktrees/menu/feat/pie'), { recursive: true });
  const before = state(place);

  for (const branch of ['pie', 'feat/Pie', 'feat/../pie', '-f/pie', 'feat/pie/crust'])
    await expect(worktree('create', { branch })).rejects.toThrow();
  await expect(worktree('create', { branch: 'feat/soup', base: '--force' })).rejects.toThrow();
  const code = async (input: object) => (await worktree('create', input)).code;
  expect(await code({ branch: 'feat/cake' })).toBe('BRANCH_EXISTS');
  expect(await code({ branch: 'feat/pie' })).toBe('PATH_TAKEN');
  expect(await code({ branch: 'feat/soup', base: 'nowhere' })).toBe('NO_BASE');
  expect(state(place)).toEqual(before);
  expect(await code({ branch: 'feat/tart' })).toBe('BRANCH_EXISTS');
  expect(git('branch', '--list', 'feat/tart')).toBe('');
});

test('leaves no branch behind when Git cannot make the worktree', async () => {
  const place = kitchen();
  writeFileSync(place.at('worktrees'), 'A file in the way.');
  const before = state(place);
  expect(await place.worktree('create', { branch: 'feat/pie' })).toMatchObject({
    status: 'failure',
    code: 'NOT_CREATED',
  });
  expect(state(place)).toEqual(before);
});

test('creates no worktree inside a checkout', async () => {
  const place = kitchen({ worktrees: 'menu/worktrees' });
  const before = state(place);
  expect(await place.worktree('create', { branch: 'feat/pie' })).toMatchObject({
    status: 'blocked',
    code: 'INSIDE_CHECKOUT',
  });
  expect(state(place)).toEqual(before);
});

test('says why it cannot fetch, and starts another way only on request', async () => {
  const place = kitchen({
    remote: true,
    ssh: 'echo "Permission denied (publickey)." >&2; exit 255',
  });
  const { worktree, git } = place;
  const before = state(place);
  const failed = await worktree('create', { branch: 'feat/pie' });
  expect(failed).toMatchObject({ status: 'failure', code: 'REMOTE_UNAVAILABLE' });
  expect(failed.message).toContain('via: "gh"');
  expect(failed.message).toContain('name a `base`');
  expect(state(place)).toEqual(before);

  expect(await worktree('create', { branch: 'feat/pie', via: 'gh' })).toMatchObject({
    data: { base: 'origin/main' },
  });
  expect(await worktree('create', { branch: 'feat/tart', base: 'main' })).toMatchObject({
    data: { base: 'main', commit: git('rev-parse', 'main') },
  });
});

test('reports a worktree whose post-checkout hook failed', async () => {
  const { script, worktree, repo } = kitchen();
  script('menu/.git/hooks/post-checkout', 'echo "No oven." >&2; exit 1');
  const result = await worktree('create', { branch: 'feat/pie' });
  expect(result).toMatchObject({ status: 'partial', code: 'CREATED_WITH_PROBLEM' });
  expect(result.message).toContain('No oven.');
  expect(existsSync(path.join(result.data!.checkout as string, 'menu.md'))).toBe(true);
  expect(repo).not.toBe(result.data!.checkout as string);
});

// == Remove

test('removes a merged worktree with its branch and everything that can be rebuilt', async () => {
  const place = kitchen();
  const { directory, put, head } = await station(place);
  put('node_modules/oven/index.js', '');
  put('src/pie.pyc', '');
  expect(await place.deliver('merge', { checkout: directory, head })).toMatchObject({
    data: { branchKeptAt: directory },
  });
  expect(await place.worktree('remove', { checkout: directory })).toEqual({
    status: 'success',
    data: { removed: directory, branch: 'feat/pie', mergedIn: 'main' },
  });
  expect(existsSync(directory)).toBe(false);
  expect(place.git('branch', '--list', 'feat/*')).toBe('');
  expect(place.git('worktree', 'list').split('\n')).toHaveLength(1);
});

test('keeps a worktree that has work nobody else has', async () => {
  const place = kitchen();
  const { worktree, git } = place;
  const { directory, put, local, head } = await station(place);
  const remove = (input: object = {}) => worktree('remove', { checkout: directory, ...input });
  expect(await remove()).toMatchObject({ status: 'blocked', code: 'NOT_MERGED' });

  git('merge', '--quiet', '--no-ff', '-m', 'Merge pie', head);
  git('config', 'status.showUntrackedFiles', 'no'); // < Git would then delete them silently.
  put('recipe.md', 'secret sauce');
  const dirty = await remove({ discardIgnored: true });
  expect(dirty).toMatchObject({ status: 'blocked', code: 'UNCOMMITTED_CHANGES' });
  expect(dirty.message).toContain('recipe.md');
  local('add', 'recipe.md');
  expect(await remove()).toMatchObject({ code: 'UNCOMMITTED_CHANGES' });
  local('commit', '--quiet', '-m', 'recipe');
  expect(await remove()).toMatchObject({ code: 'NOT_MERGED' });

  git('merge', '--quiet', '--no-ff', '-m', 'Merge recipe', 'feat/pie');
  put('.env', 'TOKEN=1');
  put('notes/idea.md', 'more salt');
  const ignored = await remove();
  expect(ignored).toMatchObject({ status: 'blocked', code: 'IGNORED_FILES' });
  expect(ignored.message).toContain('.env, notes/');
  expect(existsSync(path.join(directory, '.env'))).toBe(true);
  expect(await remove({ discardIgnored: true })).toMatchObject({ status: 'success' });
});

test('never removes the main checkout, a subfolder or the place of this session', async () => {
  const place = kitchen();
  const { worktree, repo, git, at } = place;
  const { directory, put, local, head } = await station(place);
  put('src/pie.ts', '');
  local('add', '.');
  local('commit', '--quiet', '-m', 'code');
  git('merge', '--quiet', '--no-ff', '-m', 'Merge pie', 'feat/pie');
  expect(head).not.toBe(git('rev-parse', 'feat/pie'));
  symlinkSync(directory, at('shortcut'));
  const before = state(place);
  const code = async (checkout: string, session?: string) =>
    (await worktree('remove', { checkout }, session)).code;
  expect(await code(repo)).toBe('MAIN_CHECKOUT');
  expect(await code(at('worktrees'))).toBe('NOT_A_CHECKOUT');
  expect(await code(path.join(directory, 'src'))).toBe('NOT_A_WORKTREE');
  expect(await code(directory, directory)).toBe('SESSION_RUNS_THERE');
  expect(await code(directory, path.join(directory, 'src'))).toBe('SESSION_RUNS_THERE');
  expect(await code(directory, at('shortcut'))).toBe('SESSION_RUNS_THERE');
  expect(state(place)).toEqual(before);
});

test('never removes a worktree that contains another one', async () => {
  const place = kitchen();
  const { worktree, git } = place;
  const { directory } = await station(place);
  git('merge', '--quiet', '--no-ff', '-m', 'Merge pie', 'feat/pie');
  git('worktree', 'add', '--quiet', '-b', 'inner', path.join(directory, 'node_modules/inner'));
  expect(await worktree('remove', { checkout: directory, discardIgnored: true })).toMatchObject({
    status: 'blocked',
    code: 'CONTAINS_WORKTREE',
  });
});

test('accepts a squashed branch only when GitHub merged exactly its commit', async () => {
  const place = kitchen({ remote: true });
  const { directory, local, put, head } = await station(place);
  const pull = {
    ...{ number: 7, title: 'Pie', html_url: 'https://github.com/cook/menu/pull/7' },
    ...{ state: 'closed', draft: false, merged_at: '2026-01-01', merge_commit_sha: head },
    ...{ head: 'feat/pie', sha: head, base: 'main' },
  };
  const github = (pulls: object[]) =>
    writeFileSync(place.at('gh.json'), JSON.stringify({ pulls, calls: [] }));
  const remove = () => place.worktree('remove', { checkout: directory });

  github([{ ...pull, merged_at: null }]);
  expect(await remove()).toMatchObject({ code: 'NOT_MERGED' });
  github([{ ...pull, base: 'other' }]);
  expect(await remove()).toMatchObject({ code: 'NOT_MERGED' });
  github([pull]);
  put('late.md', 'late');
  local('add', '.');
  local('commit', '--quiet', '-m', 'late');
  expect(await remove()).toMatchObject({ code: 'NOT_MERGED' });
  local('reset', '--quiet', '--hard', head);
  expect(await remove()).toMatchObject({
    status: 'success',
    data: { mergedIn: 'pull request 7' },
  });
  expect(place.git('branch', '--list', 'feat/*')).toBe('');
});
