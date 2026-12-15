import { afterEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createColgrep } from '../src/code-search/colgrep.js';
import { KeywordIndex } from '../src/code-search/keywords.js';
import { piecesOf } from '../src/code-search/pieces.js';
import { createCodeSearchTool } from '../src/code-search/tool.js';
import { cleanKitchens, kitchen } from './kitchen.js';

afterEach(cleanKitchens);

/** A kitchen whose ColGREP is a stand-in, or is missing. */
function search({ colgrep = true, patience = 30 } = {}) {
  const place = kitchen({ gh: colgrep });
  if (colgrep)
    place.script(
      'bin/colgrep',
      `exec node '${path.join(import.meta.dir, 'fake-colgrep.mjs')}' "$@"`,
    );
  const cache = place.at('cache');
  const tool = createCodeSearchTool(place.run, createColgrep(place.run, { cache, patience }));
  const home = path.join(cache, 'ltcook-pantry/code-search/colgrep');
  return {
    ...place,
    home: (file: string) => path.join(home, file),
    log: () => readFileSync(path.join(home, 'log'), 'utf8').trim().split('\n'),
    stored: () => path.join(cache, 'ltcook-pantry/code-search/pieces'),
    ask: (input: object) =>
      tool.invoke(input, {
        workspace: place.repo,
        signal: new AbortController().signal,
      }) as Promise<string>,
  };
}

test('the first list has every spelling of a name, also across a line break and in new files', async () => {
  const { write, git, ask } = search({ colgrep: false });
  write(
    'src/oven.ts',
    'export type OvenState = 1;\nlet ovenState: OvenState;\nconst OVEN_STATE_MAX = 2;\n',
  );
  write('docs/oven.md', 'The kitchen shows the oven\nstate on a lamp. An oven is not enough.\n');
  git('add', '.');
  write('src/oven-state.css', '.oven-state { color: red }\n');
  write('.gitignore', 'out/\n');
  write('out/built.js', 'var ovenState\n');

  const answer = await ask({ name: 'oven state' });
  expect(answer).toStartWith(
    '"oven state" in every spelling: 5 lines in 3 files. This list is complete.\n' +
      'Written as: OvenState 2, oven state 1, oven-state 1, ovenState 1, OVEN_STATE_MAX 1\n' +
      'In the names of files: src/oven-state.css\n' +
      'docs/oven.md\n  1: The kitchen shows the oven\n',
  );
  expect(answer).toContain('src/oven.ts\n  1: export type OvenState = 1;\n  2: let ovenState');
  expect(answer).not.toContain('built.js');
  write('.env', 'OVEN_STATE=s3cret\n');
  const guarded = await ask({ name: 'oven state', meaning: 's3cret' });
  expect(guarded).toContain('.env\n  1 (not shown, because the file may hold secrets)');
  expect(guarded).not.toContain('s3cret');
  expect(await ask({ name: 'freezer' })).toStartWith('No line contains "freezer" in any spelling.');
});

test('the second list has places that avoid the name, and says when ColGREP is missing', async () => {
  const { write, ask } = search({ colgrep: false });
  write('src/oven.ts', 'export const ovenState = "hot"; // whether the stove is hot or cold\n');
  write(
    'src/lamp.ts',
    '// Shows on a lamp whether the stove is hot or cold.\nexport function lamp() {}\n',
  );
  write('src/soup.ts', 'export function soup() {}\n');

  const answer = await ask({ name: 'ovenState', meaning: 'Whether the stove is hot or cold.' });
  const [, similar] = answer.split('Places that avoid the name');
  expect(similar).toContain('by keyword ranking only, because ColGREP is not installed');
  expect(similar).toContain('src/lamp.ts:1-2 lamp\n  1: // Shows on a lamp whether');
  expect(similar).not.toContain('src/oven.ts');
  expect(similar).not.toContain('src/soup.ts');
  expect(await ask({ meaning: 'stove that is hot' })).toStartWith(
    'Best matches, one per file (found by keyword',
  );
  expect(ask({})).rejects.toThrow('Give a name, a meaning, or both.');
});

test('the second list names files that the first does not name, and each only once', async () => {
  const { write, ask } = search({ colgrep: false });
  // > A file of up to 60 lines stays one piece, and that piece would have the name.
  const block = (head: string) => `${head} {\n${'  step();\n'.repeat(35)}}\n`;
  write(
    'src/oven.ts',
    `${block('export function ovenState()')}\n${block('export function stoveHeat()')}`,
  );
  const stove = (name: string) => `export function stove${name}() {\n  return stove;\n}\n`;
  write('src/stove.ts', `${stove('One')}\n${stove('Two')}`);
  write('src/cook.ts', stove('Cook'));

  const answer = await ask({ name: 'ovenState', meaning: 'stove' });
  const [, similar] = answer.split('Places that avoid the name');
  const files = [...similar!.matchAll(/^(\S+):\d+-\d+/gm)].map((match) => match[1]!);
  expect(files.slice(0, 2).sort()).toEqual(['src/cook.ts', 'src/stove.ts']);
  expect(files.slice(2)).toEqual(['src/oven.ts']);
});

test('ColGREP adds places without a common word, and indexes each piece once for all worktrees', async () => {
  const { write, git, ask, at, log, home, stored } = search();
  write('src/oven.ts', 'export const ovenState = 1; // same idea\n');
  write('build/warmth.ts', '\n\nexport function warmth() {\n  // same idea\n}\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'oven');

  const answer = await ask({ name: 'ovenState' });
  expect(answer).toContain('(found by ColGREP and keyword ranking):\nbuild/warmth.ts:3-5 warmth\n');
  expect(answer.split('Places that avoid the name')[1]).not.toContain('src/oven.ts');
  // > More sessions would take gigabytes of memory.
  expect(log()).toEqual(['init sessions=1 added=3']);

  git('worktree', 'add', '--quiet', at('second'), '-b', 'second');
  writeFileSync(at('second/build/warmth.ts'), 'export function heat() {\n  // same idea\n}\n');
  expect(await ask({ name: 'ovenState', checkout: at('second') })).toContain('warmth.ts:1-3 heat');
  // > The first checkout must not show what only the second one has.
  const again = await ask({ name: 'ovenState' });
  expect(again).toContain('warmth.ts:3-5 warmth');
  expect(again).not.toContain('heat');
  expect(log().slice(1)).toEqual(['init sessions=1 added=1', 'init sessions=1 added=0']);

  const [folder] = readdirSync(stored());
  expect(readdirSync(path.join(stored(), folder!))).toHaveLength(4);
  expect(existsSync(home('config.json'))).toBe(true);
});

test('an index that is not ready costs only its half of the answer, and a damaged one is rebuilt', async () => {
  const { write, ask, home, log } = search({ patience: 0.3 });
  write('src/warmth.ts', 'export function warmth() {} // same idea\n');
  await ask({ name: 'ovenState' });
  rmSync(home('log'));

  writeFileSync(home('damaged'), '');
  expect(await ask({ name: 'ovenState' })).toContain('warmth.ts:1-1 warmth');
  expect(log()).toEqual(['init sessions=1 added=0', 'clear', 'init sessions=1 added=2']);

  writeFileSync(home('slow'), '');
  for (const file of readdirSync(home('.'))) if (/^[0-9a-f]{32}$/.test(file)) rmSync(home(file));
  expect(await ask({ name: 'ovenState', meaning: 'soup' })).toContain(
    'by keyword ranking only, because ColGREP is still indexing this repository, so ask again in a minute):\nmenu.md:1-1',
  );
  await Bun.sleep(2_000);
  expect(await ask({ name: 'ovenState' })).toContain('warmth.ts:1-1 warmth');
});

test('a long list gives up line numbers first and then file names, and always says so', async () => {
  const { write, ask } = search({ colgrep: false });
  for (let file = 0; file < 30; file++)
    write(`src/oven-${file}.ts`, 'use(oven);\n\n'.repeat(file === 7 ? 3_000 : 3));
  const some = await ask({ name: 'oven' });
  expect(some).toContain('3087 lines in 30 files. This list is complete.');
  expect(some).toContain('src/oven-7.ts: 3000 lines\n');
  expect(some).toContain('src/oven-8.ts: 1 3 5\n');
  expect(some).toContain('Grep names the lines of a file that shows only their number.');

  for (let file = 0; file < 900; file++) write(`lib/part-${file}/a.ts`, 'use(oven);\n');
  const many = await ask({ name: 'oven' });
  expect(many).toContain('Too many files to name, so this counts them by folder:');
  expect(many).toContain('lib: 900 lines in 900 files\nsrc: 3087 lines in 30 files\n');
});

test('a folder outside Git is refused with the way to go on', async () => {
  const { ask, at } = search({ colgrep: false });
  expect(await ask({ name: 'oven', checkout: at('bin') })).toContain(
    'is no Git checkout. code_search reads Git repositories. Use Grep here.',
  );
});

test('a file is split into named pieces that hold every line exactly once', async () => {
  const method = (name: string) => [`  ${name}() {`, ...Array(20).fill('    stir();'), '  }', ''];
  const lines = [
    '/** A stove. */',
    'export class Stove {',
    ...['heat', 'cool', 'clean', 'move'].flatMap(method),
    '}',
  ];
  expect(piecesOf('stove.ts', lines).map(({ name, line, end }) => [name, line, end])).toEqual([
    ['Stove', 1, 24],
    ['cool', 26, 47],
    ['clean', 49, 70],
    ['move', 72, 95],
  ]);
  const page = ['# Menu', '', '```sh', '# no heading', '```', '', '## Soup', '', 'Hot.'];
  expect(piecesOf('menu.md', page).map(({ name, line }) => [name, line])).toEqual([
    ['Menu', 1],
    ['Soup', 7],
  ]);

  const root = path.join(import.meta.dir, '..');
  for (const file of ['src/place/run.ts', 'docs/Design.md', 'evals/run.sh', 'package.json']) {
    const own = (await Bun.file(path.join(root, file)).text()).split('\n');
    const pieces = piecesOf(file, own);
    const covered = pieces.flatMap(({ line, end }) =>
      Array.from({ length: end - line + 1 }, (_, at) => line + at),
    );
    expect(new Set(covered).size).toBe(covered.length);
    const missed = own.filter((text, at) => text.trim() && !covered.includes(at + 1));
    expect(missed).toEqual([]);
    expect(Math.max(...pieces.map(({ line, end }) => end - line + 1))).toBeLessThanOrEqual(60);
  }
});

test('rare words and names count more than common ones', () => {
  const pieces = [
    ...piecesOf('a.ts', ['// the oven and the kitchen and the kitchen']),
    ...piecesOf('b.ts', ['export const kitchen = 1;']),
    ...piecesOf('c.ts', ['// kitchen']),
    ...piecesOf('d.ts', ['// soup']),
  ];
  expect(new KeywordIndex(pieces).rank('the oven in the kitchen').map(({ file }) => file)).toEqual([
    'a.ts',
    'b.ts',
    'c.ts',
  ]);

  // > A hit without a common word still shows what it is about, not only its first line.
  const lines = ['/**', ' * Kitchen.', ' */', 'kitchen();', 'const thermostat = 1;', 'kitchen();'];
  const [stove] = piecesOf('e.ts', lines);
  expect(new KeywordIndex([...pieces, stove!]).telling(stove!, 'oven', 2)).toEqual([1, 4]);
});
