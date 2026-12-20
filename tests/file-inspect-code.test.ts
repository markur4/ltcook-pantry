/** Code and folders in `file_inspect`. The cases of LTCook's outline and of its `location` are here too. */
import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readCode } from '../src/code/code.js';
import { outlineOf, parametersOf } from '../src/code/outline.js';
import { readHint } from '../src/files/hint.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { cleanKitchens, kitchen } from './kitchen.js';
import { answering } from './answering.js';

afterEach(cleanKitchens);

function inspected() {
  const place = kitchen({ gh: false });
  const tool = answering(createFileInspectTool({ run: place.run, node: Bun.which('node')! }));
  return {
    ...place,
    tool,
    ask: (file: string, more: object = {}) =>
      tool.invoke(
        { file, ...more },
        { workspace: place.repo, signal: new AbortController().signal },
      ) as Promise<string>,
  };
}

/** Filler that makes `warm` long, so that its outline shows lines 5 to 70. */
const filler = Array.from(
  { length: 60 },
  (_, at) => `  // stir slowly, and count to ${at}, then rest`,
);
const oven = [
  '/** A stove. */',
  'export class Stove extends Base implements Hot {',
  '  heat = 0;',
  '  /** Warms it. */',
  '  async warm(to: number, /** In minutes. */ time = 5): Promise<void> {',
  ...filler,
  '    const step = () => {',
  '      return to + time;',
  '    };',
  '    step();',
  '  }',
  '  get hot() {',
  '    return this.heat > 90;',
  '  }',
  '}',
  '',
  'export interface Hot {',
  '  heat: number;',
  '}',
  ...filler,
  'export const cook = (dish: string) => dish;',
  '',
].join('\n');

test('an outline shows classes, functions and their lines in place of the code', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  const outline = await ask('src/oven.ts', { mode: 'structure' });
  expect(outline).toStartWith('src/oven.ts: 139 lines, ');
  expect(outline.split('\n').slice(1)).toEqual([
    '2-74 export class Stove extends Base implements Hot',
    '  5-70 async warm(to: number, time = 5): Promise<void>',
    '    66-68 const step = () =>',
    '  71-73 get hot()',
    '76-78 export interface Hot',
    '139 export const cook = (dish: string) =>',
  ]);
  const found = await ask('src/oven.ts', { match: 'HOT', mode: 'structure' });
  expect(found).toContain('2-74 export class Stove');
  expect(found).not.toContain('cook');
  expect(await ask('src/oven.ts', { match: 'soup', mode: 'structure' })).toContain(
    'Nothing it declares contains',
  );
});

test('a first look gives a short file whole, and a long one as its length and its functions', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  const short = await ask('src/oven.ts');
  expect(short).toStartWith('src/oven.ts: 139 lines, ');
  expect(short).toContain('\n139 | export const cook = (dish: string) =>');
  // > No parser knows this file, but it opens like any other.
  write('justfile', 'cook:\n    echo soup\n');
  expect(await ask('justfile')).toBe(
    'justfile: 2 lines, 20 characters.\n1 | cook:\n2 |     echo soup',
  );
  write('notes', 'salt\n'.repeat(9_000));
  expect(await ask('notes')).toMatch(
    /^notes: 9,000 lines, 45,000 characters\.\n1 \| salt[^]+\nThe rest, lines \d+-9000, is not shown\.\nRead on with `lines`/,
  );
  expect(await ask('notes', { lines: { start: 8_999, end: 9_000 } })).toBe(
    'notes:8999-9000\n8999 | salt\n9000 | salt',
  );
  write('src/long.ts', `${oven}\n${'// salt and pepper\n'.repeat(1_000)}`);
  const long = await ask('src/long.ts');
  expect(long).toContain('5-70 async warm(');
  expect(long).not.toContain('stir slowly');
  expect(long).toContain('in one call with `names`');
});

test('short functions leave their space to the long ones that are read with them', async () => {
  const { write, ask } = inspected();
  const body = (count: number) => '  // stir slowly and wait\n'.repeat(count);
  write(
    'src/menu.ts',
    ['a', 'b', 'c', 'd'].map((name) => `function ${name}() {\n${body(2)}}\n`).join('') +
      `function long() {\n${body(500)}}\n`,
  );
  const all = await ask('src/menu.ts', { names: ['a', 'b', 'c', 'd', 'long'] });
  expect(all).not.toContain('is not shown');
  const tight = await ask('src/menu.ts', {
    names: ['long', 'a', 'b', 'c', 'd'],
    maxOutputTokens: 2_000,
  });
  expect(tight.match(/is not shown/g)).toHaveLength(1);
  expect(tight.length).toBeGreaterThan(5_000);
});

test('a class that comes back as a list leaves its space to the long function beside it', async () => {
  const { write, ask } = inspected();
  const lines = (count: number) =>
    Array.from({ length: count }, (_, at) => `    // stir slowly, and count to ${at}`);
  const stove = ['export class Stove {', '  warm() {', ...lines(400), '  }', '}'];
  const cook = ['export function cook() {', ...lines(450), '}', ''];
  write('src/oven.ts', [...stove, ...cook].join('\n'));
  const both = await ask('src/oven.ts', { names: ['Stove', 'cook'] });
  expect(both).toContain('too long to show, so this lists what it contains.');
  expect(both).toContain('count to 449');
  expect(both).not.toContain('is not shown');
  // > The same holds for several files in one call.
  write('src/stove.ts', stove.join('\n'));
  write('src/cook.ts', cook.join('\n'));
  const files = ['src/stove.ts:Stove', 'src/cook.ts:cook'];
  const each = await ask(files as never, { maxOutputTokens: 8_000 });
  expect(each).toContain('too long to show, so this lists what it contains.');
  expect(each).toContain('count to 449');
});

test('text whose name tells no language is read by its lines, and takes no parts of code', async () => {
  const { write, ask } = inspected();
  write('notes', 'salt\n'.repeat(9_000));
  const parts = [{ names: ['salt'] }, { around: 40 }, { mode: 'structure' }];
  for (const part of parts) {
    expect(await ask('notes', part)).toBe(
      'notes has no known format or language, so names, around and structure do not apply. Read it with `lines`, or search it with `match`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give options.format.',
    );
  }
  expect(await ask('notes', { lines: { start: 40, end: 41 } })).toBe(
    'notes:40-41\n40 | salt\n41 | salt',
  );
});

test('one line longer than the answer is cut, so that it cannot fill the answer', async () => {
  const { write, ask } = inspected();
  write('payload', 'x'.repeat(60_000));
  const answer = await ask('payload');
  expect(answer.length).toBeLessThan(12_500);
  expect(answer).toContain('The rest of line 1 is not shown.');
});

test('names read single functions, and a wrong name says what there is', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  expect(await ask('src/oven.ts', { names: ['Stove.hot', 'cook'] })).toBe(
    'src/oven.ts:71-73 Stove.hot\n71 |   get hot() {\n72 |     return this.heat > 90;\n73 |   }\n\n' +
      'src/oven.ts:139 cook\n139 | export const cook = (dish: string) => dish;',
  );
  expect(await ask('src/oven.ts', { names: ['wa'] })).toContain('Close to it: Stove.warm 5-70.');
  expect(await ask('src/oven.ts', { names: ['soup'] })).toBe(
    'src/oven.ts declares nothing named soup. It has Stove 2-74, Hot 76-78, cook 139. ' +
      'To find soup elsewhere, use code_trace.',
  );
  // > A class that is too long shows its members. A function that is too long is cut.
  const long = await ask('src/oven.ts', { names: ['Stove'], maxOutputTokens: 400 });
  expect(long).toContain('too long to show, so this lists what it contains.');
  expect(long).toContain('71-73 get hot()');
  expect(long).toContain('Read one with its name, such as Stove.warm.');
  const cut = await ask('src/oven.ts', { names: ['warm'], maxOutputTokens: 400 });
  expect(cut).toMatch(/The rest, lines \d+-70, is not shown\.$/);
});

test('around opens the smallest complete block, and keeps the line when it is cut', async () => {
  const { write, ask } = inspected();
  write(
    'source.ts',
    [
      "import { test } from 'bun:test';",
      "test('wrapper', () => {",
      '  function nested() {',
      '    return 17;',
      '  }',
      '  nested();',
      '});',
    ].join('\n'),
  );
  write(
    'test_sample.py',
    [
      '@decorator',
      'def test_wrapper():',
      '    value = """a string',
      '  with an unindented line"""',
      '    assert value',
      '',
      'def unrelated():',
      '    pass',
    ].join('\n'),
  );
  expect(await ask('source.ts', { around: 4 })).toBe(
    'source.ts:3-5 wrapper.nested\n3 |   function nested() {\n4 |     return 17;\n5 |   }',
  );
  expect(await ask('source.ts', { around: 6 })).toStartWith('source.ts:2-7 wrapper\n');
  expect(await ask('test_sample.py', { around: 1 })).toStartWith(
    'test_sample.py:1-5 test_wrapper\n1 | @decorator\n',
  );
  expect(await ask('source.ts', { around: 1 })).toContain('outside of any function or class');
  expect(await ask('source.ts', { around: 8 })).toBe('source.ts has 7 lines, and none is 8.');
  write('src/oven.ts', oven);
  const cut = await ask('src/oven.ts', { around: 67, maxOutputTokens: 1_000 });
  expect(cut).toStartWith('src/oven.ts:66-68 Stove.warm.step\n');
  const far = await ask('src/oven.ts', { around: 40, maxOutputTokens: 1_000 });
  expect(far).toContain('a part of Stove.warm (5-70)');
  expect(far).toContain('\n40 | ');
});

test('lines reads a part of a code file', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  expect(await ask('src/oven.ts', { lines: { start: 138, end: 999 } })).toMatch(
    /^src\/oven\.ts:138-139\n138 \| .*\n139 \| export const cook/,
  );
});

const whole =
  'Their top-level classes with methods, functions, types and constants are all listed, with lines.';
const signed =
  'Functions and methods that other files can call come with the names of their parameters.';

test('a folder comes back as the classes and functions of its files', async () => {
  const { write, ask, at } = inspected();
  write('src/oven.ts', oven);
  write('src/nested/lamp.py', 'class Lamp(Base):\n    def glow(self):\n        pass\n');
  write('src/oven.test.ts', "test('warms', () => {});\n");
  write('src/notes.md', '# Notes\n');
  write('src/.env', 'KEY=s3cret\n');
  write('.gitignore', 'dist/\n');
  write('src/dist/built.ts', 'export function built() {}\n');
  write('src/all.js', `function bundled() {} ${'x();'.repeat(400)}\n`);

  const tree = await ask('src');
  expect(tree).toBe(
    'src: 3 files with code, 143 lines. 3 other files: .env, all.js, notes.md. ' +
      `${whole} ${signed}\n` +
      'nested/lamp.py 3 lines\n  class Lamp (Base) 1-3: glow() 2\n' +
      'oven.test.ts 1 line\n  1 test\n' +
      'oven.ts 139 lines\n  class Stove (Base, Hot) 2-74: warm(to, time) 5, hot() 71\n  functions cook(dish) 139\n  types Hot 76-78',
  );
  expect(await ask('src', { paths: ['**/*.py'] })).toStartWith('src: 1 file with code, 3 lines.');
  expect(await ask('src', { paths: ['!nested'], match: 'lamp', mode: 'structure' })).toBe(
    'Nothing that src declares contains "lamp".',
  );
  expect(await ask('src', { match: 'lamp', mode: 'structure' })).toContain(
    'nested/lamp.py:1-3 class Lamp(Base)',
  );
  expect(await ask('src', { names: ['cook'] })).toContain('src is a folder. Name a file');

  // > A folder outside of any repository works too.
  mkdirSync(at('loose'));
  writeFileSync(at('loose/a.ts'), 'export function loose() {}\n');
  expect(await ask(at('loose'))).toContain('a.ts 1 line\n  functions loose() 1');
  expect(await ask(at('bin'))).toContain('none holds code');
  mkdirSync(at('loose/kept/vendor'), { recursive: true });
  writeFileSync(at('loose/kept/vendor/lib.ts'), 'export function grill() {}\n');
  expect(await ask(at('loose/kept'))).toContain(
    'has 1 text file, and none holds code that a person wrote',
  );
  expect(await ask(at('loose/kept/vendor'))).toContain('functions grill() 1');
});

test('a folder tells what other files cannot use', async () => {
  const { write, ask } = inspected();
  write(
    'src/pot.ts',
    `class Lid {}
export class Pot {
  private readonly lid = 1;
  static async #seal() {}
  protected drain(): void {}
  stir(): void {}
}
function scrub() {}
function rinse() {}
const dry = () => 1;
export { rinse };
export default dry;
`,
  );
  write('src/run.cjs', 'function start() {}\nstart();\n');
  expect(await ask('src')).toContain(
    'pot.ts 12 lines\n  class Lid 1 (not exported)\n  class Pot 2-7: stir() 6; private seal 4, drain 5\n' +
      '  functions rinse() 9, dry() 10\n  exports dry as default\n  not exported: scrub 8\nrun.cjs 2 lines\n  functions start() 1',
  );
});

test('a list has the short constants, and what a file passes on from others', async () => {
  const { write, ask } = inspected();
  write(
    'src/menu.ts',
    `export { bake, boil as cook } from './oven.js';
export * from './pans.js';
import { salt } from './salt.js';
export const portions = 4;
const spoon = 1;
const fork = 2;
export function serve() {
  const plate = 3;
  return plate + spoon + fork + salt;
}
${filler.join('\n')}
${filler.join('\n')}
`,
  );
  write(
    'src/kitchen/__init__.py',
    'import os\nimport kitchen.sink\nfrom typing import Any\nfrom kitchen.stove import Stove\nfrom .pans import Pan as Pot\nSIZE = 3\n',
  );
  const inside = [
    'short constants portions 4; 2 not exported',
    're-exports bake, cook from ./oven.js; * from ./pans.js',
  ];
  const folder = await ask('src');
  expect(folder).toContain(
    '__init__.py 6 lines\n  short constants SIZE 6\n  re-exports Stove from kitchen.stove; Pot from .pans\n',
  );
  expect(folder).toContain(`menu.ts 130 lines\n  functions serve() 7-10\n  ${inside.join('\n  ')}`);
  // > On Windows the path may have backslashes.
  const text = 'from kitchen.stove import Stove\n';
  const onWindows = { file: 'src\\kitchen\\__init__.py', text };
  expect(outlineOf({ ...onWindows, code: readCode('__init__.py', text)! }, 1_000)).toEndWith(
    're-exports Stove from kitchen.stove',
  );
  // > The list of one file says the same, and a file may have nothing else.
  const file = await ask('src/menu.ts', { mode: 'structure' });
  expect(file).toEndWith(['7-10 export function serve()', ...inside].join('\n'));
  expect(await ask('src/menu.ts', { mode: 'structure', maxOutputTokens: 256 })).toEndWith(
    '7-10 export function serve()\n' + inside.join('\n'),
  );
  const names = Array.from({ length: 200 }, (_, at) => `dish${at}`).join(', ');
  write('src/long.ts', `export { ${names} } from './menu.js';\n${oven}`);
  const long = await ask('src/long.ts', { maxOutputTokens: 400 });
  expect(long).toContain('const step = () =>');
  expect(long).toContain('\nShort constants and re-exports are left out.\nRead all the functions');
  expect(await ask('src/menu.ts', { match: 'portion', mode: 'structure' })).toContain(
    '4 export const portions',
  );
  write('src/index.ts', `export * from './menu.js';\n${filler.join('\n').repeat(2)}\n`);
  expect(await ask('src/index.ts', { mode: 'structure' })).toEndWith(
    '\nre-exports * from ./menu.js',
  );
});

test('a folder names every other file that Git knows, and says when there is none', async () => {
  const { write, ask, git, repo } = inspected();
  write('src/oven.ts', 'export const heat = 1;\n');
  expect(await ask('src')).toStartWith(
    `src: 1 file, 1 line. All hold code, and Git knows no others here. ${whole}\n`,
  );
  // > Reading the text of all files passes over an empty file and over an image.
  write('src/empty.py', '');
  write('src/plate.png', '\0\0');
  write('src/old.md', '# Old\n');
  write('src/deep/a.md', '# Deep\n');
  git('add', '.');
  git('commit', '-qm', 'Add files');
  rmSync(`${repo}/src/old.md`);
  write('src/zest.md', '# New\n');
  expect(await ask('src')).toStartWith(
    'src: 1 file with code, 1 line. 4 other files: empty.py, plate.png, zest.md, deep/a.md. ',
  );
  // > With paths, the answer speaks only of those.
  expect(await ask('src', { paths: ['*.ts'] })).toStartWith('src: 1 file with code, 1 line. Their');
  for (let dish = 0; dish < 40; dish++) write(`src/dishes/dish-${dish}.md`, '# Dish\n');
  expect(await ask('src')).toMatch(/44 other files: empty\.py, .{200,300} and \d+ more\. Their/);
});

test('several files come back in one call, each with its own part', async () => {
  const { write, tool, repo, ask } = inspected();
  const signal = new AbortController().signal;
  const all = (input: object) => tool.invoke(input, { workspace: repo, signal }) as Promise<string>;
  write('src/oven.ts', oven);
  write('docs/menu.md', `# Menu\n\n## Soup\n\nHot.\n\n## Salad\n\n${'Green. '.repeat(900)}\n`);
  write('package.json', '{"name":"kitchen","files":["a"]}\n');
  write('odd:save.ts', 'export const odd = 1;\n');
  const file = [
    ...['src/oven.ts:cook', 'package.json', 'package.json:name', 'docs/menu.md#Soup'],
    ...['src/gone.ts:save', 'src/oven.ts:1-2,67', 'src/oven.ts?return to|dish'],
    ...['odd:save.ts', 'docs/menu.md:3-5', `${repo}/src/oven.ts:cook,Hot`],
  ];
  const answer = await all({ file });
  const parts = answer.split(/^=== /m).slice(1);
  const heads = [
    ...['src/oven.ts', 'package.json', 'package.json', 'docs/menu.md', 'src/gone.ts:save'],
    ...['src/oven.ts', 'src/oven.ts', 'src/oven.ts', 'odd:save.ts', 'docs/menu.md'],
    `${repo}/src/oven.ts`,
  ];
  expect(parts.map((part) => part.split('\n')[0]!)).toEqual(heads);
  const expected = [
    ...['139 | export const cook', '"files"', '"value":"kitchen"', 'Hot.', 'There is no file at'],
    ...['src/oven.ts:1-2\n1 | /** A stove. */', '67 |       return to + time;'],
    ...['67 >       return to + time;', 'export const odd', '## Soup', '139 | export const cook'],
  ];
  expected.forEach((text, at) => expect(parts[at]).toContain(text));
  expect(parts[3]).not.toContain('Green.');
  expect(await all({ files: file })).toBe(answer);
  expect(await all({ file: JSON.stringify(file) })).toBe(answer);
  expect(await ask('src/oven.ts:cook')).toBe(await ask('src/oven.ts', { names: ['cook'] }));
  // > An input for all of them holds for each that names no part of its own.
  const shared = await all({ file: ['src/oven.ts', 'docs/menu.md#Soup'], match: 'minutes' });
  expect(shared).toContain('5 >   async warm');
  expect(shared).toContain('"value":"## Soup');
  // > All of them share one size, and what a short answer leaves over goes to the next.
  for (let at = 0; at < 12; at++)
    write(`src/long${at}.ts`, `export function long${at}() {\n${'  stir();\n'.repeat(3_000)}}\n`);
  const long = Array.from({ length: 12 }, (_, at) => `src/long${at}.ts:long${at}`);
  expect((await all({ file: long })).length).toBeLessThan(42_000);
  expect((await all({ file: long, maxOutputTokens: 4_000 })).length).toBeLessThan(15_000);
  expect(await all({ file: long, cursor: '1.x' })).toContain('belongs to one file');
});

test('a search shows every line that matches, and the function around it while there is room', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  const found = await ask('src/oven.ts', { match: 'return (to|this)|cook' });
  expect(found).toBe(
    [
      'src/oven.ts: 139 lines. 3 lines match, marked with >.',
      ...['66-68 Stove.warm.step', '66 |     const step = () => {', '67 >       return to + time;'],
      ...[
        '68 |     };',
        '71-73 Stove.hot',
        '71 |   get hot() {',
        '72 >     return this.heat > 90;',
      ],
      ...['73 |   }', '139 cook', '139 > export const cook = (dish: string) => dish;'],
    ].join('\n'),
  );
  // > `\\|` is how grep writes an alternative, and a small letter also finds a capital one.
  expect(await ask('src/oven.ts', { match: 'return to\\|return this\\|cook' })).toBe(found);
  expect(await ask('src/oven.ts', { match: 'stove' })).toContain('2 > export class Stove');
  expect(await ask('src/oven.ts', { match: '(?-i)STOVE' })).toBe(
    'src/oven.ts: 139 lines. No line matches "(?-i)STOVE".',
  );
  // > A part with one of three words comes back as its line only.
  const several = await ask('src/oven.ts', { match: 'step|RETURN to|=>|heat > 90' });
  expect(several).toContain('66-68 Stove.warm.step\n66 >');
  expect(several).toContain('71-73 Stove.hot\n72 >');
  expect(await ask('src/oven.ts', { match: 'step(' })).toContain('searched as plain text');
  // > Without room for the functions all lines stay, and without room for them all numbers.
  const all = await ask('src/oven.ts', { match: 'count to' });
  expect(all.match(/^\d+ > /gm)).toHaveLength(120);
  const numbers = await ask('src/oven.ts', { match: 'count to', maxOutputTokens: 400 });
  expect(numbers).toContain('Too many to show their text.');
  expect(numbers).toContain('src/oven.ts: 6, 7, 8,');
  expect(await ask('src/oven.ts', { match: 'x', names: ['cook'] })).toContain('Leave out names');
});

test('a search reads documents, other text, data and folders too', async () => {
  const { write, ask } = inspected();
  write('docs/menu.md', '# Menu\n\n## Soup\n\nIt is hot.\nServe it.\n\n## Salad\n\nGreen.\n');
  expect(await ask('docs/menu.md', { match: 'hot' })).toBe(
    'docs/menu.md: 10 lines. 1 line matches, marked with >.\n3-6 Soup\n' +
      '3 | ## Soup\n4 | \n5 > It is hot.\n6 | Serve it.',
  );
  write('justfile', 'heat:\n    pan on\n    stir\n\nserve:\n    plate\n');
  expect(await ask('justfile?stir')).toBe(
    'justfile: 6 lines. 1 line matches, marked with >.\n1 | heat:\n2 |     pan on\n3 >     stir',
  );
  write('menu.toml', '[soup]\nname = "Leek"\nprice = 4\n');
  expect(await ask('menu.toml', { match: 'leek' })).toMatchObject({ totalMatches: 1 });
  expect(await ask('menu.toml', { match: '^name|^price' })).toContain('3 > price = 4');
  write('.env', 'PAN_KEY=pan-hot-secret\n');
  write('src/oven.ts', oven);
  const all = await ask('.', { match: 'pan|hot', maxOutputTokens: 2_000 });
  expect(all).toContain('docs/menu.md:3-6 Soup');
  expect(all).toContain('src/oven.ts:71-73 Stove.hot');
  expect(all).toContain('Not searched: 1 file that a program wrote or that may hold secrets.');
  expect(all).not.toContain('secret\n');
  expect(await ask('.', { match: 'pan', paths: ['src/**'] })).toContain('No line matches');
});

test('a search keeps its line numbers and its size in unusual files', async () => {
  const { write, ask, tool, repo } = inspected();
  write('windows.txt', 'salt\r\npepper\r\n');
  expect(await ask('windows.txt', { match: 'salt$' })).toContain('1 > salt\n2 | pepper');
  write('menu.md', '# Menu\n\nSoup.\n\n');
  expect(await ask('menu.md', { match: '^$' })).toBe(
    'menu.md: 4 lines. 2 lines match, marked with >.\n1-3 Menu\n1 | # Menu\n2 > \n3 | Soup.\n4 Menu\n4 > ',
  );
  write('empty.txt', '');
  expect(await ask('empty.txt', { match: 'x*' })).toBe('empty.txt is empty.');
  write('test.sh', 'a || b\necho c\n');
  expect(await ask('test.sh', { match: 'a \\|\\| b' })).toContain('1 line matches');
  write('long.txt', `top\n${'  salt\n'.repeat(200_000)}`);
  const long = await ask('long.txt', { match: 'salt' });
  expect(long).toContain('200,000 lines match.\nToo many');
  expect(long).toMatch(/: 2, 3, 4, .*, \d+ and \d+ more$/);
  expect(long.length).toBeLessThan(9_000);
  // > `paths` chooses files in a folder, also beside a pattern of its own.
  write('src/a.py', 'salt = 1\n');
  write('src/b.ts', 'export const salt = 1;\n');
  expect(await ask('src?salt', { paths: ['*.py'] })).not.toContain('b.ts');
  const both = await tool.invoke(
    { file: ['src?salt', 'menu.md'], paths: ['*.py'] },
    { workspace: repo, signal: new AbortController().signal },
  );
  expect(both).not.toContain('b.ts');
  expect(await ask('src/a.py:salt', { names: ['pepper'] })).toContain('Leave out names');
  expect(await ask('menu.md', { match: 'soup', mode: 'select' })).toContain('Leave out mode');
  const parts = Array.from({ length: 49 }, (_, at) => at + 1).join(',');
  expect(await ask(`src/a.py:${parts}`)).toContain('up to 48 parts');
  // > A path that does not exist keeps its diagnosis, and no other part of the file is searched.
  write('menu.json', '{"soup":{"name":"Leek"},"salad":{"name":"Green"}}\n');
  expect(await ask('menu.json', { match: 'gre|x', paths: ['soup'] })).toMatchObject({
    totalMatches: 0,
  });
  // > The folder itself can be the one that holds secrets.
  write('.aws/credentials', 'pan = hot\n');
  expect(await ask('.aws', { match: 'pan' })).not.toContain('hot');
  expect(await ask('.aws', { question: 'Which pan?' })).toContain('Not searched: 1 file');
  write('.aws/oven.ts', 'export const secretHeat = () => 180;\n');
  for (const part of [{}, { mode: 'structure', match: 'heat' }])
    expect(JSON.stringify(await ask('.aws', part))).not.toContain('secretHeat');
});

test('a question returns the parts of the named files that fit it', async () => {
  const { write, ask, tool, repo } = inspected();
  write('src/oven.ts', oven);
  write('src/waiter.ts', 'export function bill(guest: string) {\n  return `${guest} pays`;\n}\n');
  write('docs/menu.md', '# Menu\n\n## Soup\n\nIt is hot.\n\n## Paying\n\nA guest pays the bill.\n');
  const signal = new AbortController().signal;
  const answer = await tool.invoke(
    { file: ['src', 'docs/menu.md'], question: 'How does a guest pay the bill?' },
    { workspace: repo, signal },
  );
  expect(answer).toContain('src/waiter.ts:1-3 bill\n1 | export function bill');
  expect(answer).toContain('docs/menu.md:7-9 Paying');
  expect(answer).not.toContain('stir slowly');
  // > One question can hold a topic for each file, and the weaker one still gives its best part.
  const both = await tool.invoke(
    { file: ['src/oven.ts', 'src/waiter.ts'], question: 'guest pays the bill, get hot' },
    { workspace: repo, signal },
  );
  expect(both).toContain('src/waiter.ts:1-3 bill\n1 |');
  expect(both).toContain('71 |   get hot()');
  // > A class does not repeat the functions that the answer already holds.
  const stove = await ask('src/oven.ts', { question: 'Is the stove hot?' });
  expect(stove.match(/^71 \|/gm)).toHaveLength(1);
  expect(await ask('docs/menu.md', { question: 'xylophone' })).toContain('no function or section');
  // > A file that names its own part gives that part, and one that is missing does not stop the others.
  const mixed = await tool.invoke(
    { file: ['src/oven.ts?return to', 'docs/menu.md', 'gone.md'], question: 'Who pays the bill?' },
    { workspace: repo, signal },
  );
  expect(mixed).toContain('=== src/oven.ts\n');
  expect(mixed).toContain('67 >       return to + time;');
  expect(mixed).toContain('docs/menu.md:7-9 Paying');
  expect(mixed).toContain('There is no file at gone.md.');
  const unused = await ask('docs/menu.md#Soup', { question: 'hot' });
  expect(unused).toContain('"value":"## Soup');
  expect(unused).toContain('so the question was not used');
  expect(await ask('src', { question: 'hot', mode: 'select' })).toContain('Leave out mode');
});

test('a command over several files gets one line with the call that does the same', () => {
  const { write, repo } = inspected();
  for (const name of ['justfile', 'src/a.py', 'docs/b.md']) write(name, 'salt\n');
  write('record.jsonl', '{"tools":[{"name":"mcp__pantry__file_inspect"}]}\n');
  const after = (command: string, session_id: string) =>
    readHint(
      JSON.stringify({
        ...{ cwd: repo, session_id, transcript_path: `${repo}/record.jsonl` },
        ...{ tool_name: 'Bash', tool_input: { command } },
      }),
      { marks: repo },
    );
  const command = `cd src && grep -nE "salt\\|pepper" a.py; cd .. && sed -n '1,5p' justfile | head -20; cat docs/b.md 2>/dev/null`;
  expect(after(command, 'one')).toContain(
    '{"file":["src/a.py?salt|pepper","justfile:1-5","docs/b.md"]}',
  );
  expect(after(command, 'one')).toBeUndefined();
  expect(after('ls && grep -n salt justfile', 'four')).toContain('{"file":["justfile?salt"]}');
  expect(after('wc -l docs/b.md src/a.py', 'five')).toContain(
    '{"file":["docs/b.md","src/a.py"],"question":',
  );
  expect(after('grep -n "^(salt)\\|pepper" justfile', 'eight')).toContain(
    '{"file":["justfile?^\\\\(salt\\\\)|pepper"]}',
  );
  expect(after('grep -n "\\(salt\\)\\?" justfile', 'nine')).toContain(
    '{"file":["justfile?(salt)?"]}',
  );
  for (const other of [
    ...['grep -rn salt src', 'cat justfile > docs/b.md', 'git add justfile src/a.py'],
    ...['echo "cat justfile src/a.py"', 'cat gone.md justfile'],
  ])
    expect(after(other, 'two')).toBeUndefined();
  for (const other of [
    ...['wc -l docs/b.md src/a.py > counts', 'grep salt justfile >docs/b.md'],
    "cat > run.sh <<'EOF'\ngrep -n salt justfile\nEOF",
  ])
    expect(after(other, 'six')).toBeUndefined();
  // > The tool reads paths from the folder of the project, and the command ran in another one.
  const below = { cwd: `${repo}/src`, session_id: 'seven', tool_name: 'Bash' };
  const input = { ...below, tool_input: { command: 'grep -n salt a.py' } };
  expect(readHint(JSON.stringify(input), { marks: repo, workspace: repo })).toContain(
    '{"file":["src/a.py?salt"]}',
  );
  write('record.jsonl', '{"type":"tool_use","id":"t1","name":"mcp__pantry__file_inspect"}\n');
  expect(after(command, 'three')).toBeUndefined();
});

test('a folder says when a language has no parser', async () => {
  const { write, ask } = inspected();
  write('src/a.lua', 'local function cook(dish)\n  return dish\nend\n');
  write('src/b.ts', 'export const heat = 1;\n');
  const guess = '1 file had no parser and may declare more.';
  expect(await ask('src')).toContain(guess);
  for (let file = 0; file < 60; file++)
    write(`src/pan${file}.ts`, `export function pan${file}() {}\nexport const size${file} = 1;\n`);
  const short = await ask('src', { maxOutputTokens: 700 });
  expect(short).toContain('Only names are shown.');
  expect(short).toContain(guess);
});

test('every export of a file is listed, also a default one and one with another name', async () => {
  const { write, ask } = inspected();
  write(
    'src/oven.ts',
    'const warm = 1;\nconst step = 2;\nexport { warm as heat };\nexport default { warm };\n',
  );
  write('src/pan.js', 'export default fry;\nfunction fry() {}\n');
  const folder = await ask('src');
  expect(folder).toContain(
    'oven.ts 4 lines\n  short constants warm 1, default 4; 1 not exported\n  exports warm as heat\n',
  );
  expect(folder).toContain('pan.js 2 lines\n  functions fry() 2\n  exports fry as default');
});

test('the file may have the names that other tools give it', async () => {
  const { write, repo } = inspected();
  write('src/oven.ts', oven);
  const tool = answering(createFileInspectTool({ node: Bun.which('node')! }));
  const at = { workspace: repo, signal: new AbortController().signal };
  for (const name of ['file', 'file_path', 'path'])
    expect(await tool.invoke({ [name]: 'src/oven.ts', names: ['cook'] }, at)).toBe(
      'src/oven.ts:139 cook\n139 | export const cook = (dish: string) => dish;',
    );
  expect(tool.invoke({ names: ['cook'] }, at)).rejects.toThrow('file');
});

test('a large folder gives up details in steps, and says which', async () => {
  const { write, ask } = inspected();
  for (let file = 0; file < 40; file++) {
    const methods = Array.from({ length: 12 }, (_, at) => `  method${at}() {}`).join('\n');
    write(
      `src/part${file % 4}/file${file}.ts`,
      `export class Part${file} {\n${methods}\n}\nexport const longNameOfAPortion${file} = ${file};\n`,
    );
  }
  write('src/part.test.ts', "test('x', () => {});\n");
  const tokens = (maxOutputTokens: number) => ask('src', { maxOutputTokens });
  expect(await tokens(4_000)).toContain(whole);
  const smaller = await tokens(2_900);
  expect(smaller).toContain('Short constants and re-exports are left out.');
  expect(smaller).toContain('method11 13');
  expect(await tokens(1_200)).toContain('Methods are left out.');
  expect(await tokens(1_200)).toContain('1 file with tests left out.');
  expect(await tokens(600)).toContain('Only names are shown.');
  expect(await tokens(256)).toContain('part0: 10 files, 150 lines');
});

test('a folder names the parameters of what other files can call', async () => {
  const { write, ask } = inspected();
  write(
    'src/order.ts',
    `export function place({ dish, table = 1, note: text }: Order, ...extras: string[]): void {}
export const pay = async (bill: Bill, tip?: number) => bill;
export class Till {
  constructor(private readonly drawer: Drawer) {}
  open(this: Till, key: string, at = new Date(), rates: Map<string, number> = new Map()) {}
  private count(coins: number) {}
}
function hidden(secret: string) {}
export function many(firstCourse: string, secondCourse: string, thirdCourse: string, fourthCourse: string, fifthCourse: string, sixthCourse: string) {}
`,
  );
  write(
    'src/kitchen.py',
    'class Kitchen:\n    def cook(self, dish, *extras, heat=3, **notes):\n        pass\n\n    def wash(self, /, pan, *, hot=True):\n        pass\n',
  );
  const folder = await ask('src');
  expect(folder).toContain(signed);
  expect(folder).toContain(
    'kitchen.py 6 lines\n  class Kitchen 1-6: cook(dish, *extras, heat, **notes) 2, wash(pan, hot) 5\n',
  );
  expect(folder).toContain(
    '  class Till 3-7: constructor(drawer) 4, open(key, at, rates) 5; private count 6\n' +
      '  functions place({ dish, table, note }, ...extras) 1, pay(bill, tip?) 2, ' +
      'many(firstCourse, secondCourse, thirdCourse, fourthCourse, …) 9\n' +
      '  not exported: hidden 8',
  );
  // > Where the parameters do not fit, the list is the one without them.
  for (let file = 0; file < 30; file++)
    write(
      `src/menu/dish${file}.ts`,
      `export function plate${file}(firstCourse: string, secondCourse: string, thirdCourse: string) {}\n`,
    );
  const smaller = await ask('src/menu', { maxOutputTokens: 500 });
  expect(smaller).not.toContain(signed);
  expect(smaller).toContain('dish0.ts 1 line\n  functions plate0 1\n');
  expect(await ask('src/menu')).toContain(
    'functions plate0(firstCourse, secondCourse, thirdCourse) 1',
  );
  // > A long declaration comes cut, and only its complete parameters are named.
  const signature =
    'export async function create( pan: Pan, { dish, size }: Order, done: (pan: Pan) => void = (...';
  const block = { name: 'create', path: 'create', kind: 'function' as const, start: 1, end: 9 };
  expect(parametersOf({ ...block, signature, bases: [] }, false)).toBe('(pan, { dish, size }, …)');
});

test('a script without an extension is read by the language in its first line', async () => {
  const { write, ask } = inspected();
  write('bin/serve', `#!/usr/bin/env bash\nserve() {\n${'  echo soup\n'.repeat(500)}}\nserve\n`);
  const outline = await ask('bin/serve', { mode: 'structure' });
  expect(outline).toContain('Read by its lines, without a parser.');
  expect(outline).toContain('\n2-503 serve()');
  write('bin/notes', 'soup\n'.repeat(1_000));
  expect(await ask('bin/notes')).toStartWith('bin/notes: 1,000 lines, 5,000 characters.\n1 | soup');
});

test('inputs for data are refused for code, and those for code are refused for data', async () => {
  const { write, ask } = inspected();
  write('src/oven.ts', oven);
  expect(await ask('src/oven.ts', { paths: ['Stove'], mode: 'select' })).toBe(
    'paths, mode select apply only to data and Markdown. Code takes names, around, lines and match.',
  );
  expect(await ask('src', { section: 'x' })).toContain('A folder takes match and paths.');
  write('menu.json', '{"soup": 1}');
  expect(await ask('menu.json', { names: ['soup'] })).toBe(
    'names and around apply only to code. Use paths here.',
  );
});

test('a function may be called like a statement of another language', async () => {
  const { write, ask } = inspected();
  write(
    'src/pan.rs',
    'impl Pan {\n    pub fn new(size: u8) -> Pan {\n        Pan { size }\n    }\n}\n',
  );
  write('src/pan.rb', 'def delete(dish)\n  dish\nend\n');
  write('src/run.sh', 'sudo() {\n  command sudo "$@"\n}\necho () \n');
  write(
    'src/Pan.java',
    'class Pan {\n  int heat(int to) {\n    return to;\n  }\n  } else if (hot) {\n}\n',
  );
  write(
    'src/pan.go',
    'func fry() {\n\tdefinitions := load()\n\tfunctions.add(1)\n\tmodel := 2\n}\n',
  );
  write(
    'src/Pot.java',
    'class Pot {\n  void boil() {\n    classes.add(x);\n    assert isHot(x);\n  }\n}\n',
  );
  const answer = await ask('src');
  expect(answer).toContain('pan.go 5 lines\n  functions fry 1-5\n');
  expect(answer).toContain('class Pot 1-6: boil 2\n');
  expect(answer).toContain('class Pan 1-5: new 2');
  expect(answer).toContain('functions delete 1');
  expect(answer).toContain('functions sudo 1');
  expect(answer).toContain('class Pan 1-6: heat 2');
  expect(answer).not.toContain(' if ');
});

test('broken code and languages without a parser are outlined by their lines', async () => {
  const { write, ask } = inspected();
  write('lib/a.lua', 'local function cook(dish)\n  return dish\nend\n');
  write('lib/b.scala', 'case class Dish(name: String) {\n  def serve() = name\n}\n');
  write('lib/c.go', 'func (o *Oven) Heat(to int) error {\n\treturn nil\n}\n');
  write('lib/d.java', 'public class Oven {\n  public int heat(int to) {\n    return to;\n  }\n}\n');
  expect(await ask('lib')).toContain(
    'a.lua 3 lines\n  functions cook 1-3\nb.scala 3 lines\n  class Dish 1-3: serve 2\n' +
      'c.go 3 lines\n  functions Heat 1-3\nd.java 5 lines\n  class Oven 1-5: heat 2',
  );
  write(
    'src/broken.ts',
    `export function heat() {\n${filler.join('\n')}\n}\nfunction cool( {{{\n${filler.join('\n')}\n`,
  );
  expect(await ask('src/broken.ts')).toContain('export function heat()');
});
