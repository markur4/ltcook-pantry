/** Inputs that a tool once took and then handled differently from what its description says. */
import { afterEach, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { createColgrep } from '../src/code-trace/colgrep.js';
import { createCodeTraceTool } from '../src/code-trace/tool.js';
import { cutLines } from '../src/code/outline.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { createOverviewTool } from '../src/overview/tool.js';
import type { RunResult } from '../src/place/run.js';
import { repositoryState } from '../src/repository/state.js';
import { createWorktreeTools } from '../src/worktree/tools.js';
import { createTurns } from '../src/git/turns.js';
import { answering } from './answering.js';
import { cleanKitchens, kitchen, withGit } from './kitchen.js';

afterEach(cleanKitchens);

function cookware(place = kitchen()) {
  const { run } = place;
  const inspect = answering(createFileInspectTool({ run, node: Bun.which('node')! }));
  const trace = answering(createCodeTraceTool(run, createColgrep(run)));
  const context = (workspace = place.repo) => ({
    workspace,
    signal: new AbortController().signal,
  });
  return {
    ...place,
    inspect: (input: object, workspace?: string) =>
      inspect.invoke(input, context(workspace)) as Promise<string>,
    trace: (input: object) => trace.invoke(input, context()) as Promise<string>,
    state: (workspace: string) =>
      createOverviewTool(run, {}).invoke(
        { parts: ['state'] },
        context(workspace),
      ) as Promise<string>,
  };
}

test('`limit` keeps the first lines that match, in a text, in code and in a folder', async () => {
  const { write, inspect } = cookware();
  write('notes', 'salt\n'.repeat(9));
  write('src/a.ts', 'export const salt = 1;\nexport const more = salt;\n');
  write('src/b.ts', 'export const salted = 1;\n');
  const text = await inspect({ file: 'notes', match: 'salt', limit: 2 });
  expect(text).toStartWith('notes: 9 lines. 9 lines match, and `limit` keeps the first 2');
  expect(text.match(/^\d+ >/gm)).toEqual(['1 >', '2 >']);
  expect(await inspect({ file: 'src/a.ts', match: 'salt', limit: 1 })).toContain(
    'keeps the first 1',
  );
  const folder = await inspect({ file: 'src', match: 'salt', limit: 2 });
  expect(folder).toContain('3 lines in 2 files match, and `limit` keeps the first 2');
  expect(folder).not.toContain('b.ts');
  expect(await inspect({ file: 'src', match: 'salt', limit: 3 })).not.toContain('`limit`');
});

test('a repository without a commit says so, and lists its files as new', async () => {
  const place = cookware();
  const fresh = place.at('fresh');
  place.git('init', '--quiet', '-b', 'main', fresh);
  const reasons: string[] = [];
  const state = await repositoryState({
    ...{ run: place.run, place: { directory: fresh }, signal: new AbortController().signal },
    folders: [], // < The sessions of this computer would be something to say.
    onNothing: (reason) => reasons.push(reason),
  });
  expect(state).toBeUndefined();
  expect(reasons).toEqual(['There is no commit yet.']);
  expect(await place.deliver('status', { checkout: fresh })).toMatchObject({
    status: 'blocked',
    code: 'NO_TARGET',
    message: 'There is no commit yet, so there is no target branch. Make the first commit.',
  });
  writeFileSync(`${fresh}/pie.md`, 'apples\n');
  writeFileSync(`${fresh}/soup.md`, 'leek\n');
  place.git('-C', fresh, 'add', 'soup.md');
  const changes = await place.inspect({ file: 'changes' }, fresh);
  expect(changes).toContain('There is no commit yet, so everything is new. 2 files, +2 -0.');
  expect(changes).toContain('leek');
  expect(changes).toContain('apples');
});

test('the state of a folder outside of Git names that reason', async () => {
  const place = cookware();
  expect(await place.state(place.at('bin'))).toEndWith(
    `has nothing to show. No Git checkout was found at ${place.at('bin')}. Name one with \`checkout\`.`,
  );
});

test('a target branch that does not exist is refused, and one of the remote is not', async () => {
  const { deliver, git } = kitchen({ remote: true });
  expect(await deliver('status', { target: 'dessert' })).toEqual({
    status: 'blocked',
    code: 'NO_TARGET',
    message: 'There is no branch dessert, neither here nor on origin as of the last fetch.',
  });
  git('push', '--quiet', 'origin', 'main:dessert');
  git('fetch', '--quiet');
  expect(await deliver('status', { target: 'dessert' })).toMatchObject({
    status: 'success',
    data: { target: { name: 'origin/dessert', ahead: 0, behind: 0 } },
  });
});

test('text in UTF-16 is read like any other, and what only begins like it is refused', async () => {
  const { at, inspect } = cookware();
  const marked = (text: string) => Buffer.from(`﻿${text}`, 'utf16le');
  writeFileSync(at('menu/notes.txt'), marked('Crème brûlée\r\nsoup\r\n'));
  writeFileSync(at('menu/menu.json'), marked('{"soup":"leek"}').swap16());
  writeFileSync(at('menu/oven.py'), marked('def heat():\n    return 180\n'));
  expect(await inspect({ file: 'notes.txt' })).toContain('1 | Crème brûlée');
  expect(await inspect({ file: 'notes.txt', match: 'soup' })).toContain('2 > soup');
  expect(await inspect({ file: 'menu.json' })).toBe('{"soup":"leek"}');
  expect(await inspect({ file: 'oven.py', names: ['heat'] })).toContain('return 180');
  writeFileSync(at('menu/pan.txt'), Buffer.from([0xff, 0xfe, 0, 0, 1, 0]));
  expect(await inspect({ file: 'pan.txt' })).toContain('is not UTF-8 text. It has 6 bytes');
  // > Half of a pair, and half of a character.
  for (const rest of [
    [0, 0xd8, 0x41, 0],
    [0x41, 0, 0x42],
  ]) {
    writeFileSync(at('menu/pot.txt'), Buffer.from([0xff, 0xfe, ...rest]));
    expect(await inspect({ file: 'pot.txt' })).toContain('is not UTF-8 text.');
  }
});

test('every page of the checks is read', async () => {
  const { at, cook, deliver, github } = kitchen({ remote: true });
  cook('pie');
  await deliver('push');
  await deliver('pr', { title: 'Pie' });
  const checks = Array.from({ length: 230 }, (_, at) => ({
    ...{ name: `test ${at}`, status: at === 5 ? 'in_progress' : 'completed' },
    conclusion: at === 215 ? 'failure' : 'success',
  }));
  writeFileSync(at('gh.json'), JSON.stringify({ ...github(), checks }));
  expect(await deliver('status')).toMatchObject({
    data: { checks: { total: 230, pending: 1, failed: ['test 215'] } },
  });
  // > A run that starts between two pages moves the last one of the first page to the second.
  const lateChecks = [{ name: 'late', status: 'queued', conclusion: null }];
  writeFileSync(at('gh.json'), JSON.stringify({ ...github(), lateChecks }));
  expect(await deliver('status')).toMatchObject({
    data: { checks: { total: 231, pending: 2, failed: ['test 215'] } },
  });
});

test('a name that exists nowhere brings no encoded text and no everyday words', async () => {
  const { write, trace } = cookware();
  const encoded = 'iVBORw0KGgoAAAANSUhEUgAAZestQxAAASdBK7x9Yb';
  write('data.json', `{"image":"${encoded}${encoded}"}\n`);
  for (let at = 0; at < 9; at++)
    write(`src/pan${at}.ts`, `export function get${at}() {\n  return 'value';\n}\n`);
  write('src/zester.ts', 'export const zestery = 1;\n');
  const nothing = await trace({ names: ['getMissingValue'] });
  expect(nothing).toContain('no file contains it in any spelling');
  expect(nothing).not.toContain('share words');
  const found = await trace({ names: ['zest'] });
  expect(found).toContain('zestery');
  expect(found).not.toContain(encoded.slice(0, 12));
  // > A long path with a digit is no encoded text.
  write('links.md', 'See components2/OrderForm/helpers/zestLemonPeel for more.\n');
  expect(await trace({ names: ['zest'] })).toContain('zestLemonPeel');
  // > A rare word that is shared still leads to the place.
  expect(await trace({ names: ['zesteryKeeper'] })).toContain('src/zester.ts');
  write('src/oven.ts', 'export const settings = 1;\n');
  expect(await trace({ names: ['lostSettings'] })).toContain('src/oven.ts');
  // > A name with an encoded value is still a name.
  write('oven.conf', `ZEST_TOKEN=${encoded}${encoded}\n`);
  expect(await trace({ names: ['zest'] })).toContain('ZEST_TOKEN');
});

test('a file that may hold secrets keeps its number of lines', async () => {
  const { write, trace } = cookware();
  write('.env', 'SALT=1\nPEPPER=2\n');
  const about = await trace({ names: ['.env'] });
  expect(about).toContain('.env is a file of 2 lines');
  expect(about).not.toContain('PEPPER');
});

test('a first line longer than the room is cut to the room', () => {
  const cut = cutLines('head', ['x'.repeat(5_000), 'y'], 1, 150);
  expect(cut.length).toBeLessThanOrEqual(150);
  expect(cut).toEndWith(' [cut]\nThe rest of line 1, and line 2 is not shown.');
  const line = 'x'.repeat(60);
  expect(cutLines('head', [line], 1, 130)).toBe(`head\n${line}`);
  expect(cutLines('head', [line, 'y'], 1, 130)).toBe(
    `head\n${line}\nThe rest, line 2, is not shown.`,
  );
});

test('a worktree whose base could not be noted says so', async () => {
  const place = kitchen();
  const locked: RunResult = {
    ...{ code: 255, stdout: '', timedOut: false },
    stderr: 'error: could not lock config file .git/config: File exists',
  };
  const create = createWorktreeTools({
    run: withGit(place.run, 'config', () => Promise.resolve(locked)),
    inTurn: createTurns(),
  }).find(({ name }) => name === 'git_worktree_create')!;
  expect(
    await create.invoke(
      { branch: 'feat/pie', base: 'main' },
      { workspace: place.repo, signal: new AbortController().signal },
    ),
  ).toMatchObject({
    ...{ status: 'partial', code: 'BASE_NOT_NOTED' },
    message: expect.stringContaining('could not lock config file'),
    data: { branch: 'feat/pie' },
  });
});
