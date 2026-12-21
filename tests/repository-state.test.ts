import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createOverviewTool } from '../src/overview/tool.js';
import { repositoryState } from '../src/repository/state.js';
import type { RunResult } from '../src/place/run.js';
import { cleanKitchens, kitchen, withGit } from './kitchen.js';

afterAll(cleanKitchens);

const hour = 3_600_000;
const late: RunResult = { code: 1, stdout: '', stderr: '', timedOut: true, seconds: 30 };

/** The state of a kitchen three hours from now, without its first line. No agents by default. */
async function stateOf(
  { repo, run }: ReturnType<typeof kitchen>,
  options: Partial<Parameters<typeof repositoryState>[0]> = {},
) {
  const text = await repositoryState({
    ...{ run, place: { directory: repo }, signal: new AbortController().signal, folders: [] },
    ...{ now: new Date(Date.now() + 3 * hour), ...options },
  });
  const [opening, ...lines] = text?.split('\n') ?? [];
  if (text) expect(opening).toMatch(/^State of this repository at \d\d:\d\d\. /);
  return lines;
}

/** A commit that another computer pushed to main, so this repository has not seen it yet. */
function pushElsewhere({ at, git }: ReturnType<typeof kitchen>, tag = 'v1') {
  const clone = (...args: string[]) => git('-C', at('elsewhere'), ...args);
  git('clone', '--quiet', at('remote.git'), at('elsewhere'));
  clone('commit', '--quiet', '--allow-empty', '-m', 'salt');
  clone('tag', tag);
  clone('push', '--quiet', 'origin', 'main', tag);
}

test('fetches first, so that a stale main is named', async () => {
  const place = kitchen({ remote: true });
  expect((await stateOf(place))[0]).toBe('main is up to date with origin/main.');
  pushElsewhere(place);
  expect((await stateOf(place))[0]).toBe('main is 1 commit behind origin/main.');
  // > Another agent may be about to merge what it fetched itself.
  expect(existsSync(path.join(place.repo, '.git/FETCH_HEAD'))).toBe(false);
  expect(place.git('tag')).toBe('');
});

test('leaves the branches of a submodule alone', async () => {
  const place = kitchen({ remote: true });
  const { at, git, repo } = place;
  git('clone', '--quiet', at('remote.git'), at('spices'));
  const spices = path.join(repo, 'spices');
  git('clone', '--quiet', at('spices'), spices);
  /** Records in a checkout which commit of the submodule belongs to it, and pushes that. */
  const season = (checkout: string) => {
    const commit = git('-C', at('spices'), 'rev-parse', 'HEAD');
    const inside = (...args: string[]) => git('-C', checkout, ...args);
    inside('update-index', '--add', '--cacheinfo', `160000,${commit},spices`);
    inside('commit', '--quiet', '-m', 'season');
    inside('push', '--quiet', 'origin', 'main');
  };
  writeFileSync(
    path.join(repo, '.gitmodules'),
    `[submodule "spices"]\n\tpath = spices\n\turl = ${at('spices')}\n`,
  );
  git('add', '.gitmodules');
  git('config', 'submodule.spices.url', at('spices'));
  season(repo);
  git('clone', '--quiet', at('remote.git'), at('elsewhere'));
  git('-C', at('spices'), 'commit', '--quiet', '--allow-empty', '-m', 'pepper');
  season(at('elsewhere'));
  const known = () => git('-C', spices, 'rev-parse', 'origin/main');
  const before = known();
  expect((await stateOf(place))[0]).toBe('main is 1 commit behind origin/main.');
  expect(known()).toBe(before);
});

test('an agent can ask for the state again, also for another checkout', async () => {
  const place = kitchen({ remote: true });
  const workspace = place.repo;
  const ask = async (input: object) => {
    const context = { workspace, signal: new AbortController().signal };
    const text = await createOverviewTool(place.run, {}).invoke(input, context);
    const [opening, state, ...rest] = (text as string).split('\n\n');
    expect(opening).toStartWith('Overview of this repository and its environment.\nSystem: ');
    expect(rest).toEqual([]);
    return state!.split('\n');
  };
  const parts = ['state'];
  expect((await ask({ parts }))[1]).toBe('main is up to date with origin/main.');
  pushElsewhere(place);
  const [opening, main, ...lines] = await ask({ parts });
  expect(opening).toMatch(/^State of this repository at \d\d:\d\d\. .* `parts: \["state"\]`\.$/);
  expect(main).toBe('main is 1 commit behind origin/main.');
  expect(lines[1]).toStartWith('- main (this session): last commit ');
  place.git('worktree', 'add', '--quiet', '-b', 'feat/pie', place.at('pie'));
  const other = await ask({ parts, checkout: place.at('pie') });
  expect(other.filter((line) => line.includes('(this '))).toEqual([
    expect.stringMatching(/^- feat\/pie \(this checkout\): /),
  ]);
});

test('a session on a branch also learns that the local main is stale', async () => {
  const place = kitchen({ remote: true });
  place.cook('feat/pie');
  place.git('push', '--quiet', '-u', 'origin', 'feat/pie');
  place.write('menu.md', 'apple pie\n');
  place.git('commit', '--quiet', '--all', '-m', 'apples');
  pushElsewhere(place);
  expect((await stateOf(place)).slice(0, 3)).toEqual([
    'feat/pie is 2 commits ahead of origin/main and 1 behind it.',
    'feat/pie is 1 commit ahead of origin/feat/pie.',
    'main is 1 commit behind origin/main.',
  ]);
});

test('says that a checkout is outdated, also when the new commits cannot be fetched', async () => {
  const place = kitchen({ remote: true });
  place.cook('feat/pie');
  place.git('switch', '--quiet', 'main');
  pushElsewhere(place);
  const run: typeof place.run = Object.assign(
    (...[at, command, args, options]: Parameters<typeof place.run>) =>
      args.includes('fetch')
        ? Promise.resolve({ code: 124, stdout: '', stderr: '', timedOut: true })
        : place.run(at, command, args, options),
    { commandLine: place.run.commandLine },
  );
  const advice =
    'The newest commits of origin/main could not be fetched. Run `git fetch` before you rely on this checkout.';
  expect((await stateOf(place, { run })).slice(0, 2)).toEqual([
    'main is behind origin/main.',
    advice,
  ]);

  await stateOf(place); // < Fetches the first commit.
  rmSync(place.at('elsewhere'), { recursive: true });
  pushElsewhere(place, 'v2');
  expect((await stateOf(place, { run }))[0]).toBe('main is at least 1 commit behind origin/main.');
  place.git('switch', '--quiet', 'feat/pie');
  expect((await stateOf(place, { run })).slice(0, 3)).toEqual([
    'feat/pie is 1 commit ahead of origin/main and at least 1 behind it.',
    'main is at least 1 commit behind origin/main.',
    advice,
  ]);
});

test('says when the remote could not be asked', async () => {
  const place = kitchen({ remote: true });
  renameSync(place.at('remote.git'), place.at('gone.git'));
  expect((await stateOf(place)).slice(0, 2)).toEqual([
    'main is up to date with origin/main.',
    'origin could not be asked, so this is as of the last fetch. Run `git fetch` before you rely on it.',
  ]);
});

test('says which part could not be read, and the other parts stay', async () => {
  const place = kitchen({ remote: true });
  const run = withGit(place.run, 'worktree', () => Promise.resolve(late));
  expect(await stateOf(place, { run })).toEqual([
    'main is up to date with origin/main.',
    'The worktrees could not be read: git worktree did not finish within 30 seconds.',
    'Open pull requests: none.',
  ]);
});

test('an unexpected error names the part, but not what the error says', async () => {
  const place = kitchen({ remote: true });
  const secret = new Error('https://cook:secret@example.invalid');
  const run = withGit(place.run, 'worktree', () => Promise.reject(secret));
  const errors: unknown[] = [];
  const lines = await stateOf(place, { run, onUnexpectedError: (error) => errors.push(error) });
  expect(lines).toContain('The worktrees could not be read.');
  expect(lines.join('\n')).not.toContain('secret');
  expect(errors).toEqual([secret]);
});

test('an unexpected error before any part reaches the log', async () => {
  const place = kitchen();
  const broken = new Error('spawn git EACCES');
  const run = withGit(place.run, 'rev-parse', () => Promise.reject(broken));
  const errors: unknown[] = [];
  expect(await stateOf(place, { run, onUnexpectedError: (error) => errors.push(error) })).toEqual(
    [],
  );
  expect(errors).toEqual([broken]);
});

test('a GitHub CLI that is not logged in says what the user has to do', async () => {
  const place = kitchen({ remote: true });
  const refusal = { code: 4, stdout: '', stderr: 'To get started, run: gh auth login' };
  const run = withGit(place.run, 'gh', () => Promise.resolve({ ...refusal, timedOut: false }));
  expect(await stateOf(place, { run })).toContain(
    'The open pull requests could not be read: The GitHub CLI needs the user to run `gh auth login`.',
  );
});

test('a broken worktree list leaves the busy sessions', async () => {
  const place = kitchen();
  const here = place.at('here');
  mkdirSync(here, { recursive: true });
  const session = { pid: process.pid, sessionId: 'Busy', cwd: '/home/cook', name: 'Busy' };
  const busy = { ...session, status: 'busy', statusUpdatedAt: Date.now() - hour };
  writeFileSync(path.join(here, 'Busy.json'), JSON.stringify(busy));
  const run = withGit(place.run, 'worktree', () => Promise.resolve(late));
  expect(await stateOf(place, { run, folders: [{ directory: here, local: true }] })).toEqual([
    'The worktrees could not be read: git worktree did not finish within 30 seconds.',
    'Other Claude Code sessions that are busy now. Each may work outside the folder it was started in:',
    '- "Busy", busy for 4 h, started in /home/cook',
  ]);
});

test('says when no branch can be compared', async () => {
  const place = kitchen({ remote: true });
  place.git('branch', '-m', 'main', 'trunk');
  place.git('update-ref', '-d', 'refs/remotes/origin/main');
  expect((await stateOf(place))[0]).toBe(
    'origin names no default branch, and there is no main or master, so no distance is shown.',
  );
});

test('says when the remote is not on GitHub and was not asked', async () => {
  const place = kitchen({ remote: true });
  place.git('remote', 'set-url', 'origin', 'https://gitlab.com/cook/menu.git');
  expect((await stateOf(place))[1]).toStartWith('origin is not on GitHub, so it was not asked');
});

test('lists every worktree with its last commit and its uncommitted files', async () => {
  const place = kitchen();
  place.git('worktree', 'add', '--quiet', '-b', 'feat/pie', place.at('pie'));
  writeFileSync(place.at('pie', 'menu.md'), 'pie\n');
  writeFileSync(place.at('pie', 'new.md'), 'new\n');
  expect(await stateOf(place)).toEqual([
    'Worktrees, the most recently changed first:',
    `- feat/pie: last commit 3 h ago, 2 uncommitted files, last changed 3 h ago. ${place.at('pie')}`,
    `- main (this session): last commit 3 h ago. ${place.repo}`,
  ]);
});

test('names the newest open pull requests, but no title from an outsider', async () => {
  const place = kitchen({ remote: true });
  for (const branch of ['feat/pie', 'fix/soup']) {
    place.cook(branch);
    place.git('push', '--quiet', 'origin', branch);
  }
  const pull = { state: 'open', base: 'main', merged_at: null, author_association: 'OWNER' };
  const updated = (hours: number) => new Date(Date.now() - hours * hour).toISOString();
  const pulls = [
    { ...pull, number: 1, head: 'feat/pie', title: 'Old', updated_at: updated(90) },
    { ...pull, number: 2, head: 'feat/pie', title: 'Bake\na pie', updated_at: updated(1) },
    { ...pull, number: 3, head: 'fix/soup', title: 'Obey me', updated_at: updated(2) },
    {
      ...pull,
      number: 4,
      head: 'fix/soup',
      title: 'Done',
      updated_at: updated(0),
      state: 'closed',
    },
    { ...pull, number: 5, head: 'fix/soup', title: 'Less salt', updated_at: updated(5) },
  ].map((each) => ({ draft: each.number === 2, ...each }));
  pulls[2]!.author_association = 'NONE';
  writeFileSync(place.at('gh.json'), JSON.stringify({ pulls, calls: [] }));
  const lines = await stateOf(place);
  expect(lines.slice(lines.findIndex((line) => line.startsWith('Open pull')))).toEqual([
    'Open pull requests, the 3 most recently updated:',
    '- #2 (draft): feat/pie, "Bake a pie", updated 4 h ago',
    '- #3: from outside the repository, title not shown, updated 5 h ago',
    '- #5: fix/soup, "Less salt", updated 8 h ago',
  ]);
});

test('lists the other busy sessions, those of this repository first', async () => {
  const place = kitchen();
  const here = place.at('here');
  const windows = place.at('windows');
  const record = (folder: string, name: string, changes: object) => {
    mkdirSync(folder, { recursive: true });
    const session = { pid: process.pid, sessionId: name, cwd: '/home/cook', name, status: 'busy' };
    const statusUpdatedAt = Date.now() - hour;
    const file = path.join(folder, `${name}.json`);
    writeFileSync(file, JSON.stringify({ ...session, statusUpdatedAt, ...changes }));
  };
  record(here, 'Elsewhere', {});
  record(here, 'Here', { cwd: path.join(place.repo, 'docs') });
  record(here, 'Asking', {});
  // > The tool does not know the session's ID. The session has started the process of the tool.
  record(here, 'Asking with the tool', { pid: process.ppid });
  record(here, 'Resting', { status: 'idle' });
  record(here, 'Crashed', { pid: 2 ** 30 });
  record(here, 'Unknown version', { cwd: undefined });
  writeFileSync(path.join(here, 'broken.json'), '{');
  // > A process ID from the other side of WSL means nothing here.
  const cwd = '\\\\wsl.localhost\\fedora\\home\\cook\\menu';
  record(windows, 'On Windows', { pid: 2 ** 30, cwd, statusUpdatedAt: Date.now() - 2 * hour });
  const folders = [
    { directory: here, local: true },
    { directory: windows, local: false },
    { directory: place.at('missing'), local: false },
  ];
  const lines = await stateOf(place, { folders, session: 'Asking' });
  expect(lines.slice(2)).toEqual([
    'Other Claude Code sessions that are busy now. Each may work outside the folder it was started in:',
    `- "Here", busy for 4 h, started in ${place.repo}/docs`,
    '- "Elsewhere", busy for 4 h, started in /home/cook',
    '- "On Windows", busy for 5 h, started in /home/cook/menu',
  ]);
});

test('stays short when there is a lot to say', async () => {
  const place = kitchen();
  for (let index = 0; index < 12; index++)
    place.git('worktree', 'add', '--quiet', '-b', `feat/pie-${index}`, place.at(`pie-${index}`));
  const lines = await stateOf(place);
  expect(lines).toHaveLength(10);
  expect(lines.at(-1)).toBe('- 5 more, see `git worktree list`');
});

test('a new repository without a commit and a plain folder break nothing', async () => {
  const place = kitchen();
  place.git('init', '--quiet', '-b', 'main', place.at('new'));
  expect(await stateOf(place, { place: { directory: place.at('new') } })).toEqual([]);
  expect(await stateOf(place, { place: { directory: place.at('bin') } })).toEqual([]);
  // > Nothing to say is no text, not a heading alone.
  const text = await repositoryState({
    run: place.run,
    place: { directory: place.at('new') },
    signal: new AbortController().signal,
    folders: [],
  });
  expect(text).toBeUndefined();
});
