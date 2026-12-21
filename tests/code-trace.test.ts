import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readCode } from '../src/code/code.js';
import { CodeReader } from '../src/code/sources.js';
import { createColgrep } from '../src/code-trace/colgrep.js';
import { searchHint } from '../src/code-trace/hint.js';
import { whatRan } from '../src/tools/ran.js';
import { KeywordIndex } from '../src/code/keywords.js';
import { piecesOf, piecesOfCode } from '../src/code/pieces.js';
import { Places } from '../src/code-trace/places.js';
import { createCodeTraceTool } from '../src/code-trace/tool.js';
import type { Run } from '../src/place/run.js';
import { cleanKitchens, kitchen } from './kitchen.js';
import { answering } from './answering.js';

afterEach(cleanKitchens);

/** A kitchen whose ColGREP is a stand-in, or is missing. */
function traced({ colgrep = true, patience = 30, card = false } = {}) {
  const place = kitchen({ gh: colgrep });
  if (colgrep)
    place.script(
      'bin/colgrep',
      `exec node '${path.join(import.meta.dir, 'fake-colgrep.mjs')}' "$@"`,
    );
  if (colgrep) place.script('bin/nvidia-smi', card ? 'echo "GPU 0: Oven"' : 'exit 9');
  const cache = place.at('cache');
  const tool = answering(
    createCodeTraceTool(place.run, createColgrep(place.run, { cache, patience })),
  );
  const home = path.join(cache, 'ltcook-pantry/code-trace/colgrep');
  return {
    ...place,
    home: (file: string) => path.join(home, file),
    log: () => readFileSync(path.join(home, 'log'), 'utf8').trim().split('\n'),
    stored: () => path.join(cache, 'ltcook-pantry/code-trace/pieces'),
    ask: (input: object) =>
      tool.invoke(input, {
        workspace: place.repo,
        signal: new AbortController().signal,
      }) as Promise<string>,
  };
}

const part = (answer: string, title: string) =>
  answer.split('\n').slice(answer.split('\n').findIndex((line) => line.startsWith(title)));

/** What the stand-in for ColGREP notes when it indexes on the processor. */
const init = (added: number) =>
  `init sessions=${process.platform === 'darwin' ? 1 : 4} added=${added}`;

/** The places of one list of the answer to a question. */
const listed = (answer: string, title: string) => {
  const lines = part(answer, title).slice(1);
  return lines.slice(
    0,
    lines.findIndex((line) => !line.startsWith('  ')),
  );
};

// == Names

test('a call is followed through an alias, an import and a re-export to the code', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'entry.ts',
    "import { exported as aliased } from './barrel.js';\nexport const start = () => aliased();\n",
  );
  write('barrel.ts', "export { implementation as exported } from './target.js';\n");
  write('target.ts', 'export function implementation() {\n  return 17;\n}\n');

  const answer = await ask({ names: ['implementation'] });
  expect(answer).toContain('defined in\n  target.ts:1-3 | export function implementation()\n');
  expect(answer).toContain('called by\n  entry.ts: start\n    2 as aliased: export const start');
  expect(answer).toContain('target.ts:1-3 implementation\n1 | export function implementation() {');
  expect(await ask({ names: ['start'], to: 'implementation', code: 'none' })).toEndWith(
    'How start reaches implementation:\n  start entry.ts:2 calls implementation in line 2\n' +
      '  implementation target.ts:1',
  );
});

test('what an earlier question found is used only while no file has changed', async () => {
  const { write, ask, at } = traced({ colgrep: false });
  write('oven.ts', 'export function heat() {\n  return 180;\n}\n');
  write('menu.ts', "import { heat } from './oven.js';\nexport const pie = () => heat();\n");
  const first = await ask({ names: ['heat'] });
  expect(first).toContain('menu.ts: pie');
  expect(await ask({ names: ['heat'] })).toBe(first);

  // > The same length, so that only the content tells that the file is another one.
  write('menu.ts', "import { heat } from './oven.js';\nexport const tea = () => heat();\n");
  const changed = await ask({ names: ['heat'] });
  expect(changed).toContain('menu.ts: tea');
  expect(changed).not.toContain('pie');
  write('soup.ts', "import { heat } from './oven.js';\nexport const soup = () => heat();\n");
  expect(await ask({ names: ['heat'] })).toContain('soup.ts: soup');
  rmSync(at('menu/menu.ts'));
  const deleted = await ask({ names: ['heat'] });
  expect(deleted).toContain('soup.ts: soup');
  expect(deleted).not.toContain('menu.ts');
});

test('what is kept for the next question has a limit', () => {
  const places = new Places([{ file: 'menu.md', text: 'pie\n' }], new CodeReader(), 'kitchen');
  for (let dish = 0; dish < 500; dish++) places.find(`dish${dish}`);
  expect(places.isFull).toBe(false);
  places.find('pie');
  expect(places.isFull).toBe(true);
});

test('a shadowed name is no caller, and an ambiguous one keeps its question mark', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'caller.ts',
    'export function caller() {\n  return execute() + 1;\n}\nfunction execute() {\n  return 17;\n}\n',
  );
  write(
    'shadowed.ts',
    "import { execute } from './target.js';\nexport function shadowed(execute: () => number) {\n  return execute() + 1;\n}\n",
  );
  write('target.ts', 'export function execute() {\n  return 1;\n}\n');
  write('dish.ts', 'export const cook = (dish: any) => dish.serve();\n');
  write('plate.ts', 'export class Plate {\n  serve() {\n    return 1;\n  }\n}\n');

  const answer = await ask({ names: ['execute'], code: 'none' });
  expect(answer).toContain(
    '  (1) caller.ts:4-6 | function execute()\n  (2) target.ts:1-3 | export function execute()\n' +
      'called by\n  caller.ts: caller\n    2: return',
  );
  expect(answer).not.toContain('shadowed 3');
  expect(answer).toContain('of something else with this name: shadowed.ts:2-3');
  expect(await ask({ names: ['Plate.serve'], code: 'none' })).toContain(
    'may be called by\n  dish.ts: cook\n    1: export const cook',
  );
});

test('imports of a package of the same repository and of an alias are followed', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('packages/oven/index.ts', 'export function heat() {}\n');
  const exported = { types: './index.ts', default: './dist/index.js' };
  write('packages/oven/package.json', JSON.stringify({ name: '@menu/oven', exports: exported }));
  write('packages/plate/src/index.ts', "export { heat } from '@menu/oven';\n");
  write('packages/plate/package.json', '{"name": "plate", "main": "dist/index.js"}');
  write('app/cook.ts', "import { heat } from '@menu/oven';\nexport const cook = () => heat();\n");
  write('app/serve.ts', "import { heat } from 'plate';\nexport const serve = () => heat();\n");
  write('app/eat.ts', "import { heat } from '$oven/index';\nexport const eat = () => heat();\n");
  write('app/far.ts', "import { heat } from 'somewhere';\nexport const far = () => heat();\n");
  write(
    'app/tsconfig.json',
    '{\n  // Where the oven is.\n  "compilerOptions": { "paths": { "$oven/*": ["../packages/oven/*"], } },\n}\n',
  );
  const answer = await ask({ names: ['heat'], code: 'none' });
  for (const name of ['cook', 'eat', 'serve'])
    expect(answer).toContain(`  app/${name}.ts: ${name}\n    2: export`);
  expect(answer).toContain('imported in 4 files');
  expect(answer).toContain('of something else with this name: app/far.ts:1-2');
});

test('calls through an interface, an unknown object and a pattern count', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('oven.ts', 'export interface Oven {\n  heat(to: number): void;\n}\n');
  write(
    'gas.ts',
    `import type { Oven } from './oven.js';
export class GasOven implements Oven {
  constructor(readonly name: string) {}
  heat(to: number) {}
}
export function kitchen() {
  return { heat: 1, ring() {} };
}
`,
  );
  write(
    'cook.ts',
    `import { GasOven, kitchen } from './gas.js';
import type { Oven } from './oven.js';
export function bake(oven: Oven) {
  oven.heat(200);
}
export function serve(tray: any) {
  const warm = tray.open();
  warm.heat(60);
  const { ring } = kitchen();
  ring();
}
export const build = () => new GasOven('old');
`,
  );
  write('list.ts', 'export const all = (heats: Set<string>) => heats.add("a");\n');
  const heat = await ask({ names: ['GasOven.heat'], steps: 2, code: 'none' });
  expect(heat).toContain(
    'up to 2 steps\n  bake? cook.ts:4 (nothing here calls it)\n  serve? cook.ts:8 (nothing',
  );
  const made = await ask({ names: ['GasOven.constructor'], code: 'none' });
  expect(made).toContain('called by\n  cook.ts: build\n    12 as GasOven: ');
  const ring = await ask({ names: ['kitchen.ring'], code: 'none' });
  expect(ring).toContain('cook.ts: serve\n    10: ring();');
  expect(ring).not.toContain('?');
});

test('a tracked file counts although an ignore rule names it, and a new file too', async () => {
  const { write, git, ask } = traced({ colgrep: false });
  write('soup.ts', 'export function stir() {}\n');
  write('kept.ts', "import { stir } from './soup.js';\nexport const keep = () => stir();\n");
  git('add', '.');
  write('.gitignore', 'kept.ts\nleft.ts\n');
  write('left.ts', "import { stir } from './soup.js';\nstir();\n");
  write('new [1].ts', "import { stir } from './soup.js';\nexport const add = () => stir();\n");
  const answer = await ask({ names: ['stir'], code: 'none' });
  expect(answer).toContain(
    'kept.ts: keep\n    2: export const keep = () => stir();\n  new [1].ts: add\n',
  );
  expect(answer).not.toContain('left.ts');
});

test('a variable, a method and a word do not count as the function of that name', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'menu.ts',
    `export function plan() {}
export function week() {
  const plan = () => 'soup';
  return { plan: plan(), day() {} };
}
export class Cook {
  plan() {
    const plan = 1;
    return plan;
  }
}
`,
  );
  write('shop.ts', 'export const buy = (list: { plan: string }) => list.plan;\n');
  const answer = await ask({ names: ['menu.plan'], code: 'none' });
  expect(answer).not.toContain('called by');
  expect(answer).not.toContain('used');
});

test('Python calls are followed through modules, classes, bases and variables', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/kitchen/__init__.py', 'from .oven import Oven as Stove\n');
  write(
    'src/kitchen/oven.py',
    'class Base:\n    def heat(self, to: int) -> None:\n        self.check()\n\n' +
      '    def check(self) -> None: ...\n\n\nclass Oven(Base):\n    def bake(self):\n        self.heat(200)\n',
  );
  write(
    'src/kitchen/menu.py',
    'from kitchen import Stove\nfrom . import oven\n\n\ndef serve(stove: Stove) -> None:\n    stove.bake()\n\n\n' +
      'def lunch():\n    own = oven.Oven()\n    own.heat(100)\n',
  );
  write(
    'tests/test_menu.py',
    'from kitchen.menu import lunch\n\n\ndef test_lunch():\n    lunch()\n',
  );

  const heat = await ask({ names: ['Base.heat'] });
  expect(heat).toContain('src/kitchen/oven.py: Oven.bake\n    10: self.heat(200)');
  expect(heat).toContain('src/kitchen/menu.py: lunch\n    11: own.heat(100)');
  expect(heat).toContain('calls: Base.check src/kitchen/oven.py:5');
  const tree = await ask({ names: ['Oven.bake'], steps: 2, code: 'none' });
  expect(tree).toContain('called or used by, up to 2 steps\n  serve src/kitchen/menu.py:6');
  expect(await ask({ names: ['lunch'], code: 'none' })).toContain(
    'tests\n  tests/test_menu.py: test_lunch 5\nimported in 1 file: tests/test_menu.py',
  );
});

test('a path shows which files import it, and what it imports', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/kitchen/__init__.py', '');
  write('src/kitchen/oven.py', 'from .gas import light\n\n\ndef heat(): ...\n');
  write('src/kitchen/gas.py', 'def light(): ...\n');
  write('src/menu.py', 'from kitchen import oven\nfrom kitchen.oven import heat\n');
  write('tests/test_oven.py', 'import kitchen.oven\n');
  write('docs/oven.md', 'See `src/kitchen/oven.py`.\n');
  const answer = await ask({ names: ['src/kitchen/oven.py'] });
  expect(answer).toBe(
    'src/kitchen/oven.py is a file of 4 lines. file_inspect shows what it declares.\n' +
      'imported by\n  src/menu.py:1-2 oven, heat\n' +
      'imported by tests\n  tests/test_oven.py:1 the module\n' +
      'imports from this repository\n  src/kitchen/gas.py light\n\n' +
      'src/kitchen/oven.py: 1 line in 1 file.\n' +
      'paths, 1 line\n  docs/oven.md:1: See `src/kitchen/oven.py`.',
  );
  expect(await ask({ names: ['oven.py'] })).toStartWith('src/kitchen/oven.py is a file');
  expect(await ask({ names: ['menu.py'], paths: ['lib'] })).toContain('No import of it was found.');
});

test('steps reach the place where a flow starts, also through a method of the same name', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('store.py', 'def save(order): ...\n\n\ndef check(order): ...\n');
  write(
    'manager.py',
    'import store\n\n\nclass Manager:\n    def save(self, order):\n        store.check(order)\n        store.save(order)\n',
  );
  write(
    'cli.py',
    'def command(manager):\n    manager.save(1)\n\n\ndef other(manager):\n    command(manager)\n',
  );
  write('run.sh', 'save now\n');
  const up = await ask({ names: ['store.save'], steps: 8, code: 'none' });
  expect(up).toContain(
    'called or used by, up to 8 steps\n  Manager.save manager.py:7\n    command? cli.py:2\n' +
      '      other cli.py:6 (nothing here calls it)\n',
  );
  expect(up).not.toContain('run.sh: ');
  const down = await ask({ names: ['other'], follow: 'calls', steps: 3, code: 'none' });
  expect(down).toContain(
    'calls, up to 3 steps\n  command cli.py:1\n    Manager.save? manager.py:5\n' +
      '      check store.py:4\n      save store.py:1',
  );
});

/** A soup whose `season` two callers reach, one of them only through another function. */
function soupWithTests(write: (file: string, text: string) => void): void {
  write(
    'src/soup.py',
    'def season(pot): ...\n\n\ndef cook(pot):\n    season(pot)\n\n\ndef serve(pot):\n    cook(pot)\n\n\n' +
      'def open_day(pot):\n    serve(pot)\n\n\ndef open_week(pot):\n    open_day(pot)\n\n\ndef rest(pot): ...\n',
  );
  write(
    'tests/test_soup.py',
    'from src.soup import cook, open_day, open_week, season, serve\n\n\n' +
      'def test_season():\n    season(1)\n    cook(1)\n\n\ndef test_cook():\n    cook(1)\n\n\n' +
      'def test_serve():\n    serve(1)\n\n\ndef ready():\n    cook(2)\n\n\ndef test_ready():\n    ready()\n\n\n' +
      'def test_day():\n    open_day(1)\n\n\ndef test_week():\n    open_week(1)\n',
  );
}

test('tests that reach a function through its callers come with their route, and far ones are counted', async () => {
  const { write, ask } = traced({ colgrep: false });
  soupWithTests(write);
  const answer = await ask({ names: ['season'], code: 'none' });
  // > `test_season` calls both, and stands only among the tests that call the function itself.
  expect(answer).toContain(
    'tests\n  tests/test_soup.py: test_season 5\n' +
      'tests of its callers. Each runs it only if that caller gets to it. Other tests may run it through a command, a fixture or a framework, which is not seen here, so search for those too.\n' +
      '  through cook: tests/test_soup.py: test_cook\n' +
      '  through cook < serve: tests/test_soup.py: test_serve\n' +
      '  through cook < ready: tests/test_soup.py: test_ready\n' +
      '  2 tests further away. Most do not run it.\n',
  );
  expect(await ask({ names: ['season'], code: 'none', limit: 1 })).toContain(
    '  through cook: tests/test_soup.py: test_cook\n  and 2 tests on 2 more routes\n  2 tests further',
  );
});

test('a route says which definition it starts from, and long lists of tests and routes are counted', async () => {
  const { write, ask } = traced({ colgrep: false });
  const all = (count: number) => Array.from({ length: count }, (_, at) => at);
  for (const meal of ['soup', 'cake'])
    write(`src/${meal}.py`, `def heat(): ...\n\n\ndef make_${meal}():\n    heat()\n`);
  write(
    'tests/test_meals.py',
    'from src.soup import make_soup\nfrom src.cake import make_cake\n\n\ndef test_cake():\n    make_cake()\n\n\n' +
      all(13)
        .map((at) => `def test_soup_${at}():\n    make_soup()\n`)
        .join('\n\n'),
  );
  const two = await ask({ names: ['heat'], code: 'none' });
  expect(two).toContain('(2) src/soup.py');
  expect(two).toContain('  through make_cake: tests/test_meals.py: test_cake\n');
  expect(two).toContain('  through make_soup (2): 13 tests in tests/test_meals.py');
  // > The filter goes by the line of the test that calls a caller.
  const one = await ask({ names: ['heat'], code: 'none', lines: ['make_cake|heat'] });
  expect(one).toContain('test_cake');
  expect(one).not.toContain('make_soup (2)');

  write(
    'src/oven.py',
    'def warm(): ...\n\n\n' +
      all(14)
        .map((at) => `def step_${at}():\n    warm()\n`)
        .join('\n\n'),
  );
  write(
    'tests/test_oven.py',
    'from src.oven import *\n\n\n' +
      all(14)
        .map((at) => `def test_${at}():\n    step_${at}()\n`)
        .join('\n\n'),
  );
  const many = await ask({ names: ['warm'], code: 'none' });
  expect(many).toContain(
    '  through step_11: tests/test_oven.py: test_11\n  and 2 tests on 2 more routes',
  );
});

test('an answer without a test says that one may still run the function, unless tests are left out', async () => {
  const { write, ask } = traced({ colgrep: false });
  soupWithTests(write);
  write('src/menu.ts', 'export const plan = () => 1;\n');
  const says = 'tests: no call leads to one. Other tests may run it through a command';
  expect(await ask({ names: ['rest'], code: 'none' })).toContain(says);
  expect(await ask({ names: ['season'], code: 'none' })).not.toContain(says);
  expect(await ask({ names: ['rest'], code: 'none', paths: ['src/**'] })).not.toContain('tests:');
  expect(await ask({ names: ['season'], code: 'none', paths: ['src/**'] })).not.toContain('tests');
  // > No test in this repository is written in TypeScript.
  expect(await ask({ names: ['plan'], code: 'none' })).not.toContain('tests:');
});

test('routes to tests never take the room of a caller, and give up names before they give up tests', async () => {
  const { write, ask } = traced({ colgrep: false });
  const steps = Array.from({ length: 9 }, (_, at) => `step_${at}`);
  const long = (at: number, of: string) => `test_${of}_with_a_long_name_that_takes_much_room_${at}`;
  write(
    'src/oven.py',
    `def heat(): ...\n\n\n${steps.map((step) => `def ${step}():\n    heat()\n`).join('\n\n')}`,
  );
  write(
    'tests/test_oven.py',
    `from src.oven import ${steps.join(', ')}\n\n\n` +
      steps
        .flatMap((step) => [1, 2, 3, 4, 5].map((at) => `def ${long(at, step)}():\n    ${step}()\n`))
        .join('\n\n'),
  );
  const some = await ask({ names: ['heat'], code: 'none' });
  expect(some).toContain(`  through step_0: tests/test_oven.py: ${long(1, 'step_0')}, `);
  expect(some).toContain('  through step_8: 5 tests in tests/test_oven.py');
  // > Eight names share the room of one.
  const names = ['heat', ...steps.slice(0, 7)];
  const all = await ask({ names, code: 'none' });
  expect(all).toContain(
    'tests of its callers: 45 nearby, 0 further away. Others may run it unseen. Name a caller to see them.',
  );
  for (const step of steps) expect(all.split('\n\n')[0]).toContain(step);
});

test('evals and examples have a group of their own, unless one of them declares the name', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function heat() {}\n');
  write('src/pan.ts', 'export class Pan {\n  warm() {}\n}\n');
  write('src/cook.ts', "import { heat } from './oven.js';\nexport const cook = () => heat();\n");
  const calls = (name: string) =>
    `import { heat } from '../src/oven.js';\nexport const ${name} = () => heat();\nexport function open(x: any) {\n  return x.warm;\n}\n`;
  write('evals/speed.ts', calls('speed'));
  write('examples/lunch.ts', calls('lunch'));
  write('examples/guest.ts', "import { lunch } from './lunch.js';\nlunch();\n");
  const answer = await ask({ names: ['heat'], code: 'none' });
  expect(answer).toContain(
    'called by\n  src/cook.ts: cook\n    2: export const cook = () => heat();\n' +
      'evals and examples\n  evals/speed.ts: speed\n    2: export const speed = () => heat();\n' +
      '  examples/lunch.ts: lunch\n    2: export const lunch = () => heat();\n',
  );
  expect(await ask({ names: ['Pan.warm'], code: 'none' })).toContain(
    'evals and examples\n  may be used in: evals/speed.ts:4; examples/lunch.ts:4',
  );
  const own = await ask({ names: ['lunch'], code: 'none' });
  expect(own).toContain('called by\n  examples/guest.ts: top level\n');
  expect(own).not.toContain('evals and examples');
  // > In a tree they stay, behind the callers of the code itself.
  const tree = await ask({ names: ['heat'], steps: 2, code: 'none' });
  expect(tree).toContain(
    'up to 2 steps\n  cook src/cook.ts:2 (nothing here calls it)\n  speed evals/speed.ts:2 (nothing here calls it)\n  lunch examples/lunch.ts:2\n',
  );
  expect(await ask({ names: ['src/oven.ts'] })).toContain(
    'imported by\n  src/cook.ts:1 heat\nimported by evals and examples\n  evals/speed.ts:1 heat\n  examples/lunch.ts:1 heat',
  );
});

test('what the code declares comes before what an eval declares under the same name', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/soup.ts', 'export const heat = () => 1;\nexport const stir = () => 2;\n');
  const runs = (does: string) =>
    `import { ${does} } from '../src/soup.js';\nexport function run() {\n  return ${does}();\n}\n`;
  write('evals/run.ts', runs('heat'));
  write('src/run.ts', runs('stir'));
  const answer = await ask({ names: ['run'], code: 'none' });
  expect(answer).toContain('  (1) src/run.ts:2-4 | export');
  expect(answer).toContain(
    'calls (1): stir src/soup.ts:2. The calls of 1 other definition are not listed.',
  );
  // > A definition that calls nothing neither hides the calls of another nor counts.
  write('src/run.ts', 'export function run() {\n  return 2;\n}\n');
  const quiet = await ask({ names: ['run'], code: 'none' });
  expect(quiet).toContain('calls (2): heat src/soup.ts:1');
  expect(quiet).not.toContain('not listed');
});

test('a Python file whose name ends like a test counts as one only when it has a test', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.py', 'def heat(): ...\n');
  write('src/oven_test.py', 'from .oven import heat\n\n\ndef run_oven_test():\n    heat()\n');
  write('src/pan_test.py', 'from .oven import heat\n\n\ndef test_pan():\n    heat()\n');
  const answer = await ask({ names: ['heat'], code: 'none' });
  expect(answer).toContain('called by\n  src/oven_test.py: run_oven_test\n    5: heat()\n');
  expect(answer).toContain('tests\n  src/pan_test.py: test_pan 5\n');
  expect(await ask({ names: ['heat'], steps: 2, code: 'none' })).toContain(
    'run_oven_test src/oven_test.py:5 (nothing here calls it)',
  );
});

test('a tree says when only tests call a function', async () => {
  const { write, ask } = traced({ colgrep: false });
  soupWithTests(write);
  const tree = await ask({ names: ['season'], steps: 8, code: 'none' });
  expect(tree).toContain('        open_week src/soup.py:17 (only tests call it)\n');
  expect(tree).toContain('tests of its callers.');
});

test('a search that stops after many functions says so, also when it finds no test', async () => {
  const { write, ask } = traced({ colgrep: false });
  const mids = Array.from({ length: 160 }, (_, at) => `def mid_${at}(pot):\n    root(pot)\n`);
  write('src/pot.py', `def root(pot): ...\n\n\n${mids.join('\n\n')}`);
  write('tests/test_pot.py', 'from src.pot import mid_0\n\n\ndef test_mid():\n    mid_0(1)\n');
  const answer = await ask({ names: ['root'], code: 'none' });
  // > The 160 callers use up the search before a test behind one of them is reached.
  expect(answer).toContain(
    'tests of its callers: none found. Many functions lead to it, so not all were followed. More tests may reach it.',
  );
  expect(answer).not.toContain('tests: no call leads to one');
  const filtered = await ask({ names: ['root'], code: 'none', paths: ['src/**'] });
  expect(filtered).not.toContain('tests of its callers');
});

test('a setting is found in every language, with the function around each place', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'source.ts',
    'export function startDispatch() {\n  return process.env.WORKER_DEADLINE_MS ?? 500;\n}\n',
  );
  write('launch.py', 'environment["WORKER_DEADLINE_MS"] = "600"\n');
  write('a-prefix.ts', 'export const ignored = process.env.OTHER_WORKER_DEADLINE_MS;\n');
  write(
    'tests/dispatch.test.ts',
    "import { startDispatch } from '../source.js';\ntest('uses a default deadline', () => {\n" +
      '  expect(startDispatch()).toBe(500);\n});\n',
  );

  const answer = await ask({ names: ['WORKER_DEADLINE_MS', 'startDispatch'] });
  expect(answer).toStartWith('WORKER_DEADLINE_MS: 2 lines in 2 files. Also 1 line in 1 file with ');
  expect(answer).toContain('  launch.py: top level 1\n  source.ts: startDispatch 2\n');
  expect(answer).toContain('symbols, 1 line\n  a-prefix.ts:1: export const ignored = ');
  expect(answer).toContain('tests\n  tests/dispatch.test.ts: "uses a default deadline" 3\n');
});

test('paths and lines leave out places, and say how many', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function heat() {}\n');
  write('src/cook.ts', "import { heat } from './oven.js';\nheat();\nheat(); // old\n");
  write('lib/cook.ts', "import { heat } from '../src/oven.js';\nheat();\n");
  const ask1 = (more: object) => ask({ names: ['heat'], code: 'none', ...more });

  const own = await ask1({ paths: ['src/**'] });
  expect(own).toContain('The filter leaves out 2 other lines.');
  expect(own).not.toContain('lib/cook.ts');
  expect(await ask1({ paths: ['!lib'] })).not.toContain('lib/cook.ts');
  expect(await ask1({ lines: ['!old', '^heat'] })).toEndWith(
    'src/cook.ts: top level\n    2: heat();',
  );
  expect(await ask1({ lines: ['('] })).toContain('is no RE2 expression');
});

test('lines alone list every match of an expression, with the function around it', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function heat() {\n  return turn_on(200);\n}\n');
  write('src/cook.py', 'def cook():\n    turn_on(180)\n    turn_off()\n');
  write('package-lock.json', 'turn_on\n');
  expect(await ask({ lines: ['turn_\\w+\\(', '!off'] })).toBe(
    'turn_\\w+\\( !off: 2 lines in 2 files.\n' +
      '  src/cook.py: cook\n    2: turn_on(180)\n' +
      '  src/oven.ts: heat\n    2: return turn_on(200);',
  );
  expect(await ask({ lines: ['^turn'] })).toContain(
    'in generated files or data: package-lock.json 1 line',
  );
  expect(await ask({ lines: ['turn'], paths: ['src/*.py'] })).toContain('2 lines in 1 file.');
  expect(await ask({ lines: ['nowhere'] })).toBe('nowhere: 0 lines in 0 files.');
  expect(ask({ lines: ['!turn'] })).rejects.toThrow('lines to find');

  write('src/many.ts', 'turn_on(1);\n'.repeat(2_000));
  const many = await ask({ lines: ['turn_on'] });
  expect(many.length).toBeLessThan(9_500);
  expect(many).toContain('2,002 lines in 3 files');
  expect(many).toContain('Shortened:');
});

test('a secret is never shown, and packages and submodules are named as such', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function token() {}\n');
  write('.env', 'KEY=tokenabc123\nOTHER=token\n');
  write(
    'config/.env.local.ts',
    "import { token } from '../src/oven.js';\nexport const pan = 'abc123';\n" +
      "export function boil() {\n  token(pan, 'abc123');\n}\n",
  );
  write('config/.npmrc', 'pan=abc123\n');
  write(
    'src/cook.ts',
    "import { pan } from '../config/.env.local.js';\nexport const cook = () => pan;\n",
  );
  write('dist/oven.js', 'token();\n');
  write('.gitmodules', '[submodule "pan"]\n');
  const answer = await ask({ names: ['token'] });
  expect(answer).not.toContain('abc123');
  expect(answer).toContain('in generated files or data: dist/oven.js 1 line');
  expect(answer).toContain('Submodules are not read.');
  expect(answer).toContain('.env:2');

  for (const asked of [
    { names: ['pan', 'boil', 'OTHER', 'cook'], code: 'callers', steps: 4 },
    { names: ['cook'], follow: 'calls', steps: 4 },
    { names: ['boil'], to: 'token' },
    { names: ['config/.env.local.ts', '.env', '.npmrc', 'src/cook.ts'] },
    { names: ['pan'], question: 'Which pan is used to boil?' },
    { question: 'OTHER token pan boil' },
    { lines: ['pan|token|boil|OTHER'] },
  ])
    expect(await ask(asked)).not.toContain('abc123');
  expect(await ask({ names: ['pan'] })).toContain('config/.env.local.ts:2');

  // > The answer must be the same for a right guess and a wrong one.
  write('.env', 'KEY=gratinabc-123\n');
  const guessed = async (asked: (guess: string) => Record<string, unknown>) => {
    const [right, wrong] = [await ask(asked('gratina')), await ask(asked('gratinx'))];
    expect(wrong).toBe(right.replaceAll('gratina', 'gratinx'));
    return right;
  };
  expect(await guessed((guess) => ({ names: [guess] }))).toContain(
    'Not searched for parts of longer words, because they may hold secrets: .env, config/.env.local.ts',
  );
  await guessed((guess) => ({ names: [`KEY=${guess}`] }));
  await guessed((guess) => ({ names: ['KEY'], lines: [guess] }));
  expect(await guessed((guess) => ({ lines: [`KEY=${guess}`] }))).toContain(
    '0 lines in 0 files.\n\nNot searched with `lines`, because they may hold secrets: .env',
  );
});

test('an expression that would run for hours elsewhere is answered at once', async () => {
  const { write, ask } = traced({ colgrep: false });
  for (let at = 0; at < 20; at++) write(`src/${at}.md`, 'some words of a line here\n'.repeat(400));
  const start = performance.now();
  expect(await ask({ lines: ['^(\\s|\\s+|\\w|\\w+|[^x]|[^x]+)+$x'] })).toContain(
    '0 lines in 0 files',
  );
  expect(await ask({ lines: ['(?i)WORDS OF'], paths: ['src/7.md'] })).toContain(
    '400 lines in 1 file',
  );
  expect(performance.now() - start).toBeLessThan(3_000);
  expect(await ask({ lines: ['('] })).toStartWith('`lines`: "(" is no RE2 expression.');
  expect(await ask({ lines: ['a(?=b)'] })).toContain('use no lookahead');
});

test('a limit shortens each list and counts the rest, with changed files first', async () => {
  const { write, git, ask } = traced({ colgrep: false });
  write('src/pan.ts', 'export function heat() {}\n');
  for (const at of [1, 2, 3, 4, 5]) {
    const own = `import { heat } from './pan.js';\nexport function cook${at}() {\n  heat();\n}\n`;
    write(`src/cook${at}.ts`, own);
    write(
      `src/cook${at}.test.ts`,
      `import { heat } from './pan.js';\ntest('${at}', () => heat());\n`,
    );
    write(`docs/${at}.md`, 'Use `heat` here.\n');
  }
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  write(
    'src/cook4.ts',
    "import { heat } from './pan.js';\nexport function cook4() {\n  heat(); // more\n}\n",
  );

  const all = await ask({ names: ['heat'], code: 'none' });
  expect(all).toContain('\ncalled by\n');
  expect(all).toContain('cook5.ts');
  const asked = { names: ['heat'], code: 'none', limit: 2, base };
  const some = await ask(asked);
  expect(some).toContain(
    'called by, 2 of 5\n  src/cook4.ts (changed): cook4\n    3: heat(); // more\n  src/cook1.ts: cook1\n    3: heat();\n',
  );
  expect(some).toContain('tests, 2 of 5\n  src/cook4.test.ts (changed)');
  expect(some).toContain('imported in 10 files: src/cook4.test.ts, src/cook4.ts, and 8 more\n');
  expect(some).toContain('symbols, 2 of 5\n');
  expect(some).toStartWith('heat: 26 lines in 16 files.');
  expect(await ask({ ...asked, steps: 2 })).toContain(
    'up to 2 steps\n  cook4 src/cook4.ts:3 (nothing here calls it)\n  cook1 src/cook1.ts:3 (nothing here calls it)\n  and 3 more\n',
  );
  expect(await ask({ lines: ['heat\\(\\)'], limit: 3 })).toContain(
    '11 lines in 11 files. The first 3:\n',
  );
  expect(await ask({ names: ['src/pan.ts'], limit: 2 })).toContain('imported by, 2 of 5\n');
  const found = await ask({ question: 'Where do we cook with heat?', limit: 2 });
  for (const title of ['code', 'documents', 'tests and examples'])
    expect(listed(found, title)).toHaveLength(2);
});

test('a function that one file defines again says that its callers may mean either', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('a.py', 'def save():\n    pass\n\ndef save():\n    pass\n\ndef late():\n    save()\n');
  const answer = await ask({ names: ['save'], code: 'none' });
  expect(answer).toContain(
    '(2) a.py:4-5 | def save()\n  The numbers do not tell apart what one file defines again: save in a.py',
  );
  expect(await ask({ names: ['late'] })).not.toContain('The numbers');
});

test('three declarations say that the code of the third is missing', async () => {
  const { write, ask } = traced({ colgrep: false });
  for (const file of ['a', 'b', 'c']) write(`src/${file}.ts`, 'export function save() {}\n');
  expect(await ask({ names: ['save'] })).toContain('The code of 1 more is not shown.');
});

test('lines filter what a question finds too', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function bake() {\n  heatTheOven(200);\n}\n');
  write('src/pan.ts', 'export function fry() {\n  heatThePan(90);\n}\n');
  const asked = (lines: string[]) => ask({ question: 'Where do we heat something?', lines });
  expect(await asked(['Oven'])).toContain('src/oven.ts');
  expect(await asked(['Oven'])).not.toContain('src/pan.ts');
  expect(await asked(['!Oven'])).not.toContain('src/oven.ts');
  expect(await asked(['!Oven'])).toContain('src/pan.ts');
});

test('files that changed since a revision come first, with their tests', async () => {
  const { write, git, ask } = traced({ colgrep: false });
  write('a-other.ts', "import { shared } from './z-logic.js';\nshared();\n");
  write('p-working.ts', "import { shared } from './z-logic.js';\nshared();\n");
  write('y-caller.ts', "import { shared } from './z-logic.js';\nshared();\n");
  write('y-caller.test.ts', "import { shared } from './z-logic.js';\ntest('y', () => shared());\n");
  write('a-other.test.ts', "import { shared } from './z-logic.js';\ntest('a', () => shared());\n");
  write('z-logic.ts', 'export const shared = () => 1;\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  write('y-caller.ts', "import { shared } from './z-logic.js';\nshared(); // again\n");
  git('commit', '--quiet', '-am', 'change');
  write('p-working.ts', "import { shared } from './z-logic.js';\nshared(); // now\n");
  write('q-untracked.ts', "import { shared } from './z-logic.js';\nshared();\n");

  const answer = await ask({ names: ['shared'], base, code: 'none' });
  const files = (title: string, count: number) =>
    part(answer, title)
      .filter((line) => /^  \S/.test(line))
      .slice(0, count)
      .map((line) => line.trim().replace(/:.*/, ''));
  expect(files('called by', 4)).toEqual([
    ...['p-working.ts (changed)', 'q-untracked.ts (changed)', 'y-caller.ts (changed)'],
    'a-other.ts',
  ]);
  expect(files('tests', 2)).toEqual(['y-caller.test.ts (changed)', 'a-other.test.ts']);
  const without = await ask({ names: ['shared'], base: 'missing-ref', code: 'none' });
  expect(without).toStartWith('Git could not compare with "missing-ref": ');
  expect(without).toContain('Not a valid object name missing-ref, so no file comes first.');
  const other = git('commit-tree', 'HEAD^{tree}', '-m', 'other');
  expect(await ask({ names: ['shared'], base: other, code: 'none' })).toStartWith(
    `This branch shares no commit with "${other}", so no file comes first.`,
  );
  expect(without).toContain('called by\n  a-other.ts: top level\n    2: shared();\n');
});

test('every spelling of a name is listed, also across a line break and in new files', async () => {
  const { write, git, ask } = traced({ colgrep: false });
  write(
    'src/oven.ts',
    'export type OvenState = 1;\nlet ovenState: OvenState;\nconst OVEN_STATE_MAX = 2;\n',
  );
  write('docs/oven.md', 'The kitchen shows the oven\nstate on a lamp. An oven is not enough.\n');
  git('add', '.');
  write('src/oven-state.css', '.oven-state { color: red }\n');
  write('.gitignore', 'out/\n');
  write('out/built.js', 'var ovenState\n');

  const answer = await ask({ names: ['ovenState'] });
  expect(answer).toContain(
    'symbols, 3 lines\n  src/oven-state.css:1: .oven-state { color: red }\n  src/oven.ts\n' +
      '    1: export type OvenState = 1;\n    3: const OVEN_STATE_MAX = 2;\n' +
      'prose, 1 line\n  docs/oven.md:1: The kitchen shows the oven\n' +
      'files named like it: src/oven-state.css',
  );
  expect(answer).not.toContain('built.js');
  write('.env', 'OVEN_STATE=s3cret\novenState=s3cret\nHEAT=s3cret\n# oven\nstate=s3cret\n');
  const guarded = await ask({ names: ['ovenState'], question: 's3cret' });
  expect(guarded).toContain(
    '.env:1-2, 4: hidden, because the file may hold secrets. OVEN_STATE is in line 1. oven state is in line 4\n',
  );
  expect(guarded.replaceAll('"s3cret"', '')).not.toContain('=s3cret');
  const word = await ask({ names: ['heat'] });
  expect(word).toEndWith('\nother spellings\n  HEAT: 1 line in 1 file');
  expect(word).not.toMatch(/\.env:|secrets/);
  // > The count stands there with and without such a file, and follows the filter.
  write('src/heat.txt', 'HEAT\n');
  const count = 'other spellings\n  HEAT: 1 line in 1 file';
  expect(await ask({ names: ['heat'], paths: ['src'] })).toContain(count);
  write('.env', 'OVEN_STATE=s3cret\novenState=s3cret\n');
  expect(await ask({ names: ['heat'], paths: ['src'] })).toContain(count);
  expect(await ask({ names: ['heat'] })).toContain(count);
  expect(await ask({ names: ['oven state'] })).toContain('.env:1-2: hidden, because');
  expect(await ask({ names: ['freezer'] })).toStartWith(
    'freezer: no file contains it in any spelling.',
  );
});

test('each place of a name is sorted by what it is there', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'docs/guide.md',
    [
      'The oven states are on/off.',
      'Call `readOvenState` first. It stands in `src/oven-state.ts`.',
      'See [the lamp](#the-oven-state-lamp).',
      '```',
      'watch(ovenState)',
      '```',
      'More: https://example.org/oven-state',
      'See https://example.org/oven-state or ask for the oven state.',
      'A stove/oven state is prose.',
      'A part of ./oven-state.',
      'An --oven-state flag, and the covenstate.',
    ].join('\n'),
  );
  write('src/oven-state.ts', '// It says which oven\n// state is shown.\nexport const lamp = 1;\n');
  write(
    'src/lamp.ts',
    "import { lamp } from './oven-state.js';\nthrow new Error(`The oven state is ${lamp}`);\n" +
      "send('oven-state');\n",
  );
  write('settings.yaml', 'oven_state: 1\nabout: Shows the oven-state here\n');
  write('pylock.toml', 'oven-state = 1\n');
  write('dist/lamp.js', `\nvar ovenState;${' '.repeat(900)}\n`);

  const answer = await ask({ names: ['oven state'], code: 'none' });
  expect(answer).toStartWith('oven state: 3 lines in 2 files. Also 12 lines in ');
  // > An address is listed when the filter leaves nothing else.
  const address = await ask({ names: ['oven state'], code: 'none', lines: ['^More'] });
  expect(address).toContain('web addresses, 1 line\n  docs/guide.md:7: More: https://');
  expect(answer.slice(answer.indexOf('symbols'))).toBe(
    [
      'symbols, 5 lines',
      '  docs/guide.md',
      '    2: Call `readOvenState` first. It stands in `src/oven-state.ts`.',
      '    5: watch(ovenState)',
      '    11: An --oven-state flag, and the covenstate.',
      '  settings.yaml:1: oven_state: 1',
      "  src/lamp.ts:3: send('oven-state');",
      'prose, 5 lines',
      '  docs/guide.md',
      '    1: The oven states are on/off.',
      '    8: See https://example.org/oven-state or ask for the oven state.',
      '    9: A stove/oven state is prose.',
      '  settings.yaml:2: about: Shows the oven-state here',
      '  src/oven-state.ts:1: // It says which oven',
      'paths, 2 lines',
      '  docs/guide.md:10: A part of ./oven-state.',
      "  src/lamp.ts:1: import { lamp } from './oven-state.js';",
      'links to headings, 1 line',
      '  docs/guide.md:3: See [the lamp](#the-oven-state-lamp).',
      'web addresses, only counted: 1 line in 1 file',
      'other spellings in generated files',
      '  ovenState: dist/lamp.js:2',
      'longer names that have it inside of another word: covenstate 1',
      'files named like it: src/oven-state.ts',
      'in generated files or data: dist/lamp.js 1 line, pylock.toml 1 line',
    ].join('\n'),
  );
});

test('places by kind give up their text, then their lines, and never those of a caller', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export function heat() {}\n');
  write('src/cook.ts', "import { heat } from './oven.js';\nheat(); // now\n");
  const about = (more = {}) => ask({ names: ['heat'], code: 'none', ...more });
  const fill = (from: number, to: number) => {
    for (let at = from; at < to; at++)
      write(`docs/${at}.md`, 'A long sentence says when to heat a pan.\n\nThen `heat_more`.\n');
  };

  fill(0, 60);
  const numbers = await about();
  expect(numbers).toContain('\n    2: heat(); // now\n');
  expect(numbers).toContain('symbols, 60 lines\n  docs/0.md: 3\n');
  expect(numbers).toContain('prose, 60 lines\n  docs/0.md: 1\n');
  expect(numbers).toContain('longer names: heat_more 60');
  fill(60, 300);
  const counts = await about();
  expect(counts).toContain('\n    2: heat(); // now\n');
  expect(counts).toContain('longer names: heat_more 300\n  Too many to show every line.');
  expect(await about({ paths: ['docs/7.md'] })).toContain('prose, 1 line\n  docs/7.md:1: A long');

  // > Without the text of a line, a list says which spelling it has.
  for (let at = 0; at < 60; at++)
    write(
      `notes/${at}.md`,
      `${at ? 'The warm pan is here for you, and it stays warm until the soup is done.' : '`warm_pan` is a warm\npan.'}\n`,
    );
  const forms = await ask({ names: ['warmPan'], code: 'none' });
  expect(forms).toContain('symbols, 1 line\n  notes/0.md: 1\n');
  expect(forms).toContain(
    'other spellings\n  warm_pan: notes/0.md:1\n  warm pan: notes/0.md:1, notes/1.md:1, ',
  );
});

test('a long list gives up details, never places, and always says so', async () => {
  const { write, ask } = traced({ colgrep: false });
  for (let file = 0; file < 30; file++)
    write(`src/oven-${file}.ts`, 'use(oven);\n\n'.repeat(file === 7 ? 3_000 : 3));
  const some = await ask({ names: ['oven'] });
  expect(some).toStartWith('oven: 3,087 lines in 30 files.');
  expect(some).toContain('src/oven-7.ts: top level\n');
  expect(some).toContain('Shortened: callers show no lines.');

  for (let file = 0; file < 900; file++) write(`lib/part-${file}/a.ts`, 'use(oven);\n');
  const many = await ask({ names: ['oven'] });
  expect(many).toContain('  lib: 900 lines in 900 files\n  src: 3,087 lines in 30 files\n');
  expect(many).toContain('Shortened: too many files to name');
  expect(await ask({ names: ['oven'], paths: ['lib/part-7/**'] })).toContain(
    'lib/part-7/a.ts: top level 1',
  );
});

test('a bundle is only counted, and a folder outside Git is read too', async () => {
  const { write, ask, at } = traced({ colgrep: false });
  write('src/oven.ts', 'export function heat() {}\n');
  write('dist/all.js', `function heat() {} ${'x();'.repeat(400)}\n`);
  const answer = await ask({ names: ['heat'] });
  expect(answer).toContain('defined in\n  src/oven.ts:1 ');
  expect(answer).toContain('in generated files or data: dist/all.js 1 line');
  write('dist/rare.js', 'function simmer() {}\n');
  expect(await ask({ names: ['simmer'] })).toBe(
    'simmer: nothing that a person wrote contains it.\nin generated files or data: dist/rare.js 1 line',
  );

  for (const folder of ['', '/node_modules/pan', '/.keys']) {
    mkdirSync(at(`loose${folder}`), { recursive: true });
    writeFileSync(at(`loose${folder}/pot.ts`), 'export function stew() {}\nstew();\n');
  }
  const loose = await ask({ names: ['stew'], checkout: at('loose') });
  expect(loose).toStartWith('stew: 2 lines in 1 file.\ndefined in\n  pot.ts:1 ');
  expect(loose).not.toContain('node_modules');
  expect(await ask({ names: ['stew'], checkout: at('gone') })).toEndWith('gone does not exist.');
  expect(ask({})).rejects.toThrow('Give names, a question, or lines to find.');
  expect(ask({ question: 'x', to: 'y' })).rejects.toThrow('`to` needs names to start from.');
});

// == Questions

test('a question finds places that avoid the name, and says when ColGREP is missing', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('src/oven.ts', 'export const ovenState = "hot"; // whether the stove is hot or cold\n');
  write(
    'src/lamp.ts',
    '// Shows on a lamp whether the stove is hot or cold.\nexport function lamp() {}\n',
  );
  write('src/soup.ts', 'export function soup() {}\n');

  const answer = await ask({
    names: ['ovenState'],
    question: 'Whether the stove is hot or cold.',
  });
  const [, similar] = answer.split('Places that may belong to it');
  expect(similar).toContain('by words only, because ColGREP is not installed');
  expect(similar).toContain('src/lamp.ts:1-2 lamp\n  1: // Shows on a lamp whether');
  expect(similar).not.toContain('src/oven.ts');
  expect(similar).not.toContain('src/soup.ts');
  expect(await ask({ question: 'stove that is hot' })).toStartWith(
    'Places that may fit "stove that is hot", the best first in each list (found by words only',
  );
});

test('a question names files without the name first, and each only once', async () => {
  const { write, ask } = traced({ colgrep: false });
  // > A file of up to 60 lines stays one piece, and that piece would have the name.
  const block = (head: string) => `${head} {\n${'  step();\n'.repeat(35)}}\n`;
  write(
    'src/oven.ts',
    `${block('export function ovenState()')}\n${block('export function stoveHeat()')}`,
  );
  const stove = (name: string) => `export function stove${name}() {\n  return stove;\n}\n`;
  write('src/stove.ts', `${stove('One')}\n${stove('Two')}`);
  write('src/cook.ts', stove('Cook'));

  const answer = await ask({ names: ['ovenState'], question: 'stove' });
  const [, similar] = answer.split('Places that may belong to it');
  const files = [...similar!.matchAll(/^(\S+):\d+-\d+/gm)].map((match) => match[1]!);
  expect(files.slice(0, 2).sort()).toEqual(['src/cook.ts', 'src/stove.ts']);
  expect(files.slice(2)).toEqual(['src/oven.ts']);
});

test('a question alone gets a short choice, with documents and tests in lists of their own', async () => {
  const { write, ask } = traced({ colgrep: false });
  const pot = (at: number) =>
    `/** Stirs the soup in pot ${at}. Then it rests. */\nexport function pot${at}() {\n  return ${at};\n}\n`;
  write('src/pots.ts', Array.from({ length: 9 }, (_, at) => pot(at)).join('\n'));
  for (let at = 9; at < 20; at++) write(`src/pot-${at}.ts`, pot(at));
  write('src/oven.ts', 'export function heat() {}\n');
  for (let at = 0; at < 9; at++) {
    const section = `## Stir the soup ${at}\n\nHow to stir the soup.\n\n`;
    write(`docs/${at}.md`, section.repeat(3));
    write(`tests/${at}.test.ts`, `test('stirs the soup ${at}', () => {});\n`);
  }

  const answer = await ask({ question: 'Where do we stir the soup?' });
  const code = listed(answer, 'code');
  expect(code).toHaveLength(15);
  expect(code).toContain('  src/pots.ts:2-4 pot0 | Stirs the soup in pot 0.');
  expect(code.filter((line) => line.startsWith('  src/pots.ts')).length).toBeGreaterThan(3);
  const documents = listed(answer, 'documents');
  expect(documents).toHaveLength(8);
  expect(documents[0]).toMatch(/^ {2}docs\/\d\.md:\d+-\d+ Stir the soup \d$/);
  expect(new Set(documents.map((line) => line.split(':')[0])).size).toBeGreaterThan(3);
  expect(listed(answer, 'tests and examples')).toHaveLength(5);
  expect(answer).not.toContain('oven.ts');
  expect(answer).toMatch(/ names: \["pot\d+"\], /);

  const asked = await ask({ question: 'Which test covers how to stir the soup?' });
  expect(listed(asked, 'tests and examples')).toHaveLength(9);
  const only = await ask({ question: 'stir the soup', paths: ['docs/**'] });
  expect(only).not.toContain('\ncode\n');
  expect(listed(only, 'documents')).toHaveLength(15);
  expect(only).toEndWith('or a section of a document with file_inspect and its heading.');
  expect(await ask({ question: 'zebra' })).toStartWith('Nothing fits "zebra" (searched by words');
});

test('a template of a document counts as one, and a script without names has no name to ask for', async () => {
  const { write, ask } = traced({ colgrep: false });
  write('AGENTS.md.tmpl', '# Rules\n\nWash the pans.\n\n## Stove\n\nClean the stove.\n');
  expect(listed(await ask({ question: 'clean the stove' }), 'documents')[0]).toBe(
    '  AGENTS.md.tmpl:5-7 Stove',
  );
  write('kitchen.sh', 'brew install ripgrep\n');
  const script = await ask({ question: 'install ripgrep' });
  expect(listed(script, 'code')).toEqual(['  kitchen.sh:1 | brew install ripgrep']);
  expect(script).not.toContain('names:');
  expect(script).toContain('\nThese are guesses. Read the lines of a place, or a section');
});

test('a place of the choice says what it is, by its comment or by the line that fits best', async () => {
  const { write, ask } = traced({ colgrep: false });
  write(
    'a.ts',
    `import { salt } from './salt.js';
import { pepper } from './pepper.js';
import { soup } from './soup.js';

// == Soup
// Pours soup on plates.
export const ladle = 1;

// == Salt
/**
 * Seasons the soup, but
 * only once. Nobody likes it twice.
 * @param soup In a pot.
 */
export function season(soup: Soup) {
  salt(soup);
}

export function serve(guests: number) {
  const plates = guests + 1;
  return pour(soup, plates); // < a plate for the cook
}
`,
  );
  write(
    'b.py',
    `class Soup:
    @cached
    def taste(
        self,
    ) -> str:
        """Tell how the soup tastes.

        Twice."""
        return "soup"
`,
  );
  const answer = await ask({ question: 'plates of soup' });
  expect(listed(answer, 'code').toSorted()).toEqual([
    '  a.ts:15-17 season | Seasons the soup, but only once.',
    '  a.ts:19-22 serve | return pour(soup, plates); // < a plate for the cook',
    '  a.ts:7 ladle | Pours soup on plates.',
    '  b.py:1-9 Soup | class Soup',
    '  b.py:2-9 Soup.taste | Tell how the soup tastes.',
  ]);
});

test('paths decide whose code comes back when several functions share a name', async () => {
  const { write, ask } = traced({ colgrep: false });
  for (const at of [1, 2, 3, 4])
    write(`src/${at}.ts`, `export function run() {\n  go(${at});\n}\n`);
  expect(await ask({ names: ['run'] })).not.toContain('go(4)');
  const chosen = await ask({ names: ['run'], paths: ['src/4.ts'] });
  expect(chosen).toContain('src/4.ts:1-3 run\n1 | export function run() {\n2 |   go(4);');
});

test('ColGREP adds places without a common word, and indexes each piece once for all worktrees', async () => {
  const { write, git, ask, at, log, home, stored } = traced();
  const about = (more: object = {}) =>
    ask({ names: ['ovenState'], question: 'ovenState', code: 'none', ...more });
  write('src/oven.ts', 'export const ovenState = 1; // same idea\n');
  write('build/warmth.ts', '\n\nexport function warmth() {\n  // same idea\n}\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'oven');

  const answer = await about();
  expect(answer).toContain('(found by meaning and by words):\nbuild/warmth.ts:3-5 warmth\n');
  expect(answer.split('Places that may belong to it')[1]).not.toContain('src/oven.ts');
  // > More workers would take gigabytes of memory.
  expect(log()).toEqual([init(3)]);

  git('worktree', 'add', '--quiet', at('second'), '-b', 'second');
  writeFileSync(at('second/build/warmth.ts'), 'export function heat() {\n  // same idea\n}\n');
  expect(await about({ checkout: at('second') })).toContain('warmth.ts:1-3 heat');
  // > The first checkout must not show what only the second one has.
  const again = await about();
  expect(again).toContain('warmth.ts:3-5 warmth');
  expect(again).not.toContain('heat');
  expect(log().slice(1)).toEqual([init(1), init(0)]);

  const [folder] = readdirSync(stored());
  expect(readdirSync(path.join(stored(), folder!))).toHaveLength(4);
  expect(existsSync(home('config.json'))).toBe(true);
});

test('a graphics card indexes when it works, and the processor when it does not', async () => {
  const { write, ask, log } = traced({ card: true });
  write('src/warmth.ts', 'export function warmth() {} // same idea\n');
  expect(await ask({ question: 'ovenState' })).toContain('warmth.ts:1 warmth');
  await ask({ question: 'ovenState' });
  expect(log()).toEqual(['no card', init(2), init(0)]);

  const good = traced({ card: true });
  good.write('src/warmth.ts', 'export function warmth() {} // same idea\n');
  mkdirSync(good.home(''), { recursive: true });
  writeFileSync(good.home('card'), '');
  expect(await good.ask({ question: 'ovenState' })).toContain('warmth.ts:1 warmth');
  await good.ask({ question: 'ovenState' });
  const onCard = (added: number) => init(added).replace('init', 'init on the card');
  expect(good.log()).toEqual([onCard(2), onCard(0)]);
});

test('checkouts that share little keep their pieces, and only many old ones are cleared', async () => {
  const { write, git, ask, at, log, stored } = traced();
  const about = (more: object = {}) => ask({ question: 'ovenState', ...more });
  const other = { checkout: at('other') };
  write('a.ts', 'export const a = 1;\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'a');
  git('worktree', 'add', '--quiet', at('other'), '-b', 'other');
  for (const name of ['b', 'c', 'd', 'e'])
    writeFileSync(at(`other/${name}.ts`), `export const ${name} = 1;\n`);
  await about(other);
  const own = log().length;
  await about();
  await about(other);
  expect(log().slice(own)).toEqual([init(0), init(0)]);

  for (let name = 0; name < 12; name++) write(`new-${name}.ts`, `export const n${name} = 1;\n`);
  await about();
  for (let name = 0; name < 12; name++) rmSync(at(`menu/new-${name}.ts`));
  await about();
  const [folder] = readdirSync(stored());
  expect(readdirSync(path.join(stored(), folder!)).length).toBeLessThan(4);
});

test('an index that is not ready costs only its half of the answer, and a damaged one is rebuilt', async () => {
  const { write, ask, home, log } = traced({ patience: 0.3 });
  write('src/warmth.ts', 'export function warmth() {} // same idea\n');
  await ask({ question: 'ovenState' });
  rmSync(home('log'));

  writeFileSync(home('damaged'), '');
  expect(await ask({ question: 'ovenState' })).toContain('warmth.ts:1 warmth');
  expect(log()).toEqual([init(0), 'clear', init(2)]);

  // > Another session that updates the index does not stop this one from reading it.
  writeFileSync(home('busy'), '');
  expect(await ask({ question: 'ovenState' })).toContain(
    '(found by meaning and by words, while the index still lacks the newest changes)',
  );
  writeFileSync(home('damaged'), '');
  expect(await ask({ question: 'ovenState' })).toContain('ColGREP is still indexing');
  rmSync(home('busy'));
  rmSync(home('damaged'));

  writeFileSync(home('slow'), '');
  for (const file of readdirSync(home('.'))) if (/^[0-9a-f]{32}$/.test(file)) rmSync(home(file));
  expect(await ask({ question: 'soup' })).toContain(
    'by words only, because ColGREP is still indexing this repository, so ask again in a minute):\ndocuments\n  menu.md:1',
  );
  await Bun.sleep(2_000);
  expect(await ask({ question: 'ovenState' })).toContain('warmth.ts:1 warmth');
});

// == Parts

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

test('a parsed file is split into what it declares, and only imports, blank lines and brackets are left out', async () => {
  const pieces = (file: string, text: string) =>
    piecesOfCode(file, text.split('\n'), readCode(file, text)!);
  const inner = (name: string) =>
    `  function ${name}() {\n${`    ${name}();\n`.repeat(9)}  }\n  after_${name}();`;
  const steps = '  step();\n'.repeat(80);
  const text =
    "import { a } from './a.js';\nimport {\n  b,\n  c,\n} from './b.js';\n\n" +
    `// Cooks.\nexport function cook() {\n${inner('heat')}\n${inner('cool')}\n${steps}}\n\nconst pan = 1;\n` +
    'start();\nstart();\ncook();\n';
  const found = pieces('a.ts', text);
  expect(found.map(({ name }) => name)).toEqual([
    'cook',
    'cook',
    'cook.heat',
    'cook.cool',
    'pan',
    '',
  ]);
  // > The long function keeps its own lines, also those between and after its inner functions.
  expect(found[0]!.text).toStartWith(
    '// Cooks.\nexport function cook() {\n  after_heat();\n  after_cool();',
  );
  expect(found[0]!.text).not.toContain('    heat();');
  expect(found.at(-1)!.text).toBe('start();\nstart();\ncook();\n');

  const short = pieces('b.ts', 'export function a() {}\nstart();\nexport function b() {}\n});\n');
  expect(short.map((piece) => [piece.name, piece.line])).toEqual([
    ['a', 1],
    ['', 2],
    ['b', 3],
  ]);
  expect(pieces('c.py', 'print("hi")').map(({ line }) => line)).toEqual([1]);

  const root = path.join(import.meta.dir, '..');
  for (const file of ['src/code-trace/trace.ts', 'src/place/run.ts', 'tests/kitchen.ts']) {
    const own = await Bun.file(path.join(root, file)).text();
    const held = pieces(file, own)
      .map((piece) => piece.text)
      .join('\n');
    const missed = own
      .split('\n')
      .filter(
        (line) =>
          /\p{L}/u.test(line) &&
          !held.includes(line) &&
          !/^(?:import|\} from|  (?:type )?\w+,$)/.test(line),
      );
    expect(missed).toEqual([]);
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

// == Whole code

/** A kitchen in which an order goes from the counter to the stove. */
function serving() {
  const place = traced({ colgrep: false });
  place.write(
    'src/counter.ts',
    "import { cookOrder } from './stove.js';\n\nexport function takeOrder(dish: string) {\n" +
      '  return cookOrder(dish);\n}\n',
  );
  place.write(
    'src/stove.ts',
    "import { heatPan } from './pan.js';\n\nexport function cookOrder(dish: string) {\n" +
      '  // Every dish needs a hot pan first.\n  return `${heatPan()} ${dish}`;\n}\n\n' +
      'export function cleanStove() {\n  const order = 1;\n  const dish = 2;\n  return order + dish;\n}\n',
  );
  place.write(
    'src/pan.ts',
    'export const PAN_HEAT = 200;\n\nexport function heatPan() {\n  const heat = PAN_HEAT;\n' +
      '  const ready = heat > 100;\n  return ready ? heat : 0;\n}\n',
  );
  return place;
}

test('whole code shows every chosen part uncut, with its callers and calls', async () => {
  const { ask } = serving();
  const answer = await ask({ names: ['takeOrder', 'heatPan'], code: 'whole' });
  expect(answer).toContain(
    'src/counter.ts:3-5 takeOrder\n3 | export function takeOrder(dish: string) {\n' +
      '4 |   return cookOrder(dish);\n5 | }\n  calls cookOrder src/stove.ts:3',
  );
  expect(answer).toContain('6 |   return ready ? heat : 0;\n7 | }\n  called or used by cookOrder');
  expect(answer).toEndWith('All code above is whole, so no Read is needed for it.');
  // > Without a question nothing says what else could fit.
  expect(answer).not.toContain('Functions around them');
});

test('with a question, whole code also lists functions around it and the calls between', async () => {
  const { ask } = serving();
  const question = 'How does an order get its dish cooked?';
  const answer = await ask({ names: ['takeOrder', 'heatPan'], question, code: 'whole' });
  expect(answer).toContain('Calls that join them:\n  takeOrder > cookOrder > heatPan');
  const around = part(answer, 'Functions around them').join('\n');
  expect(around).toContain('src/stove.ts\n  3-6 cookOrder\n  8-12 cleanStove');
  // > What is shown already, and a constant, would only take room.
  expect(around).not.toMatch(/\d takeOrder|\d heatPan|PAN_HEAT/);
  expect(answer).toContain('give them in one call with the same question and code: "whole"');
});

test('in whole code, limit shortens the list, and a text joins through the function that holds it', async () => {
  const { ask } = serving();
  const question = 'How does an order get its dish cooked?';
  const text = await ask({ names: ['takeOrder', 'heat > 100'], question, code: 'whole' });
  expect(text).toContain('src/pan.ts:3-7 heatPan, which contains heat > 100');
  expect(text).toContain('Calls that join them:\n  takeOrder > cookOrder > heatPan');
  const one = await ask({ names: ['takeOrder', 'heatPan'], question, code: 'whole', limit: 1 });
  const around = part(one, 'Functions around them');
  expect(around[0]).toEndWith(', without 1 that fit less:');
  expect(around.filter((line) => /^ {2}\d/.test(line))).toHaveLength(1);
});

test('a question with names still searches for other words when whole code is not asked for', async () => {
  const { ask } = serving();
  const answer = await ask({ names: ['heatPan'], question: 'warm the stove' });
  expect(answer).toContain('heatPan: ');
  expect(answer).toContain('Places that may belong to it without its name');
  expect(answer).not.toContain('Functions around them');
});

test('a long function shows the passages that fit, and a long class its best methods', async () => {
  const { write, ask } = serving();
  const filler = (from: number, count: number) =>
    Array.from({ length: count }, (_, at) => `  const spoon${from + at} = '${'x'.repeat(40)}';\n`);
  write(
    'src/banquet.ts',
    `export function serveBanquet() {\n${filler(0, 200).join('')}  const soufflé = 'rises slowly';\n` +
      `${filler(200, 200).join('')}  return soufflé;\n}\n`,
  );
  const method = (name: string, body: string) =>
    `  ${name}() {\n${body}${filler(0, 100).join('')}  }\n`;
  write(
    'src/cellar.ts',
    `export class Cellar {\n${method('countBottles', '')}${method('chillWine', '    // Chill the wine slowly.\n')}` +
      `${method('sweepFloor', '')}${method('closeDoor', '')}}\n`,
  );
  const long = await ask({ names: ['serveBanquet'], question: 'soufflé rises', code: 'whole' });
  expect(long).toContain("202 |   const soufflé = 'rises slowly';");
  expect(long).toMatch(/ {2}… \d+-\d+ not shown/);
  expect(long).toContain('1 part above is too long and shown in passages.');
  expect(long.length).toBeLessThan(9_000);
  const cellar = await ask({ names: ['Cellar'], question: 'chill the wine', code: 'whole' });
  expect(cellar).toContain('// Chill the wine slowly.');
  expect(cellar).not.toContain('  countBottles() {');
  expect(cellar).toMatch(/Its other methods: countBottles:\d+-\d+, sweepFloor:\d+-\d+, closeDoor/);
});

test('many long parts share the room, and the short ones stay whole', async () => {
  const { write, ask } = serving();
  const names = Array.from({ length: 12 }, (_, at) => `bakeCake${at}`);
  const body = Array.from({ length: 90 }, () => `  mix('${'flour '.repeat(8)}');\n`).join('');
  for (const name of names) write(`src/${name}.ts`, `export function ${name}() {\n${body}}\n`);
  const answer = await ask({ names: [...names, 'heatPan'], code: 'whole' });
  expect(answer).toContain('src/pan.ts:3-7 heatPan\n3 |');
  expect(answer).toContain('12 parts above are too long');
  expect(answer.length).toBeLessThan(36_000);
});

test('whole code of a setting, a file and a field shows what holds them', async () => {
  const { write, ask } = serving();
  write('src/setup.ts', "export function setup() {\n  return process.env.STOVE_LIMIT ?? '3';\n}\n");
  write('src/menu.ts', 'export interface Menu {\n  soups: string[];\n  dessert: string;\n}\n');
  const answer = await ask({
    names: ['STOVE_LIMIT', 'src/counter.ts', 'Menu.soups'],
    code: 'whole',
  });
  expect(answer).toContain('src/setup.ts:1-3 setup, which contains STOVE_LIMIT\n1 |');
  expect(answer).toContain('src/counter.ts:1-5 (the whole file)\n1 | import { cookOrder }');
  expect(answer).toContain('src/menu.ts:1-4 Menu\n1 |');
});

test('a chosen name that does not exist says what to ask for instead', async () => {
  const { write, ask } = serving();
  write('src/oven.ts', 'export class Oven {\n  open() {\n    return 1;\n  }\n}\n');
  for (const at of [1, 2, 3, 4])
    write(`src/pot${at}.ts`, 'export function stir() {\n  return 1;\n}\n');
  const answer = await ask({ names: ['Oven.close', 'nowhere', 'stir'], code: 'whole' });
  expect(answer).toContain('Oven.close: Oven src/oven.ts:1 has no such part. It has open.');
  expect(answer).toContain('nowhere: nothing declares it, and no function contains it.');
  expect(answer).toContain(
    'stir is in 2 other places too: stir src/pot3.ts:1, stir src/pot4.ts:1. Choose one with paths.',
  );
  const chosen = await ask({ names: ['stir'], paths: ['src/pot4.ts'], code: 'whole' });
  expect(chosen).toContain('src/pot4.ts:1-3 stir');
  expect(chosen).not.toContain('pot1');
});

test('a chosen method is shown when its class is too long, and only once when the class fits', async () => {
  const { write, ask } = serving();
  const line = `    this.count('${'x'.repeat(300)}');\n`;
  write(
    'src/cellar.ts',
    `export class Cellar {\n  fill() {\n${line.repeat(60)}  }\n  chill() {\n    return 'cold';\n  }\n}\n`,
  );
  const cut = await ask({ names: ['Cellar', 'Cellar.chill', 'Cellar.fill'], code: 'whole' });
  expect(cut).toContain(
    "src/cellar.ts:64-66 Cellar.chill\n64 |   chill() {\n65 |     return 'cold';",
  );
  expect(cut).toContain('1 | export class Cellar {\n2 |   fill() {');
  write('src/shelf.ts', 'export class Shelf {\n  wipe() {\n    return 1;\n  }\n}\n');
  const fits = await ask({ names: ['Shelf.wipe', 'Shelf'], code: 'whole' });
  expect(fits.match(/wipe\(\) \{/g)).toHaveLength(1);
});

test('a file that is no code says why it is not shown', async () => {
  const { write, ask } = serving();
  write('docs/menu.md', '# Menu\n\nSoup.\n');
  const answer = await ask({ names: ['docs/menu.md'], code: 'whole' });
  expect(answer).toStartWith('docs/menu.md: its text is not shown');
});

test('whole code never shows a file that may hold secrets', async () => {
  const { write, ask } = serving();
  write('.env', 'STOVE_KEY=hidden-value\n');
  for (const name of ['STOVE_KEY', '.env'])
    expect(await ask({ names: [name], question: 'STOVE_KEY', code: 'whole' })).not.toContain(
      'hidden-value',
    );
});

test('whole code says which inputs it does not use, and bounds the names of other answers', async () => {
  const { ask } = serving();
  const answer = await ask({ names: ['heatPan'], code: 'whole', steps: 3, lines: ['heat'] });
  expect(answer).toContain(
    '`steps` and `lines` had no effect, because `code: "whole"` does not use them.',
  );
  const names = Array.from({ length: 9 }, (_, at) => `name${at}`);
  await expect(ask({ names })).rejects.toThrow('More than 8 names need');
  const many = [...names, ...names, ...names];
  await expect(ask({ names: many })).rejects.toThrow('At most 20 names');
  await expect(ask({ question: 'heat', code: 'whole' })).rejects.toThrow('needs names');
});

// == The hint after a search

/** What Claude Code sends after a search in this kitchen. */
function searched() {
  const place = serving();
  place.write('../record.jsonl', '{"tools":[{"name":"mcp__pantry__code_trace"}]}\n');
  const record = path.join(place.repo, '../record.jsonl');
  /** What Git was asked, and what it gave. */
  const asked: { args: readonly string[]; stdout: string }[] = [];
  const run: Run = Object.assign(
    async (...[at, program, args, options]: Parameters<Run>) => {
      const result = await place.run(at, program, args, options);
      asked.push({ args, stdout: result.stdout });
      return result;
    },
    { commandLine: place.run.commandLine },
  );
  const after = (tool_name: string, tool_input: object, session_id = 'one') =>
    searchHint(
      run,
      { cwd: place.repo, session_id, transcript_path: record, tool_name, tool_input },
      { signal: new AbortController().signal, marks: path.dirname(record) },
    );
  return { ...place, record, asked, after };
}

test('a search for several names that are declared gets one hint in a session', async () => {
  const { after } = searched();
  const pattern = 'function (takeOrder|cookOrder)\\b';
  const hint = await after('Grep', { pattern });
  expect(hint).toStartWith('takeOrder, cookOrder are declared in this repository.');
  expect(hint).toContain('names: ["takeOrder","cookOrder"], code: "whole"');
  expect(await after('Grep', { pattern })).toBeUndefined();
  const command = `cd src && grep -rnE "takeOrder|heatPan" .`;
  expect(await after('Bash', { command }, 'two')).toStartWith('takeOrder, heatPan are declared');
});

test('the hint reads only the files that hold the names, and the record only for a hint', async () => {
  const { after, asked, record, write } = searched();
  write('src/cellar.ts', 'export function countBottles() {}\n');
  rmSync(record);
  // > Without the record, a look into it would fail.
  expect(await after('Grep', { pattern: 'noSuchName|norThisOne' })).toBeUndefined();
  expect(await after('Grep', { pattern: 'takeOrder|noSuchName' })).toBeUndefined();
  expect(asked.some(({ stdout }) => stdout.includes('takeOrder'))).toBe(true);
  expect(asked.some(({ stdout }) => stdout.includes('countBottles'))).toBe(false);
  await expect(after('Grep', { pattern: 'takeOrder|cookOrder' })).rejects.toThrow('ENOENT');
});

test('the hint finds the files also when Git is set to color every output', async () => {
  const { after, git } = searched();
  git('config', 'color.ui', 'always');
  expect(await after('Grep', { pattern: 'takeOrder|cookOrder' })).toStartWith(
    'takeOrder, cookOrder',
  );
});

test('names that very many files hold still get a hint', async () => {
  const { after, asked, write } = searched();
  for (let at = 0; at < 250; at++) write(`src/${'shelf/'.repeat(25)}${at}.ts`, 'takeOrder();\n');
  expect(await after('Grep', { pattern: 'takeOrder|cookOrder' })).toStartWith(
    'takeOrder, cookOrder',
  );
  // > Windows allows no longer command than this.
  for (const { args } of asked) expect(args.join(' ').length).toBeLessThan(32_767);
});

test('a search in another checkout gets a hint that names it', async () => {
  const { after, repo } = searched();
  const other = `${repo}/../kitchen`;
  mkdirSync(`${other}/src`, { recursive: true });
  writeFileSync(
    `${other}/src/pan.ts`,
    'export function fryFish() {}\nexport function dryPan() {}\n',
  );
  spawnSync('git', ['init', '--quiet'], { cwd: other });
  const root = path.resolve(other);
  const command = `K=${root}; cd $K/src && grep -n "fryFish\\|dryPan\\|next" pan.ts | grep -v "takeOrder|cookOrder"`;
  expect(await after('Bash', { command })).toContain(
    `names: ["fryFish","dryPan"], code: "whole", checkout: ${JSON.stringify(root)}`,
  );
  const grep = { pattern: 'fryFish|dryPan', path: `${root}/src/pan.ts` };
  expect(await after('Grep', grep, 'three')).toContain(`checkout: ${JSON.stringify(root)}`);
  // > A folder that is gone, or that only the shell knows, leads to no repository.
  for (const folder of ['gone', '~/kitchen'])
    expect(
      await after('Bash', { command: `cd ${folder} && rg "takeOrder|cookOrder" .` }, 'four'),
    ).toBeUndefined();
  // > What a command writes somewhere is no search.
  const written = { command: "cat > run.sh <<'E'\ngrep 'takeOrder|cookOrder' src\nE" };
  expect(await after('Bash', written, 'two')).toBeUndefined();
});

test('from Windows, the commands are those that run inside WSL', () => {
  const home = '\\\\wsl.localhost\\fedora\\home\\cook\\menu';
  const ran = (command: string, cwd = home): (string | (string | undefined)[])[] => {
    const { commands, ...from } = whatRan(command, cwd, 'win32');
    return [
      from.cwd,
      ...commands.map(({ words, folder }) => [folder, ...words.map(({ text }) => text)]),
    ];
  };
  const search = ['/srv/menu', 'grep', '-n', 'salt|oil', 'a.ts'];
  for (const command of [
    `wsl -d fedora -- zsh -ic 'cd /srv/menu && grep -n "salt|oil" a.ts'`,
    `W="/srv/menu"; X=1 wsl.exe -d fedora -- bash -lc "cd $W && grep -n 'salt|oil' a.ts" 2>&1`,
    `cat > "$S/x.sh" <<'E'\ncd /srv/menu\ngrep -n 'salt|oil' a.ts\nE\nwsl -d fedora -- zsh -i /mnt/c/x.sh`,
    `wsl -d fedora -- bash -s <<'EOF'\ncd "/srv/menu"; grep -n 'salt|oil' a.ts\nEOF`,
  ])
    expect(ran(command)).toEqual([home, search]);
  expect(ran('wsl -d fedora -- grep -n salt /srv/a.ts')).toEqual([
    home,
    ['', 'grep', '-n', 'salt', '/srv/a.ts'],
  ]);
  // > Another distribution, and one that nothing names.
  expect(ran('wsl -d debian -- ls', 'C:\\menu')).toEqual([
    '\\\\wsl.localhost\\debian\\',
    ['/mnt/c/menu', 'ls'],
  ]);
  expect(ran(`wsl bash -c 'ls'`)).toEqual([home, ['', 'ls']]);
  expect(ran('wsl -- ls')).toEqual([home, ['', 'ls']]);
  expect(ran('wsl -- ls', 'C:\\menu')).toEqual(['C:\\menu']);
  const inMenu = ['/srv/menu', 'rg', 'saveOrder', 'src'];
  for (const command of [
    'wsl -d fedora --cd /srv/menu -- rg saveOrder src',
    'wsl -d fedora bash -lc "cd /srv/menu && rg saveOrder src"\ngit status',
    `cat > "$S/notes.sh" <<'E'\nls\nE\nwsl --cd /srv/menu -- rg saveOrder src | head -5`,
    `wsl zsh -ic 'cd /srv/menu; rg saveOrder src'; echo "wsl -- ls"`,
  ])
    expect(ran(command)).toEqual([home, inMenu]);
  expect(ran('wsl -- git grep -c "saveOrder" src')).toEqual([
    home,
    ['', 'git', 'grep', '-c', 'saveOrder', 'src'],
  ]);
  expect(ran('wsl -d fedora grep -e saveOrder src')).toEqual([
    home,
    ['', 'grep', '-e', 'saveOrder', 'src'],
  ]);
  // > The `-d` of another program names no distribution.
  expect(ran('wsl -- du -d 1 .')[0]).toBe(home);
  expect(ran('wsl -- ls\nwsl --cd /srv -- ls')).toEqual([home, ['', 'ls'], ['/srv', 'ls']]);
  // > The shell on Windows changes the folder too.
  for (const [before, folder] of [
    ['cd "C:/Users/cook/menu" &&', '/mnt/c/Users/cook/menu'],
    ['cd /d/menu;', '/mnt/d/menu'],
    ["cd '//wsl.localhost/fedora/srv/menu' &&", '/srv/menu'],
    ['cd src &&', 'src'],
    ["cat > note.md <<'E'\ncd /c/gone\nE\ncd src\n", 'src'],
    ['cd ~ &&', undefined],
    ['cd src && (cd /d/other) &&', 'src'],
    ['pushd /d/other &&', undefined],
    ['if [ -d /d/other ]; then cd /d/other; fi;', undefined],
    ['{ cd /d/other; };', undefined],
    ['cat > a.sh <<\\E\ncd /d/other\nE\n', ''],
    ['x=$((1<<2)); cd /d/other &&', undefined],
    ["cd '//wsl.localhost/debian/srv' &&", undefined],
  ])
    expect(ran(`${before} wsl -d fedora -- ls`)).toEqual([home, [folder, 'ls']]);
  expect(ran('cd ~ && wsl --cd menu -- ls')[1]).toEqual([undefined, 'ls']);
  expect(ran('cd menu && wsl -d fedora -- ls', 'C:\\srv')[1]).toEqual(['/mnt/c/srv/menu', 'ls']);
  expect(ran('/c/Windows/System32/wsl.exe --shell-type login -- ls')[1]).toEqual(['', 'ls']);
  // > The hook must not hold up the agent, however long a command is.
  const start = performance.now();
  ran('E\n'.repeat(30_000) + 'cat <<E\n'.repeat(20_000) + 'wsl -- ls');
  expect(performance.now() - start).toBeLessThan(1_000);
  // > Here nothing runs inside WSL, because the command only writes the text.
  const written = "cat > run.sh <<'E'\nwsl -d fedora -- rg saveOrder src\nE";
  expect(ran(written)).toEqual([home, ['', 'cat', '>', 'run.sh']]);
  for (const folder of ['~/menu', '$(pwd)/menu', '$HOME'])
    expect(ran(`wsl -- zsh -c 'cd ${folder} && rg saveOrder src'`)[1]![0]).toBeUndefined();
  expect(ran('grep wsl a.ts')).toEqual([home, ['', 'grep', 'wsl', 'a.ts']]);
});

test('other searches get no hint, and neither does who has called code_trace', async () => {
  const { after, record, write } = searched();
  write('src/door.ts', 'export function open() {}\nexport function next() {}\n');
  const plain = ['import|function', 'order|dish', 'open|next|noSuchName', 'open|next|takeOrder'];
  for (const pattern of ['takeOrder', 'takeOrder|noSuchName', ...plain])
    expect(await after('Grep', { pattern })).toBeUndefined();
  const printed = { command: `git commit -m "join takeOrder and cookOrder"` };
  expect(await after('Bash', printed)).toBeUndefined();
  const call = '{"content":[{"type":"tool_use","id":"t1","name":"mcp__pantry__code_trace"}]}\n';
  writeFileSync(record, call);
  expect(await after('Grep', { pattern: 'takeOrder|cookOrder' })).toBeUndefined();
});
