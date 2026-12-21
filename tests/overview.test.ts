import { afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { overviewText, readOverview, skippedParts } from '../src/overview/overview.js';
import { describe as describeSystem } from '../src/overview/system.js';
import { createOverviewTool } from '../src/overview/tool.js';
import { namesIn, stepsIn } from '../src/overview/variables.js';
import { createRun } from '../src/place/run.js';
import { answering } from './answering.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});
const { signal } = new AbortController();

/** A repository with these files, on a system that has only these programs besides a shell. */
function repository(files: Record<string, string>, programs: string[] = []) {
  const base = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(base);
  for (const [file, text] of Object.entries({ '.git': 'gitdir: elsewhere', ...files })) {
    mkdirSync(path.dirname(path.join(base, 'repo', file)), { recursive: true });
    writeFileSync(path.join(base, 'repo', file), text);
  }
  mkdirSync(path.join(base, 'bin'));
  for (const name of programs) {
    writeFileSync(path.join(base, 'bin', name), '#!/bin/sh\nexit 1\n');
    chmodSync(path.join(base, 'bin', name), 0o755);
  }
  execFileSync('ln', ['-s', Bun.which('sh')!, path.join(base, 'bin/sh')]);
  const run = createRun({ PATH: path.join(base, 'bin') }, false);
  const at = (folder = '') => path.join(base, 'repo', folder);
  /** The parts after the heading with the system. */
  const show = async ({ folder = '', filter = '', budget = 20_000, skip = '' } = {}) => {
    const place = { directory: at(folder) };
    const overview = await readOverview({ run, place, signal, skip: skippedParts(skip).skip });
    const { text, shortened } = overviewText(overview!, { filter, budget });
    const [heading, ...parts] = text.split('\n\n');
    expect(heading).toStartWith('Overview of this repository and its environment.\nSystem: ');
    return { heading, parts: parts.map((part) => part.split('\n')), text, shortened };
  };
  return { show, run, at };
}

test('says that the session is inside WSL, where an agent may not notice it', () => {
  const linux = 'Fedora Linux 44';
  const inWsl = describeSystem({ platform: 'linux', insideWsl: true, linux });
  expect(inWsl).toStartWith('System: Fedora Linux 44 inside WSL on a Windows computer. ');
  expect(describeSystem({ platform: 'linux', insideWsl: false, linux })).toBe(
    'System: Fedora Linux 44.',
  );
  expect(describeSystem({ platform: 'darwin', insideWsl: false })).toBe('System: macOS.');
  expect(
    describeSystem({ platform: 'win32', insideWsl: false, linux, windows: 'Windows 11 Pro' }),
  ).toBe('System: Windows 11 Pro.');
});

test('names the programs that are there and those that are not, and starts none', async () => {
  const { show } = repository({}, ['git', 'just', 'direnv']);
  const { parts } = await show();
  expect(parts).toHaveLength(1);
  expect(parts[0]![0]).toBe('Programs found: git, just, direnv');
  expect(parts[0]![1]).toStartWith('Not found: gh, make, python3, python, uv, ');
  expect((await show({ filter: 'just' })).parts[0]).toEqual(['Programs found: just']);
});

test('names the variables of a repository and never a value', async () => {
  const { show } = repository(
    {
      '.envrc': [
        'PATH_add bin',
        'export KITCHEN_ROOT="$PWD"',
        'secret_helper=hunter1',
        'export SOUP_TOKEN="$(op read "op://kitchen/soup/hunter2")"',
        'layout_uv() {',
        '    export UV_PROJECT_ENVIRONMENT="$PWD/.venv"',
        '    source "$UV_PROJECT_ENVIRONMENT"/bin/activate',
        '}',
        'layout_uv',
        'dotenv_if_exists ./.env # the rest',
        'dotenv_if_exists .env.missing',
        'use_vault() { true; }',
        'use_vault hunter6',
        'use_hunter10',
        'use hunter7',
        'use node 22',
        'source_env hunter8',
        'dotenv "bin/my hunter9"',
        'source_env ../bin/sh',
      ].join('\n'),
      '.env': "OVEN_PASSWORD='hunter3'\n# OLD_PASSWORD=hunter4\nOVEN_HEAT=200\n",
      '.env.example': 'OVEN_PASSWORD=\nOVEN_HEAT=\nOVEN_DOOR=hunter5\n',
      '.environment/notes.txt': 'x',
      'bin/cook': 'x',
    },
    ['direnv'],
  );
  const { parts, text } = await show({ skip: 'programs' });
  expect(parts).toEqual([
    [
      'Environment variables by file. Values are left out, because they can be secret. Do not print these files.',
      '.envrc: KITCHEN_ROOT, SOUP_TOKEN, UV_PROJECT_ENVIRONMENT',
      '    runs PATH_add bin; layout_uv; dotenv_if_exists ./.env; use_vault; use_…; use; use node',
      '.env: OVEN_PASSWORD, OVEN_HEAT',
      '.env.example also names OVEN_DOOR. No file above sets it.',
      expect.stringContaining('direnv exec . <command>'),
    ],
  ]);
  expect(text).not.toContain('hunter');
  expect((await show({ skip: 'programs', filter: 'oven_h' })).parts[0]).toContain(
    '.env: OVEN_HEAT',
  );
});

test('takes no part of a secret for a name', () => {
  const key = ['-----BEGIN PRIVATE KEY-----', 'QUJDREVG=', 'hunter2=', '-----END PRIVATE KEY-----'];
  const before = 'FIRST=1';
  const after = 'LAST=1';
  const named = (...lines: string[]) =>
    namesIn([before, ...lines, after].join('\n'), false).names.join(' ');
  expect(named(`KEY="${key.join('\n')}"`)).toBe('FIRST KEY LAST');
  expect(named(`KEY='${key.join('\n')}'`)).toBe('FIRST KEY LAST');
  expect(named(`KEY=${key.join('\n')}`)).toBe('FIRST KEY LAST'); // < Without quotes.
  expect(named('KEY="a \\" b', 'HUNTER=2', 'c"')).toBe('FIRST KEY LAST');
  expect(named('KEY=x', 'aGVsbG8gd29ybGQ=')).toBe('FIRST KEY LAST');
  expect(named('KEY=x', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP====')).toBe('FIRST KEY LAST');
  expect(named('KEY="never closed', 'HUNTER=2')).toBe('FIRST KEY'); // < Rather too few names.
  expect(named("KEY=$'a", "HUNTER=2'")).toBe('FIRST KEY LAST');
  // > Bash reads the second line as a part of the value, and other programs do not.
  const unclear = { names: ['KEY', 'LAST'], unclear: 1 };
  expect(namesIn('KEY=a"b\nHUNTER=x"\nLAST=1', false)).toEqual(unclear);
  expect(named("KEY='a'", 'SOUP=b\r', 'SALT=c')).toBe('FIRST KEY SOUP SALT LAST');
});

test('takes nothing from a value of a script that goes on over several lines', () => {
  const inside = ['use_flake', 'use flake', 'export HUNTER=2'];
  const spread: [start: string, end: string][] = [
    ...([
      ['"', '"'],
      ["'", "'"],
      ["$'", "'"],
      ['abc"', '"'],
      ['"a""', '"'],
    ] as [string, string][]),
    ...([
      ['"\\""\'', "'"],
      ['"$(echo \'a"b\')', '"'],
      ['$(', ')'],
      ['`', '`'],
    ] as [string, string][]),
    ...([
      ["$(cat <<'END-KEY'", 'END-KEY\n)'],
      ['$(cat <<-END', '\tEND\n)'],
    ] as [string, string][]),
    ['${X:-abc', '}'],
    ['"${X:-it\'s', '}"'],
    ["$$'\\", "'"],
    ['\\ #"', '"'],
    ['$((1 + 2))#"', '"'],
    ['a\r#"', '"'],
    ['"<<E"\'', "E\n'"],
    ['$(cat <<E"ND"', 'E\nexport HUNTER=3\nEND\n)'],
    ['$(cat <<END\r', 'END\nexport HUNTER=3\nEND\r\n)'],
    ['$(cat <<"E\\"ND"', 'E\\ND\nexport HUNTER=3\nE"ND\n)'],
    ['$(cat <<A <<B', 'A\nexport HUNTER=3\nB\n)'],
    ['$(cat <<END', '  END\nexport HUNTER=3\nEND\n)'],
  ];
  for (const [start, end] of spread) {
    const script = ['export A=1', `export KEY=${start}`, ...inside, end, 'export B=1'].join('\n');
    expect([start, namesIn(script, true).names, stepsIn(script)]).toEqual([
      start,
      ['A', 'KEY', 'B'],
      [],
    ]);
  }
  expect(namesIn('export KEY=a\\\nHUNTER=2\nexport B=1', true).names).toEqual(['KEY', 'B']);
  const spaced = "read -r -d '' KEY <<'END OF'\nexport HUNTER=2\nEND OF\nexport B=1";
  expect(namesIn(spaced, true).names).toEqual(['B']);
  expect(stepsIn('KEYS=(\nuse flake\n)\nlog "it\nuse flake"\nuse nix # it\'s\nuse go')).toEqual([
    { command: 'use', given: 'nix' },
    { command: 'use', given: 'go' },
  ]);
  expect(
    namesIn('export A B # both\ncat <<END\nexport C=1\nEND\ncat <<<x\nexport D=1', true).names,
  ).toEqual(['A', 'B', 'D']);
});

test('does not read a pipe, because a password manager would ask a person', async () => {
  const { show, at } = repository({});
  execFileSync('mkfifo', [at('.env')]);
  expect((await show({ skip: 'programs' })).parts[0]).toContain(
    '.env: not read, not a regular file.',
  );
});

const docs = {
  'docs/README.md': '# Docs\n\n# Table of Contents\n\n## Rules\n',
  'docs/Pots.md': '## Table of contents\n\n# 1. Pots\n\n# 2. Lids\n',
  'docs/Soup.md':
    '---\nname: x\n---\n# Soup\n\n## 🥕 [Peel](x.md) `first`\n\n### Deep\n\n## Cook\n',
  'docs/guides/oven.md':
    '# Heat the oven\n\ntext\n\n# Clean it\n\n## With salt\n\n```\n# code\n```\n',
  'docs/guides/menu.pdf': 'x',
  'docs/logo.svg': 'x',
};

test('lists the documents with the sections that their names do not tell', async () => {
  const { show } = repository(docs);
  const { parts, shortened } = await show({ skip: 'programs' });
  expect(shortened).toBe(false);
  expect(parts).toEqual([
    [
      'Documents with their sections. To read one section, call file_inspect with `file` and `section`.',
      'docs/README.md: Docs; Rules',
      'docs/Pots.md: 2. Lids',
      'docs/Soup.md: 🥕 Peel first; Cook',
      'docs/guides/menu.pdf',
      'docs/guides/oven.md: Heat the oven; Clean it; With salt',
    ],
  ]);
  const found = async (filter: string) => (await show({ skip: 'programs', filter })).parts;
  const none = (filter: string) => [`No dev routine matches "${filter}".`];
  expect(await found('PEEL')).toEqual([
    none('PEEL'),
    [parts[0]![0]!, 'docs/Soup.md: 🥕 Peel first'],
  ]);
  expect(await found('guides/')).toEqual([none('guides/'), [parts[0]![0]!, ...parts[0]!.slice(4)]]);
  expect(await found('braise')).toEqual([none('braise')]);
  expect((await show({ skip: 'programs, routines', filter: 'braise' })).parts).toEqual([]);
});

test('shortens the documents before the dev routines when space is short', async () => {
  const scripts = '{ "scripts": { "simmer": "x", "stir": "x" } }';
  const { show } = repository({ ...docs, 'package.json': scripts });
  const full = await show({ skip: 'programs' });
  const routines = full.parts[0];
  expect(routines?.at(-1)).toBe('    simmer, stir');

  const top = await show({ skip: 'programs', budget: full.text.length - 1 });
  expect(top.parts).toEqual([
    routines!,
    expect.arrayContaining([
      'docs/README.md: Docs; Rules',
      'docs/guides/oven.md: Heat the oven; Clean it',
    ]),
  ]);
  expect(top.shortened).toBe(true);

  const names = await show({ skip: 'programs', budget: full.heading!.length + 260 });
  expect(names.parts).toEqual([
    routines!,
    ['Documents:', 'docs/: README.md, Pots.md, Soup.md', 'docs/guides/: menu.pdf, oven.md'],
  ]);
  const cut = await show({ skip: 'programs', budget: full.heading!.length + 192 });
  expect(cut.parts[0]).toEqual(routines!);
  expect(cut.parts[1]?.at(-1)).toBe('More documents are not listed.');
});

test('a session in a subfolder sees its own folder first, and what the root has', async () => {
  const { show, at } = repository({
    'package.json': '{ "scripts": { "serve": "x" } }',
    'docs/menu.md': 'x',
    'oven/package.json': '{ "scripts": { "heat": "x" } }',
    'oven/docs/trays.md': 'x',
    'oven/.env': 'HEAT=1\n',
  });
  const { heading, parts } = await show({ folder: 'oven', skip: 'programs' });
  expect(heading).toEndWith(
    `\nThis session is in oven/. Run a command from the root with: cd "${at()}"; <command>`.replace(
      /\/"; /,
      '"; ',
    ),
  );
  expect(parts.map((lines) => lines.slice(1))).toEqual([
    ['oven/.env: HEAT'],
    [
      ...['oven/package.json, run with: npm run <script>, in oven/', '    heat'],
      ...['package.json, run with: npm run <script>', '    serve'],
    ],
    ['oven/docs/trays.md', 'docs/menu.md'],
  ]);
});

test('many variables leave room for the dev routines', async () => {
  const names = (file: number) =>
    Array.from({ length: 60 }, (_, index) => `KITCHEN_${file}_NAME_${index}=1`).join('\n');
  const { show } = repository({
    ...Object.fromEntries(Array.from({ length: 30 }, (_, file) => [`.env.${file}`, names(file)])),
    'package.json': '{ "scripts": { "simmer": "x" } }',
  });
  const { parts, text, shortened } = await show({ skip: 'programs', budget: 5000 });
  expect(text.length).toBeLessThanOrEqual(5000);
  expect(shortened).toBe(true);
  expect(parts[0]?.at(-1)).toBe('More variables are not listed.');
  expect(parts[1]?.at(-1)).toBe('    simmer');
});

test('the tool says when it looked for dev routines and found none', async () => {
  const { run, at } = repository({ 'bin/oven': 'x'.repeat(300 * 1024) });
  const call = (input = {}) =>
    answering(createOverviewTool(run, {})).invoke(input, {
      workspace: at(),
      signal,
    }) as Promise<string>;
  expect(await call()).toContain(`No dev routines were found in ${at()} or at the root`);
  expect(await call({ filter: 'soup' })).toContain('No dev routine matches "soup".');
});

test('the tool does not take an unreadable folder for a missing one', async () => {
  const { run, at } = repository({ 'docs/menu.md': '# Menu\n' });
  chmodSync(at('docs'), 0o000);
  const ask = answering(createOverviewTool(run, {})).invoke(
    { parts: ['docs'] },
    { workspace: at(), signal },
  ) as Promise<string>;
  const text = await ask.finally(() => chmodSync(at('docs'), 0o755));
  expect(text).toContain('Not readable, so their documents are missing here: docs/.');
  expect(text).not.toContain('No folder');
});

test('each part can be switched off, and the tool says so', async () => {
  const { run, at } = repository({ ...docs, '.env': 'SALT=1\n' });
  const call = (skip?: string, input = {}) =>
    answering(createOverviewTool(run, { PANTRY_OVERVIEW_SKIP: skip })).invoke(input, {
      workspace: at(),
      signal,
    }) as Promise<string>;
  const all = await call();
  for (const text of ['Not found: ', '.env: SALT', 'docs/Soup.md']) expect(all).toContain(text);
  const less = await call('docs, Programs,dishes');
  for (const text of ['Not found: ', 'docs/Soup.md']) expect(less).not.toContain(text);
  expect(less).toContain('.env: SALT');
  expect(less).toContain('Switched off with PANTRY_OVERVIEW_SKIP: docs, programs.');
  expect(less).toEndWith('PANTRY_OVERVIEW_SKIP names no known part: dishes.');
  expect(await call('', { checkout: at('missing') })).toEndWith('does not exist.');
  // > Who names a part gets it, also when it is switched off for everybody who does not ask.
  const asked = await call('docs, programs, dishes', { parts: ['docs'] });
  expect(asked).toContain('docs/Soup.md');
  for (const text of ['Not found: ', '.env: SALT', 'PANTRY_OVERVIEW_SKIP'])
    expect(asked).not.toContain(text);
});

test('the tool shows only the parts that it is asked for, with more room for each', async () => {
  const names = Array.from({ length: 300 }, (_, index) => `KITCHEN_SHELF_NAME_${index}`);
  const { run, at } = repository({ ...docs, '.env': names.map((name) => `${name}=1`).join('\n') });
  const call = async (input: object) => {
    const context = { workspace: at(), signal };
    return (await answering(createOverviewTool(run, {})).invoke(input, context)) as string;
  };
  const opening = /^Overview of this repository and its environment\.\nSystem: .*(?:\n.*)?\n\n/;
  const variables = await call({ parts: ['variables'] });
  expect(variables).toMatch(opening);
  expect(variables.replace(opening, '')).toStartWith('Environment variables by file.');
  expect(variables).toContain(names.at(-1)!);
  for (const text of ['Not found: ', 'docs/Soup.md', 'dev routine', 'shortened'])
    expect(variables).not.toContain(text);
  // > Together with the other parts, the same names have to share the room.
  const all = await call({});
  expect(all).toContain('KITCHEN_SHELF_NAME_39 and 260 more');
  expect(all).not.toContain('State of this repository');
  for (const parts of [[], ['dishes']]) await expect(call({ parts })).rejects.toThrow();
});

test('the tool says how to see more when its answer is shortened', async () => {
  const headings = Array.from({ length: 100 }, (_, index) => `# Dish number ${index}\n`).join('');
  const names = Array.from({ length: 20 }, (_, index) => `docs/menu-${index}.md`);
  const { run, at } = repository(Object.fromEntries(names.map((name) => [name, headings])));
  const call = (input: object) =>
    answering(createOverviewTool(run, {})).invoke(input, {
      workspace: at(),
      signal,
    }) as Promise<string>;
  const note = 'This answer is shortened. Fewer `parts` or a narrower `filter` show more of it.';
  expect(await call({ parts: ['docs'] })).toEndWith(note);
  expect(await call({ parts: ['docs'], filter: 'menu-7.md' })).toEndWith('Dish number 99');
});

test('a part that has nothing to show says so when it is asked for', async () => {
  const { run, at } = repository({}, ['git']);
  const filled = repository({ ...docs, '.env': 'SALT=1\n' });
  const ask = async (place: typeof filled, input: object) => {
    const context = { workspace: place.at(), signal };
    const text = await answering(createOverviewTool(place.run, {})).invoke(input, context);
    return (text as string).split('\n\n').slice(1);
  };
  const where = `in ${at()} or at the root of its repository`;
  expect(await ask({ ...filled, run, at }, { parts: ['variables', 'docs', 'routines'] })).toEqual([
    `No variables were found in an \`.envrc\` or \`.env\` file ${where}.`,
    `No folder \`docs/\`, \`doc/\` or \`documentation/\` with documents was found ${where}.`,
    expect.stringContaining(`No dev routines were found ${where}: `),
  ]);
  const parts = ['programs', 'variables', 'docs'];
  expect(await ask(filled, { parts, filter: 'saffron' })).toEqual([
    'The overview looks for no program like "saffron". Look for it with your shell tool.',
    'No variable matches "saffron".',
    'No document or heading matches "saffron".',
  ]);
  const many = Array.from({ length: 152 }, (_, index) => [`docs/menu-${index}.md`, '']);
  expect(await ask(repository(Object.fromEntries(many)), { parts, filter: 'saffron' })).toContain(
    'No document or heading matches "saffron". 2 more documents were not looked at.',
  );
  expect(await ask(filled, { parts: ['state'] })).toEqual([
    expect.stringContaining(`The state of ${filled.at()} has nothing to show. Git was not found`),
  ]);
});
