import { afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRun } from '../src/place/run.js';
import { createRepoTraceTool } from '../src/repository/trace.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

/** A folder with these files, committed to Git unless `git` is false. */
function repository(files: Record<string, string>, git = true) {
  const base = mkdtempSync(path.join(tmpdir(), 'pantry-trace-'));
  places.push(base);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
    writeFileSync(path.join(base, file), text);
  }
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const run = (...args: string[]) => execFileSync('git', args, { cwd: base, env, stdio: 'pipe' });
  if (git) {
    run('init', '--quiet', '-b', 'main');
    run('add', '.');
    run(
      '-c',
      'user.name=Cook',
      '-c',
      'user.email=cook@example.com',
      'commit',
      '--quiet',
      '-m',
      'start',
    );
  }
  const tool = createRepoTraceTool(createRun(env, false));
  const trace = (input: object) =>
    tool.invoke(input, {
      workspace: base,
      signal: new AbortController().signal,
    }) as Promise<string>;
  return {
    base,
    trace,
    write: (file: string, text: string) => writeFileSync(path.join(base, file), text),
  };
}

const lines = (count: number, make: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => make(index + 1)).join('\n');

const kitchen = {
  'src/oven.ts': [
    "import { log } from './log.js';",
    '',
    '/** Bakes a pie. */',
    'export function bake(pie: string, minutes = 40) {',
    "  if (minutes > 90) throw new Error('The oven is too hot for that long.');",
    '  log(`baking ${pie}`);',
    '  return `${pie} baked`;',
    '}',
    '',
  ].join('\n'),
  'src/menu.ts': [
    "import { bake } from './oven.js';",
    '',
    'export function serve() {',
    "  return bake('apple');",
    '}',
    '',
  ].join('\n'),
  'tests/oven.test.ts': "import { bake } from '../src/oven.js';\nbake('test');\n",
  'dist/bundle.js': 'function bake(a){return a}\nbake(1);\n',
  '.gitattributes': 'dist/** linguist-generated\n',
  'docs/oven.md': '# Oven\n\nCall `bake` with a pie.\n',
};

test('shows the definition first, then the uses, and lists the rest with their lines', async () => {
  const { trace } = repository(kitchen);
  const answer = await trace({ leads: [{ kind: 'name', query: 'bake' }] });
  expect(answer).toContain('Lead 1 · name `bake`: 8 hits in 5 files, 6 shown.');
  // > A call at the start of a line is no definition.
  expect(answer).toContain('── tests/oven.test.ts:1-2 · lead 1\n');
  const first = answer.indexOf('── src/oven.ts:2-8 · lead 1, definition\n');
  expect(first).toBeGreaterThan(0);
  expect(answer.indexOf('── src/menu.ts')).toBeGreaterThan(first);
  expect(answer).toContain('    4  export function bake(pie: string, minutes = 40) {');
  // > Generated files are only listed.
  expect(answer).not.toContain('── dist/bundle.js');
  expect(answer).toContain('dist/bundle.js (1, 2)');
});

test('takes several kinds of leads in one call and says which found nothing', async () => {
  const { trace } = repository(kitchen);
  const answer = await trace({
    leads: [
      { kind: 'text', query: 'too hot for that long' },
      { kind: 'pattern', query: String.raw`log\(` },
      { kind: 'name', query: 'grill' },
    ],
  });
  expect(answer).toContain('Lead 1 · text `too hot for that long`: 1 hit in 1 file, 1 shown.');
  expect(answer).toContain('Lead 3 · name `grill`: no hit.');
  // > Hits of two leads close together share one excerpt.
  expect(answer.match(/── src\/oven\.ts/g)).toHaveLength(1);
  expect(answer).toContain('── src/oven.ts:1-8 · lead 1; lead 2\n');
});

test('searches only the named paths, and finds new files that Git does not track yet', async () => {
  const { trace, write } = repository(kitchen);
  write('src/grill.ts', 'export const grill = () => bake("steak");\n');
  const answer = await trace({ leads: [{ kind: 'name', query: 'bake' }], paths: ['src/'] });
  expect(answer).toContain('in 3 files');
  expect(answer).toContain('src/grill.ts');
  expect(answer).not.toContain('tests/oven.test.ts');
});

test('searches a folder outside of any repository', async () => {
  const { trace } = repository({ 'notes.txt': 'bake at noon\n' }, false);
  expect(await trace({ leads: [{ kind: 'name', query: 'bake' }] })).toContain(
    '── notes.txt:1-1 · lead 1\n    1  bake at noon',
  );
});

test('keeps the answer short and names the lines it left out', async () => {
  const many = Object.fromEntries(
    Array.from({ length: 30 }, (_, index) => [
      `src/dish${index}.ts`,
      lines(40, (line) => (line % 10 === 0 ? `bake('dish ${line}');` : `// line ${line}`)),
    ]),
  );
  const { trace } = repository(many);
  const answer = await trace({ leads: [{ kind: 'name', query: 'bake' }] });
  expect(answer).toContain('120 hits in 30 files, ');
  expect(answer.length).toBeLessThan(14_000);
  expect(answer).toContain('Hits not shown, with their lines:');
  expect(answer).toMatch(/src\/dish\d+\.ts \(10, 20, 30, 40\)/);
});

test('reports a broken pattern instead of failing', async () => {
  const { trace } = repository(kitchen);
  expect(await trace({ leads: [{ kind: 'pattern', query: '(' }] })).toMatch(
    /Lead 1 · pattern `\(`: .+/,
  );
});
