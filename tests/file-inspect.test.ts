import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect, WHOLE } from '../src/files/inspect.js';
import { createFileInspectTool } from '../src/files/tool.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

/** A lock file of the cook's kitchen, far above the size that comes back whole. */
const lock = {
  name: 'kitchen',
  lockfileVersion: 3,
  packages: Object.fromEntries([
    ['', { name: 'kitchen', dependencies: { salt: '^1.0.0', pepper: '^2.0.0' } }],
    ...Array.from({ length: 300 }, (_, index) => [
      `node_modules/spice-${index}`,
      { version: `1.${index}.0`, resolved: `https://example.org/spice-${index}.tgz` },
    ]),
    ['node_modules/salt', { version: '1.4.2', license: 'MIT' }],
  ]),
};

test('a small file comes back whole, and a large one as an overview within its budget', () => {
  const small = '{ "salt": 1 }\n';
  expect(inspect('small.json', small, {})).toBe(small);

  const text = JSON.stringify(lock, null, 2);
  expect(text.length).toBeGreaterThan(WHOLE);
  const overview = inspect('package-lock.json', text, {});
  expect(overview.length).toBeLessThan(2_400);
  expect(overview).toStartWith('package-lock.json: JSON, ');
  expect(overview).toContain('lockfileVersion: 3');
  expect(overview).toContain('packages: {302 keys: [""], node_modules/spice-0');
  expect(inspect('notes.txt', 'x'.repeat(WHOLE + 1), {})).toContain(
    'Read this file with Read and offset and limit',
  );
});

test('a path reads one value, by key, by quoted key and by a field of a list item', () => {
  const text = JSON.stringify(lock, null, 2);
  expect(
    inspect('package-lock.json', text, { path: 'packages["node_modules/salt"].version' }),
  ).toBe('1.4.2');
  expect(inspect('package-lock.json', text, { path: 'packages[""].dependencies' })).toBe(
    JSON.stringify(lock.packages['']!.dependencies, null, 2),
  );
  expect(inspect('package-lock.json', text, { path: 'packages.node_modules/salt.license' })).toBe(
    'MIT',
  );

  const toml = [
    'version = 1',
    ...Array.from({ length: 120 }, (_, index) =>
      [
        '[[package]]',
        `name = "spice-${index}"`,
        `version = "1.${index}.0"`,
        `source = { registry = "https://example.org/simple" }`,
        '',
      ].join('\n'),
    ),
    '[[package]]\nname = "salt"\nversion = "1.4.2"\n',
    '[[package]]\nname = "salt"\nversion = "2.0.0"\n',
  ].join('\n');
  expect(inspect('uv.lock', toml, { path: 'package[name=spice-7].version' })).toBe('1.7.0');
  expect(inspect('uv.lock', toml, { path: 'package[name="salt"].version' })).toBe(
    '2 values match:\npackage[120].version: 1.4.2\npackage[121].version: 2.0.0',
  );
  expect(inspect('uv.lock', toml, {})).toContain('package: [122 items]\n  [0]:\n    name:');
});

test('a missing value names where the path stopped and what is there', () => {
  const text = JSON.stringify(lock, null, 2);
  expect(inspect('lock.json', text, { path: 'packages["node_modules/sugar"]' })).toStartWith(
    'No key "node_modules/sugar" at packages. It holds {302 keys: [""], node_modules/spice-0',
  );
  expect(inspect('lock.json', text, { path: 'lockfileVersion.major' })).toBe(
    'No key "major" at lockfileVersion, which is 3.',
  );
  expect(inspect('lock.json', text, { path: 'packages[' })).toBe(
    'The path cannot be read from "[" on.',
  );
  expect(inspect('broken.json', '{ "salt": ', { path: 'salt' })).toStartWith(
    'broken.json is not valid JSON: ',
  );
});

test('YAML lists keep the shape of their first item, and a value can be a whole step', () => {
  const steps = Array.from(
    { length: 40 },
    (_, index) =>
      `      - name: Step ${index}\n        run: |\n          echo ${'boil '.repeat(20)}\n          echo done ${index}\n`,
  );
  const yaml = `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n${steps.join('')}`;
  expect(yaml.length).toBeGreaterThan(WHOLE);
  const overview = inspect('ci.yml', yaml, {});
  expect(overview).toContain('on: ["push"]');
  expect(overview).toContain('    runs-on: "ubuntu-latest"');
  expect(overview).toContain('    steps: [40 items]');
  expect(overview).toContain('[1] to [39]: [39 items: 39 tables]');
  expect(inspect('ci.yml', yaml, { path: 'jobs.test.steps[3].run' })).toBe(
    `echo ${'boil '.repeat(20)}\necho done 3\n`,
  );
  expect(inspect('ci.yml', yaml, { path: 'jobs.*.runs-on' })).toBe('ubuntu-latest');
  expect(inspect('ci.yml', yaml, { path: 'jobs.test.steps[*].name' })).toStartWith(
    '40 values match:\njobs.test.steps[0].name: Step 0\njobs.test.steps[1].name: Step 1\n',
  );
  expect(inspect('two.yaml', 'a: 1\n---\nb: 2\n', { path: '[1].b' })).toBe('2');
});

test('a long Markdown file points to Grep for its headings, and a section comes back exactly', () => {
  const part = (title: string) => `## ${title}\n\n${'The cook tastes the soup. '.repeat(60)}\n\n`;
  const markdown = [
    '---\ntitle: Kitchen\n---\n# Kitchen\n\n',
    part('Soup'),
    // > A fence with an info string does not close the open fence, so the heading stays code.
    '```sh\n# not a heading\n```js\n## Still code\n```\n\n',
    part('Bread'),
    '### Crust\n\nGolden.\n\n',
    part('Salt'),
  ].join('');
  const grep = 'Grep with the pattern ^#{1,6} lists its headings with their lines.';
  expect(inspect('kitchen.md', markdown, {})).toMatch(
    /^kitchen\.md: Markdown, 27 lines, [\d,]+ characters\. Read one section with section\. /,
  );
  expect(inspect('kitchen.md', markdown, {})).toEndWith(grep);
  expect(inspect('plain.md', `${'The cook tastes the soup. '.repeat(400)}\n`, {})).toMatch(
    /^plain\.md: Markdown, 1 line, [\d,]+ characters, without headings\. Read it with Read and offset and limit\.$/,
  );
  expect(inspect('kitchen.md', markdown, { section: 'crust' })).toBe(
    'kitchen.md, lines 20–23:\n### Crust\n\nGolden.\n',
  );
  expect(inspect('kitchen.md', markdown, { section: 'Bread' })).toContain('\n### Crust\n');
  expect(inspect('kitchen.md', markdown, { section: 'Pepper' })).toBe(
    `No heading of kitchen.md matches "Pepper". ${grep}`,
  );
  expect(inspect('kitchen.md', markdown, { section: 'Still code' })).toStartWith('No heading');
  expect(inspect('kitchen.md', markdown, { path: 'a' })).toBe(
    'path reads JSON, YAML and TOML. For Markdown, give section.',
  );

  const lines = Array.from({ length: 300 }, (_, index) => `Line ${index} of the long recipe.`);
  const long = inspect('big.md', `# Big\n\n${lines.join('\n')}\n`, { section: 'Big' });
  const [, shown, offset, limit] =
    /^big\.md, lines 1–(\d+) of the section's 1–302\. Read the rest with Read, offset (\d+) and limit (\d+)/
      .exec(long)!
      .map(Number);
  expect(offset).toBe(shown! + 1);
  expect(offset! + limit! - 1).toBe(302);
  expect(long.length).toBeLessThan(8_200);
  expect(long).toEndWith(lines[shown! - 3]!);
});

test('a path reads keys that look like path syntax, and a bad path is an answer, not a failure', () => {
  const schema = '{ "$schema": "https://example.org/schema", "*": 1, "$": 2 }';
  expect(inspect('schema.json', schema, { path: '$schema' })).toBe('https://example.org/schema');
  expect(inspect('schema.json', schema, { path: '$.$schema' })).toBe('https://example.org/schema');
  expect(inspect('schema.json', schema, { path: '["*"]' })).toBe('1');
  expect(inspect('schema.json', schema, { path: '["$"]' })).toBe('2');
  expect(inspect('schema.json', schema, { path: 'salt' })).toBe(
    'No key "salt" at the top. It holds {3 keys: $schema, ["*"], ["$"]}',
  );
  expect(inspect('schema.json', schema, { path: '["a\\x"]' })).toStartWith(
    'The path cannot be read from',
  );
  expect(
    inspect('list.json', '[{ "name": "a" }, { "size": 1 }]', { path: '[name=undefined]' }),
  ).toBe('No item with name = "undefined" at the top. It holds [2 items: 2 tables]');
  expect(inspect('note.json', JSON.stringify({ note: 'x'.repeat(9_000) }), { path: 'note' })).toBe(
    `${'x'.repeat(8_000)}\n… and 1,000 more characters. Read the file for the rest.`,
  );
});

test('the tool reads a relative path from the project directory and names a missing file', async () => {
  const place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(place);
  writeFileSync(path.join(place, 'pantry.toml'), 'salt = "fine"\n');
  const tool = createFileInspectTool();
  const context = { workspace: place, signal: new AbortController().signal };
  expect(await tool.invoke({ file: 'pantry.toml', path: 'salt' }, context)).toBe('fine');
  expect(await tool.invoke({ file: path.join(place, 'pantry.toml') }, context)).toBe(
    'salt = "fine"\n',
  );
  expect(await tool.invoke({ file: 'sugar.json' }, context)).toBe(
    'There is no file at sugar.json.',
  );
  expect(await tool.invoke({ file: '.' }, context)).toBe('. is not a file.');
});
