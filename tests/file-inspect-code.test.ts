/** Code and folders in `file_inspect`. The cases of LTCook's outline and of its `location` are here too. */
import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readCode } from '../src/code/code.js';
import { outlineOf } from '../src/code/outline.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { cleanKitchens, kitchen } from './kitchen.js';

afterEach(cleanKitchens);

function inspected() {
  const place = kitchen({ gh: false });
  const tool = createFileInspectTool({ run: place.run, node: Bun.which('node')! });
  return {
    ...place,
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
  const found = await ask('src/oven.ts', { match: 'HOT' });
  expect(found).toContain('2-74 export class Stove');
  expect(found).not.toContain('cook');
  expect(await ask('src/oven.ts', { match: 'soup' })).toContain('Nothing it declares contains');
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

test('text whose name tells no language is read by its lines, and takes no parts of code', async () => {
  const { write, ask } = inspected();
  write('notes', 'salt\n'.repeat(9_000));
  const parts = [{ names: ['salt'] }, { around: 40 }, { match: 'pepper' }, { mode: 'structure' }];
  for (const part of parts) {
    expect(await ask('notes', part)).toBe(
      'notes has no known format or language, so names, around, match and structure do not apply. Read it with `lines`. When it is JSON, JSONL, YAML, TOML, XML, CSV or Markdown, give options.format.',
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
      `${whole}\n` +
      'nested/lamp.py 3 lines\n  class Lamp (Base) 1-3: glow 2\n' +
      'oven.test.ts 1 line\n  1 test\n' +
      'oven.ts 139 lines\n  class Stove (Base, Hot) 2-74: warm 5, hot 71\n  functions cook 139\n  types Hot 76-78',
  );
  expect(await ask('src', { paths: ['**/*.py'] })).toStartWith('src: 1 file with code, 3 lines.');
  expect(await ask('src', { paths: ['!nested'], match: 'lamp' })).toBe(
    'Nothing that src declares contains "lamp".',
  );
  expect(await ask('src', { match: 'lamp' })).toContain('nested/lamp.py:1-3 class Lamp(Base)');
  expect(await ask('src', { names: ['cook'] })).toContain('src is a folder. Name a file');

  // > A folder outside of any repository works too.
  mkdirSync(at('loose'));
  writeFileSync(at('loose/a.ts'), 'export function loose() {}\n');
  expect(await ask(at('loose'))).toContain('a.ts 1 line\n  functions loose 1');
  expect(await ask(at('bin'))).toContain('none holds code');
  mkdirSync(at('loose/kept/vendor'), { recursive: true });
  writeFileSync(at('loose/kept/vendor/lib.ts'), 'export function grill() {}\n');
  expect(await ask(at('loose/kept'))).toContain(
    'has 1 text file, and none holds code that a person wrote',
  );
  expect(await ask(at('loose/kept/vendor'))).toContain('functions grill 1');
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
    'pot.ts 12 lines\n  class Lid 1 (not exported)\n  class Pot 2-7: stir 6; private seal 4, drain 5\n' +
      '  functions rinse 9, dry 10\n  exports dry as default\n  not exported: scrub 8\nrun.cjs 2 lines\n  functions start 1',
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
  expect(folder).toContain(`menu.ts 130 lines\n  functions serve 7-10\n  ${inside.join('\n  ')}`);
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
  expect(await ask('src/menu.ts', { match: 'portion' })).toContain('4 export const portions');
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
  expect(folder).toContain('pan.js 2 lines\n  functions fry 2\n  exports fry as default');
});

test('the file may have the names that other tools give it', async () => {
  const { write, repo } = inspected();
  write('src/oven.ts', oven);
  const tool = createFileInspectTool({ node: Bun.which('node')! });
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
