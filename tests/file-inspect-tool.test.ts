/** What the pantry adds to LTCook's explorer, and what its own earlier version could do. */
import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Explorer } from '../src/files/explorer.js';
import type { Call } from '../src/files/parts.js';
import { Queue, SMALL_INPUT_BYTES } from '../src/files/queue.js';
import { readOrAnswer } from '../src/files/several-files.js';
import { createFileInspectTool } from '../src/files/tool.js';
import { isFirst, markOf, readEvent } from '../src/tools/once.js';
import { answering } from './answering.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

const tool = answering(createFileInspectTool({ node: Bun.which('node')! }));

function place(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(directory);
  return directory;
}

/** Asks the tool about a file with this text. */
async function inspect(name: string, text: string | Buffer, request: object = {}): Promise<any> {
  const workspace = place();
  writeFileSync(path.join(workspace, name), text);
  const { signal } = new AbortController();
  return tool.invoke({ file: name, ...request }, { workspace, signal });
}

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
const lockText = JSON.stringify(lock, null, 2);

test('a small file comes back whole, and a large one as an overview', async () => {
  const small = '{ "salt": 1 }\n';
  expect(await inspect('small.json', small)).toBe(small);
  expect(await inspect('small.txt', 'salt\n')).toBe('small.txt: 1 line, 5 characters.\n1 | salt');
  expect(await inspect('empty.json', '')).toBe('empty.json is empty.');
  // > The shape of a small file is still there for whoever asks for it.
  expect(await inspect('small.json', small, { mode: 'structure' })).toMatchObject({
    entries: [{ structure: { fields: [{ selector: "$['salt']" }] } }],
  });
  const filled = JSON.stringify('s'.repeat(3_000));
  expect(await inspect('long.json', filled)).toBe(filled);
  expect(await inspect('long.json', filled, { maxOutputTokens: 256 })).toMatchObject({
    entries: [{ structure: { length: 3_000 } }],
  });

  const overview = await inspect('package-lock.json', lockText);
  expect(overview).toMatchObject({
    lines: lockText.split('\n').length,
    characters: lockText.length,
  });
  expect(JSON.stringify(overview).length).toBeLessThan(3_000);
  expect(overview.entries[0].structure.fields).toMatchObject([
    { selector: "$['name']", value: 'kitchen' },
    { selector: "$['lockfileVersion']", value: 3 },
    { selector: "$['packages']", structure: { count: 302 } },
  ]);
  // > A shape without values stays a shape without values.
  const shape = await inspect('package-lock.json', lockText, { mode: 'structure' });
  expect(JSON.stringify(shape)).not.toContain('"value"');
  // > A file that no parser knows opens as text, and anything else says that it is none.
  expect(await inspect('notes.txt', 'salt\n'.repeat(9_000))).toContain('give `options.format`');
  expect(await inspect('picture.bin', '\0'.repeat(50))).toContain('is not a text file.');
});

test('a short path reads one value, by key, by quoted key and by a field of a list item', async () => {
  const read = async (name: string, text: string, value: string) =>
    (await inspect(name, text, { paths: [value] })).entries;
  for (const wanted of [
    'packages["node_modules/salt"].version',
    "packages['node_modules/salt'].version",
    'packages.node_modules/salt.version',
    '$.packages.node_modules/salt.version',
    '$.packages["node_modules/salt"].version',
  ])
    expect(await read('package-lock.json', lockText, wanted)).toMatchObject([
      { path: "$['packages']['node_modules/salt']['version']", value: '1.4.2' },
    ]);
  expect(
    await read('package-lock.json', lockText, 'packages.node_modules/salt.license'),
  ).toMatchObject([{ value: 'MIT' }]);
  expect(await read('package-lock.json', lockText, 'packages[""].dependencies')).toMatchObject([
    { value: { salt: '^1.0.0', pepper: '^2.0.0' }, span: { startLine: 7, endLine: 10 } },
  ]);

  const toml = [
    'version = 1',
    ...Array.from(
      { length: 120 },
      (_, index) =>
        `[[package]]\nname = "spice-${index}"\nversion = "1.${index}.0"\nsize = ${index}\n`,
    ),
    '[[package]]\nname = "salt"\nversion = "1.4.2"\n',
    '[[package]]\nname = "salt"\nversion = "2.0.0"\n',
  ].join('\n');
  expect(await read('uv.lock', toml, 'package[name=spice-7].version')).toMatchObject([
    { path: "$['package'][7]['version']", value: '1.7.0' },
  ]);
  expect(await read('uv.lock', toml, 'package[size=7].name')).toMatchObject([{ value: 'spice-7' }]);
  expect(await read('uv.lock', toml, 'package[name="salt"].version')).toMatchObject([
    { path: "$['package'][120]['version']", value: '1.4.2' },
    { path: "$['package'][121]['version']", value: '2.0.0' },
  ]);
  expect(await inspect('uv.lock', toml)).toMatchObject({ format: 'toml' });
});

test('a missing value names where the path stopped and what is there', async () => {
  const problem = async (name: string, text: string, value: string) => {
    const answer = await inspect(name, text, { paths: [value] });
    return answer.diagnostics[0];
  };
  expect(await problem('lock.json', lockText, 'packages["node_modules/sugar"]')).toMatchObject({
    code: 'path-missing',
    message: expect.stringMatching(
      /^There is no key "node_modules\/sugar" at \$\['packages'\], which is an object with 302 keys: "", "node_modules\/spice-0", .* and more\.$/,
    ),
  });
  expect((await problem('lock.json', lockText, 'lockfileVersion.major')).message).toBe(
    'There is no key "major" at $[\'lockfileVersion\'], which is the number 3.',
  );
  expect((await problem('lock.json', lockText, 'name.first')).message).toEndWith(
    'which is the text "kitchen".',
  );
  expect((await problem('lock.json', lockText, 'salt')).message).toBe(
    'There is no key "salt" at $, which is an object with 3 keys: "name", "lockfileVersion", "packages".',
  );
  expect((await problem('lock.json', lockText, 'packages.*.maker')).message).toContain(
    'There is no key "maker" at',
  );
  for (const wanted of ['packages[', '["a\\x"]'])
    expect((await problem('lock.json', lockText, wanted)).code).toBe('invalid-selector');
  const list = '[{ "name": "a" }, { "size": 1 }]';
  expect((await problem('list.json', list, '[name=undefined]')).message).toBe(
    'There is no item with name = "undefined" at $, which is a list of 2 items.',
  );
  // > A filter of `select` may accept nothing. A wrong key before it is a mistake all the same.
  const select = async (value: string) =>
    (await inspect('lock.json', '{"a":[{"b":1}]}', { mode: 'select', paths: [value] })).diagnostics;
  expect(await select('$.a[?(@.b == 2)]')).toBeUndefined();
  expect(await select('$.c[?(@.b == 1)]')).toMatchObject([{ code: 'path-missing' }]);
});

test('a file that cannot be parsed names the line', async () => {
  const problem = async (name: string, text: string) =>
    (await inspect(name, text, { mode: 'auto' })).diagnostics[0].message;
  expect(await problem('broken.json', '{\n  "salt": 1,\n  "pepper"\n}')).toContain('in line 4.');
  expect(await problem('twice.json', '{\n  "salt": 1,\n  "salt": 2\n}')).toContain('in line 3.');
  expect(await problem('broken.yaml', 'salt: 1\npepper: [1\nsugar: 2\n')).toMatch(/in line [23]\./);
  expect(await problem('twice.yaml', 'salt: 1\nsalt: 2\n')).toContain('in line 2.');
  // > A parser names the line in which it noticed, which can be the next one.
  expect(await problem('broken.toml', 'salt = 1\npepper = \n')).toContain('in line 3.');
  expect(await problem('broken.xml', '<r>\n<a>\n</r>')).toContain('in line 3.');
  expect(await problem('broken.csv', 'a,b\n1,2\n1,2,3\n')).toContain('in line 3.');
  expect(await problem('broken.jsonl', '{"a":1}\n{"a":\n{"a":3}\n')).toContain('in line 2.');
});

test('YAML reads whole steps, every job, and one of several documents', async () => {
  const steps = Array.from(
    { length: 40 },
    (_, index) =>
      `      - name: Step ${index}\n        run: |\n          echo ${'boil '.repeat(20)}\n          echo done ${index}\n`,
  );
  const yaml = `name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n${steps.join('')}`;
  const ci = (request?: object) => inspect('ci.yml', yaml, request);
  expect(JSON.stringify(await ci())).toContain("$['jobs']['test']['steps']");
  expect(await ci({ paths: ['jobs.test.steps[3].run'] })).toMatchObject({
    entries: [{ value: `echo ${'boil '.repeat(20)}\necho done 3\n` }],
  });
  expect(await ci({ paths: ['jobs.*.runs-on'] })).toMatchObject({
    entries: [{ path: "$['jobs']['test']['runs-on']", value: 'ubuntu-latest' }],
  });
  const names = await ci({ paths: ['jobs.test.steps[*].name'] });
  expect(names).toMatchObject({
    totalMatches: 40,
    entries: expect.arrayContaining([expect.objectContaining({ value: 'Step 1' })]),
  });
  expect(typeof names.cursor).toBe('string');
  const two = { paths: ['b'], options: { document: 1 } };
  const documents = 'a: 1\n---\nb: 2\n';
  expect(await inspect('two.yaml', documents, two)).toMatchObject({
    entries: [{ document: 1, value: 2 }],
  });
  expect(await inspect('two.yaml', documents, { paths: ['[1].b', '[0].a'] })).toMatchObject({
    entries: [
      { document: 1, path: "$['b']", value: 2 },
      { document: 0, path: "$['a']", value: 1 },
    ],
  });
  expect(
    await inspect('two.yaml', documents, { mode: 'aggregate', paths: ['[1].b'] }),
  ).toMatchObject({ entries: [{ document: 1, aggregate: { count: 1, sum: 2 } }] });
  expect(await inspect('two.yaml', documents, { paths: ['[2].b'] })).toMatchObject({
    diagnostics: [{ message: 'There is no document 2. The file has 2, counted from 0.' }],
  });
  expect(await inspect('two.yaml', documents, { paths: ['b'] })).toMatchObject({
    diagnostics: [{ message: expect.stringContaining('as in [1].name') }],
  });
});

test('YAML keeps number keys as written and names the tags that it leaves out', async () => {
  const api = 'responses:\n  200: fine\n  0x10: odd\n  true: yes\nrole: !Ref Cook\n';
  expect(await inspect('api.yaml', api, { mode: 'get' })).toMatchObject({
    entries: [{ value: { responses: { 200: 'fine', '0x10': 'odd', true: 'yes' }, role: 'Cook' } }],
    diagnostics: [{ code: 'yaml-tags', message: expect.stringContaining('!Ref') }],
  });
  expect(await inspect('old.yaml', '%YAML 1.1\n---\nsalt: yes\n', { mode: 'get' })).toMatchObject({
    entries: [{ value: { salt: 'yes' } }],
    diagnostics: [{ code: 'yaml-version' }],
  });
  // > Many aliases are ordinary. A few that multiply each other are not.
  const many = `base: &base {salt: 1}\nsoups:\n${'  - *base\n'.repeat(500)}`;
  expect(await inspect('many.yaml', many, { paths: ['soups[499].salt'] })).toMatchObject({
    entries: [{ value: 1 }],
  });
  const levels = Array.from({ length: 9 }, (_, level) => {
    const items = Array(10).fill(level ? `*l${level - 1}` : 'x');
    return `l${level}: &l${level} [${items.join(', ')}]\n`;
  });
  expect(await inspect('bomb.yaml', levels.join(''), { mode: 'auto' })).toMatchObject({
    entries: [],
    diagnostics: [{ code: 'structure-limit' }],
  });
});

test('large files are read one after the other, and small ones do not wait for them', async () => {
  const queue = new Queue();
  const { signal } = new AbortController();
  const order: string[] = [];
  const read = (name: string, size: number) =>
    queue.inTurn(
      size,
      async () => {
        order.push(`${name} starts`);
        await Bun.sleep(5);
        order.push(`${name} ends`);
      },
      signal,
    );
  const large = SMALL_INPUT_BYTES + 1;
  await Promise.all([read('soup', large), read('stew', large), read('salt', 1)]);
  expect(order.filter((each) => !each.startsWith('salt'))).toEqual([
    ...['soup starts', 'soup ends', 'stew starts', 'stew ends'],
  ]);
  expect(order.indexOf('salt starts')).toBeLessThan(order.indexOf('soup ends'));
});

test('several small files are read at once, but never more than four', async () => {
  const queue = new Queue();
  let [now, most] = [0, 0];
  const read = async () => {
    most = Math.max(most, ++now);
    await Bun.sleep(2);
    now--;
  };
  const given = new AbortController();
  const all = Array.from({ length: 9 }, () => queue.inTurn(1, read, new AbortController().signal));
  const last = queue.inTurn(1, read, given.signal);
  given.abort();
  await expect(last).rejects.toThrow();
  await Promise.all(all);
  expect(most).toBe(4);
  // > A read that fails gives its turn back too.
  const { signal } = new AbortController();
  const burn = () => Promise.reject(new Error('burnt'));
  for (let at = 0; at < 5; at++)
    await expect(queue.inTurn(1, burn, signal)).rejects.toThrow('burnt');
  await queue.inTurn(1, read, signal);
});

test('several files come back in the order of the call, whichever is read first', async () => {
  const workspace = place();
  const dishes = Array.from({ length: 20_000 }, (_, id) => ({ id, dish: `soup ${id}` }));
  writeFileSync(path.join(workspace, 'slow.json'), JSON.stringify({ name: 'slow', dishes }));
  const quick = Array.from({ length: 7 }, (_, at) => `quick${at}.json`);
  for (const name of quick) writeFileSync(path.join(workspace, name), JSON.stringify({ name }));
  const file = ['slow.json:name', ...quick.map((name) => `${name}:name`), 'gone.json'];
  const { signal } = new AbortController();
  const answer = (await tool.invoke({ file }, { workspace, signal })) as string;
  const parts = answer.split('\n\n').map((part) => part.split('\n'));
  expect(parts.map(([head]) => head)).toEqual(
    ['slow.json', ...quick, 'gone.json'].map((name) => expect.stringContaining(name)),
  );
  for (const [at, name] of ['slow', ...quick].entries())
    expect(parts[at]!.slice(1).join('')).toContain(`"${name}"`);
});

test('after an error, such as an abort, no further file of the call is read', async () => {
  const begun: string[] = [];
  const explorer = {
    async explore({ file }: { file: string }) {
      begun.push(file);
      if (begun.length === 1) throw new Error('given up');
      await Bun.sleep(1);
      return 'soup';
    },
  } as unknown as Explorer;
  const entries = Array.from({ length: 9 }, (_, at) => ({ file: `${at}.json` }));
  await expect(readOrAnswer(explorer, entries, undefined, {}, {} as Call)).rejects.toThrow(
    'given up',
  );
  await Bun.sleep(20);
  expect(begun).toHaveLength(4);
});

test('a call beyond the most at once waits until another one ends', async () => {
  const queue = new Queue(2);
  const { signal } = new AbortController();
  await Promise.all([queue.whenFree(signal), queue.whenFree(signal)]);
  let isFree = false;
  const third = queue.whenFree(signal).then(() => (isFree = true));
  await Bun.sleep(5);
  expect(isFree).toBe(false);
  queue.release();
  expect(await third).toBe(true);
});

test('several large files at once each get their answer', async () => {
  const workspace = place();
  const names = ['a.json', 'b.json', 'c.json'];
  for (const name of names)
    writeFileSync(
      path.join(workspace, name),
      JSON.stringify({ name, rows: Array(300_000).fill('salt') }),
    );
  const { signal } = new AbortController();
  const answers = await Promise.all(
    names.map((file) => tool.invoke({ file, paths: ['name'] }, { workspace, signal })),
  );
  expect(answers).toMatchObject(names.map((value) => ({ entries: [{ value }] })));
});

test('a call that is given up leaves the queue at once', async () => {
  const workspace = place();
  const rows = JSON.stringify({ rows: Array(2_000_000).fill('salt') });
  for (const name of ['a.json', 'b.json']) writeFileSync(path.join(workspace, name), rows);
  const ask = (file: string, signal: AbortSignal) =>
    tool.invoke({ file, paths: ['rows[0]'] }, { workspace, signal });
  const order: string[] = [];
  const first = ask('a.json', new AbortController().signal).then(() => order.push('first'));
  const second = new AbortController();
  const given = expect(ask('b.json', second.signal).finally(() => order.push('second'))).rejects;
  setTimeout(() => second.abort(), 50);
  await given.toThrow();
  await first;
  expect(order).toEqual(['second', 'first']);
  // > The queue goes on for whoever asks next.
  expect(await ask('b.json', new AbortController().signal)).toMatchObject({
    entries: [{ value: 'salt' }],
  });
});

test('a section of a Markdown file comes back exactly, with its subsections', async () => {
  const part = (title: string) => `## ${title}\n\n${'The cook tastes the soup. '.repeat(60)}\n\n`;
  const markdown = [
    '---\ntitle: Kitchen\n---\n# Kitchen\n\n',
    part('Soup'),
    // > A fence with an info string does not close the open fence, so the heading stays code.
    '```sh\n# not a heading\n```js\n## Still code\n```\n\n',
    part('**Bread** and `rolls`'),
    '### Crust\n\nGolden.\n\n',
    part('Salt'),
    part('Salt'),
  ].join('');
  const kitchen = (request?: object) => inspect('kitchen.md', markdown, request);
  expect(await kitchen()).toMatchObject({
    lines: markdown.split('\n').length - 1,
    characters: markdown.length,
  });
  expect((await kitchen()).entries.map((entry: { heading: string }) => entry.heading)).toEqual([
    'Kitchen',
    'Soup',
    '**Bread** and `rolls`',
    'Crust',
    'Salt',
    'Salt',
  ]);
  expect(await kitchen({ section: 'crust' })).toMatchObject({
    entries: [{ span: { startLine: 20, endLine: 23 }, value: '### Crust\n\nGolden.\n' }],
  });
  expect((await kitchen({ section: 'bread and rolls' })).entries[0].value).toContain('### Crust');
  expect((await kitchen({ section: 'rolls' })).entries[0].value).toStartWith('## **Bread**');
  expect(await kitchen({ section: 'Salt' })).toMatchObject({
    entries: [{ heading: 'Salt' }, { heading: 'Salt' }],
    diagnostics: [{ code: 'section-ambiguous' }],
  });
  for (const section of ['Pepper', 'Still code'])
    expect((await kitchen({ section })).diagnostics[0].code).toBe('section-missing');
  expect((await kitchen({ paths: ['a'] })).diagnostics[0].code).toBe('markdown-options');
  const lines = { start: 1, end: 3 };
  expect((await kitchen({ lines })).entries[0].value).toBe('---\ntitle: Kitchen\n---');
  expect((await kitchen({ lines, mode: 'structure' })).diagnostics[0].code).toBe('markdown-lines');
  expect(await inspect('plain.md', 'The cook. '.repeat(500))).toMatchObject({
    entries: [],
    diagnostics: [{ code: 'no-headings' }],
  });
});

test('a long section goes on where the first answer stopped', async () => {
  const lines = Array.from({ length: 300 }, (_, index) => `Line ${index} of the long recipe.`);
  const workspace = place();
  writeFileSync(path.join(workspace, 'big.md'), `# Big\n\n${lines.join('\n')}\n`);
  const read: string[] = [];
  let cursor: string | undefined;
  do {
    const { signal } = new AbortController();
    const request = { file: 'big.md', section: 'Big', cursor };
    const answer = (await tool.invoke(request, { workspace, signal })) as any;
    read.push(answer.entries[0].value);
    cursor = answer.cursor;
  } while (cursor);
  expect(read.length).toBeGreaterThan(2);
  expect(read.join('\n')).toBe(`# Big\n\n${lines.join('\n')}`);
});

test('a path reads keys that look like path syntax, and a long text shows its beginning', async () => {
  const schema = '{ "$schema": "https://example.org/schema", "*": 1, "$": 2 }';
  const read = async (value: string) =>
    (await inspect('schema.json', schema, { paths: [value] })).entries[0].value;
  expect(await read('$schema')).toBe('https://example.org/schema');
  expect(await read('$.$schema')).toBe('https://example.org/schema');
  expect(await read('["*"]')).toBe(1);
  expect(await read('["$"]')).toBe(2);
  const note = JSON.stringify({ note: 'x'.repeat(9_000) });
  for (const request of [{ paths: ['note'] }, { paths: ['note'], mode: 'get' }]) {
    const { entries, diagnostics } = await inspect('note.json', note, request);
    expect(entries).toEqual([]);
    expect(diagnostics[0]).toMatchObject({
      code: 'result-budget',
      message: expect.stringContaining('Raise maxOutputTokens'),
      span: { startLine: 1, endLine: 1 },
      length: 9_000,
    });
    expect(diagnostics[0].beginning.length).toBeGreaterThan(2_000);
  }
  const whole = await inspect('note.json', note, { paths: ['note'], maxOutputTokens: 4_000 });
  expect(whole.entries[0].value).toHaveLength(9_000);
});

test('JSONL is a list of its lines, and a log may end in half a line', async () => {
  const log = '{"level":"info","ms":4}\n\n{"level":"error","ms":90}\n{"level":"error","ms":7}\n';
  expect(await inspect('cook.jsonl', log, { paths: ['$[-1].ms'] })).toMatchObject({
    format: 'jsonl',
    entries: [{ path: "$[2]['ms']", span: { startLine: 4, endLine: 4 }, value: 7 }],
  });
  const slow = { mode: 'select', paths: ['$[?(@.level == "error")]'], fields: ['ms'] };
  expect(await inspect('cook.ndjson', log, slow)).toMatchObject({
    entries: [{ span: { startLine: 3 }, row: [90] }, { row: [7] }],
  });
  const sum = { mode: 'aggregate', paths: ['$[*].ms'] };
  expect(await inspect('cook.jsonl', log + '{"level":"in', sum)).toMatchObject({
    entries: [{ aggregate: { count: 3, sum: 101 } }],
    diagnostics: [{ code: 'incomplete-line', message: expect.stringContaining('Line 5') }],
  });
});

test('a CSV file says that its values are text when a query expects numbers', async () => {
  const csv = 'name,price\nsalt,2\nsaffron,90\n';
  const dear = { mode: 'select', paths: ['$.rows[?(@.price > 10)]'], fields: ['name'] };
  expect(await inspect('spices.csv', csv, dear)).toMatchObject({
    entries: [],
    diagnostics: [{ code: 'csv-text', message: expect.stringContaining('"price"') }],
  });
  const numbers = await inspect('spices.csv', csv, {
    ...dear,
    options: { numericColumns: ['price'] },
  });
  expect(numbers).toMatchObject({ entries: [{ row: ['saffron'] }] });
  expect(numbers).not.toHaveProperty('diagnostics');
  expect(
    await inspect('spices.csv', csv, { mode: 'aggregate', paths: ['$.rows[*].price'] }),
  ).toMatchObject({ entries: [{ aggregate: { count: 2 } }], diagnostics: [{ code: 'csv-text' }] });
  // > What the hint promises.
  const profile = await inspect('spices.csv', csv, { mode: 'profile', fields: ['price'] });
  expect(profile.entries[0].profile.fields[0].numeric).toMatchObject({ min: 2, max: 90, mean: 46 });
});

test('XML with a DOCTYPE is read, and nothing that it names is loaded or expanded', async () => {
  const secret = path.join(place(), 'secret.txt');
  writeFileSync(secret, 'the secret recipe');
  const xml = `<?xml version="1.0"?>
<!DOCTYPE menu SYSTEM "file://${secret}" [
  <!ENTITY soup SYSTEM "file://${secret}">
  <!ENTITY salt "salt">
]>
<menu day="&salt;"><dish>&soup; &amp; bread</dish></menu>`;
  const answer = await inspect('menu.xml', xml, { mode: 'get' });
  expect(answer).toMatchObject({
    entries: [
      { value: { attributes: { day: '&salt;' }, content: [{ content: ['&soup; & bread'] }] } },
    ],
    diagnostics: [{ code: 'xml-entities' }],
  });
  expect(JSON.stringify(answer)).not.toContain('the secret recipe');
  expect(await inspect('plain.xml', '<!DOCTYPE r><r>x</r>', { mode: 'get' })).not.toHaveProperty(
    'diagnostics',
  );
});

test('the inputs decide the mode, and a wrong one is an answer', async () => {
  expect(await inspect('a.json', '{"salt":"Sea"}', { match: 'sea' })).toMatchObject({
    entries: [{ path: "$['salt']", value: 'Sea' }],
  });
  expect(await inspect('a.json', '{}', { section: 'x' })).toContain('only to Markdown');
  expect(await inspect('a.json', '{}', { mode: 'find' })).toContain('The mode find needs `match`');
  expect(await inspect('a.json', '{}', { fields: ['a'] })).toContain('select and profile');
  expect(await inspect('a.json', '{}', { options: { document: 1 } })).toContain('only to YAML');
  expect(await inspect('latin.csv', Buffer.from([0x61, 0xe4]), { mode: 'auto' })).toContain(
    'not UTF-8',
  );
  for (const [name, text] of [
    ['a.json', '{"salt":1}'],
    ['a.yaml', 'salt: 1\n'],
    ['a.toml', 'salt = 1\n'],
  ] as const)
    expect(await inspect(name, `\uFEFF${text}`, { paths: ['salt'] })).toMatchObject({
      entries: [{ value: 1 }],
    });
  await expect(tool.invoke({ file: 'a.json', path: 'x' }, {} as never)).rejects.toThrow();
});

test('the tool reads beside and outside the project and names a missing file', async () => {
  const base = place();
  const workspace = path.join(base, 'project');
  mkdirSync(workspace);
  writeFileSync(path.join(workspace, 'pantry.toml'), 'salt = "fine"\n');
  writeFileSync(path.join(base, 'export.json'), '{"salt":"coarse"}');
  const { signal } = new AbortController();
  const ask = (request: object) => tool.invoke(request, { workspace, signal });
  expect(await ask({ file: 'pantry.toml', paths: ['salt'] })).toMatchObject({
    file: 'pantry.toml',
    entries: [{ value: 'fine' }],
  });
  expect(await ask({ file: path.join(workspace, 'pantry.toml') })).toBe('salt = "fine"\n');
  expect(await ask({ file: '../export.json', paths: ['salt'] })).toMatchObject({
    entries: [{ value: 'coarse' }],
  });
  expect(await ask({ file: 'sugar.json' })).toBe('There is no file at sugar.json.');
  expect(await ask({ file: '.' })).toBe(
    '. has 1 text file, and none holds code. List them with Glob.',
  );
  expect(await ask({ file: 'a\0.json' })).toBe('a\0.json cannot be read.');
});

// == What the hooks share

test('the input of a hook is read field by field, and a wrong one is refused', () => {
  const sent = {
    ...{ cwd: '/menu', session_id: 'a-1', tool_name: 'Grep', hook_event_name: 'PostToolUse' },
    tool_input: { pattern: 'soup', output_mode: 'content', head_limit: 5 },
  };
  const read = (change: object) => readEvent(JSON.stringify({ ...sent, ...change }));
  expect(read({ transcript_path: '/record' })).toEqual({
    ...{ cwd: '/menu', session_id: 'a-1', tool_name: 'Grep', transcript_path: '/record' },
    tool_input: { pattern: 'soup', path: undefined, command: undefined },
  });
  for (const [change, reason] of [
    [{ cwd: '' }, 'no usable cwd'],
    [{ cwd: undefined }, 'no usable cwd'],
    [{ session_id: '../up' }, 'no usable session_id'],
    [{ tool_name: undefined }, 'no usable tool_name'],
    [{ transcript_path: 7 }, 'transcript_path in The input of the hook is no text'],
    [{ tool_input: undefined }, 'tool_input has no fields'],
    [{ tool_input: { command: ['ls'] } }, 'command in tool_input is no text'],
  ] as const)
    expect(() => read(change)).toThrow(reason);
  for (const input of ['null', '"soup"', '']) expect(() => readEvent(input)).toThrow();
});

test('a hint is shown once, and never to who has called the tool', () => {
  const marks = place();
  const record = path.join(marks, 'record.jsonl');
  const sent = { session_id: 'one', transcript_path: record };
  writeFileSync(record, '{"tools":[{"name":"mcp__pantry__stir"}]}\n');
  const mark = markOf(marks, 'hint', sent)!;
  expect(isFirst(mark, sent, 'stir')).toBe(true);
  expect(isFirst(mark, sent, 'stir')).toBe(false);
  expect(markOf(marks, 'hint', sent)).toBeUndefined();
  writeFileSync(record, '{"type":"tool_use","id":"t1","name":"mcp__pantry__stir"}\n');
  const other = { ...sent, session_id: 'two' };
  expect(isFirst(markOf(marks, 'hint', other)!, other, 'stir')).toBe(false);
  // > A harness may not name a record.
  for (const [session_id, transcript_path] of [['three', ''], ['four']] as const) {
    const alone = { session_id: session_id!, transcript_path };
    expect(isFirst(markOf(marks, 'hint', alone)!, alone, 'stir')).toBe(true);
  }
  // > The record can be long, so the answer is kept.
  expect(markOf(marks, 'hint', other)).toBeUndefined();
});
