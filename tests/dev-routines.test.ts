import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listDevRoutines } from '../src/dev-routines/list.js';
import { createRun } from '../src/place/run.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

/** What `just --list --list-submodules` prints for recipes, a long comment, groups and a module. */
const recipes = `Available recipes:
    clean                    # Remove build artifacts
    lock *ARGS               # Create the lock file
    # Stage the release assets without publishing them.
    stage tag destination="release/assets"

    [Checks]
    check
    test *ARGS               # Run the tests

    [Evals]
    eval:
        [Evals]
        all                  # Run every eval
        probe name
`;

/** A repository with these files. `just` is the installed one, missing, or a stand-in. */
function repository(
  files: Record<string, string>,
  just: 'installed' | 'missing' | { prints: string } | { fails: string } = 'installed',
) {
  const base = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(base);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
    writeFileSync(path.join(base, file), text);
  };
  for (const [file, text] of Object.entries(files)) write(`repo/${file}`, text);
  mkdirSync(path.join(base, 'bin'), { recursive: true });
  if (typeof just === 'object') {
    write('said', 'prints' in just ? just.prints : just.fails);
    const said = `cat '${path.join(base, 'said')}'`;
    write('bin/just', `#!/bin/sh\n${'prints' in just ? said : `${said} >&2; exit 1`}\n`);
    chmodSync(path.join(base, 'bin/just'), 0o755);
  }
  const PATH =
    just === 'missing' ? path.join(base, 'bin') : `${path.join(base, 'bin')}:${process.env.PATH}`;
  const run = createRun({ ...process.env, PATH }, false);
  const list = (options: { filter?: string; budget?: number; folder?: string } = {}) =>
    listDevRoutines({
      run,
      place: { directory: path.join(base, 'repo', options.folder ?? '') },
      signal: new AbortController().signal,
      ...options,
    });
  return { list, at: (file: string) => path.join(base, 'repo', file) };
}

const opening = 'Dev routines in this repository. Check here before you write a script.';

test.skipIf(!Bun.which('just'))(
  'lists the recipes of a real justfile and runs none of its code',
  async () => {
    const { list, at } = repository({
      justfile: [
        'set dotenv-load',
        'made := `touch ran`',
        'mod prep',
        "mod pans 'tools/just/pans.just'",
        '',
        '# Serve the soup',
        "[group('Cook')]",
        'serve host="localhost" *ARGS:',
        '    echo {{made}}',
        '',
        '[private]',
        'hidden:',
        '    echo no',
        '',
      ].join('\n'),
      'prep/mod.just': 'mod sink\n\n# Peel things\npeel:\n    echo peel\n',
      'tools/just/pans.just': 'scrub:\n    echo scrub\n',
      'tools/just/package.json': '{ "scripts": { "shine": "x" } }',
      'prep/sink/mod.just': "[group('Water')]\nrinse times='2':\n    echo rinse\n",
      'prep/package.json': '{ "scripts": { "dev": "vite" } }',
      '.env': 'PASSWORD=hunter2\n',
    });
    expect((await list())?.text.split('\n')).toEqual([
      opening,
      'justfile, run with: just <recipe>',
      '    pans: (tools/just/pans.just)',
      '        pans scrub',
      '    prep: (prep/mod.just)',
      '        prep peel  # Peel things',
      '        sink: (prep/sink/mod.just)',
      '            [Water]',
      "            prep sink rinse times='2'",
      '    [Cook]',
      '    serve host="localhost" *ARGS  # Serve the soup',
      'tools/just/package.json, run with: npm run <script>, in tools/just/',
      '    shine',
      'prep/package.json, run with: npm run <script>, in prep/',
      '    dev',
    ]);
    expect(existsSync(at('ran'))).toBe(false);
  },
);

test('lists package scripts and the scripts that agents keep', async () => {
  const { list } = repository({
    'package.json': '{ "packageManager": "bun@1.4.4", "scripts": { "check": "tsc", "test": "x" } }',
    'agents/dev/probe.sh': '#!/bin/sh\n# Measure how long the server takes to start.\nset -e\n',
    'agents/dev/report.py':
      '#!/usr/bin/env -S uv run --script\n# /// script\n# dependencies = []\n# ///\n"""Summarize the eval results."""\n',
    'agents/dev/plain.sh': '#!/bin/sh\nset -e\n# Not a description, the code has started.\n',
    'agents/dev/README.md': 'Notes.\n',
  });
  expect(await list()).toEqual({
    shortened: false,
    text: [
      opening,
      'package.json, run with: bun run <script>',
      '    check, test',
      'agents/dev/, run with: agents/dev/<file>',
      '    plain.sh',
      '    probe.sh  # Measure how long the server takes to start.',
      '    report.py  # Summarize the eval results.',
    ].join('\n'),
  });
});

test('lists every agent script of a large folder', async () => {
  const names = Array.from({ length: 45 }, (_, index) => `step-${index + 11}.sh`);
  const { list } = repository(
    Object.fromEntries(names.map((name) => [`agents/dev/${name}`, '#!/bin/sh\n'])),
  );
  const lines = (await list())?.text.split('\n') ?? [];
  expect(lines.slice(2).map((line) => line.trim())).toEqual(names);
});

test('says that just was not found instead of listing no recipes', async () => {
  const { list } = repository({ justfile: 'check:\n    true\n' }, 'missing');
  expect((await list())?.text).toContain(
    'justfile: unknown. `just` was not found. The pantry searched the PATH it was started with.',
  );
});

test('says why a justfile cannot be listed, in one line', async () => {
  const { list } = repository(
    { justfile: 'a:\n  echo {{\n' },
    { fails: 'error: Unterminated interpolation\n ——▶ justfile:2:8\n' },
  );
  const text = (await list())?.text;
  expect(text).toContain('justfile: unknown. `just --list` failed: error: Unterminated');
  expect(text).not.toContain('——▶');
});

test('reports an unreadable package file as unknown', async () => {
  const { list } = repository({ 'package.json': '{ "scripts": ' });
  expect((await list())?.text).toContain('package.json: unknown. It is not a valid package file.');
});

test('reports a folder that cannot be read, also for its justfile', async () => {
  const { list, at } = repository({ justfile: 'check:\n    true\n' }, { prints: recipes });
  chmodSync(at(''), 0);
  try {
    expect((await list())?.text.split('\n')).toEqual([
      opening,
      'justfile: unknown. The folder cannot be read.',
      'package.json: unknown. It cannot be read.',
      'agents/dev/: unknown. It cannot be read.',
    ]);
  } finally {
    chmodSync(at(''), 0o755); // < The clean-up has to read it.
  }
});

test('finds nothing in a folder without dev routines, even below another project', async () => {
  const { list } = repository({ justfile: 'x', 'inner/notes.md': 'x' }, { prints: recipes });
  expect(await list({ folder: 'inner' })).toBeUndefined();
});

test.skipIf(!Bun.which('just'))(
  'shows the dev routines of the session folder first, then those of the repository',
  async () => {
    const { list, at } = repository({
      '.git': 'gitdir: elsewhere', // < A linked worktree has a file here in place of a folder.
      justfile: 'mod oven\n\ncheck:\n    true\n',
      'bun.lock': '',
      'package.json': '{ "scripts": { "dev": "x" } }',
      'agents/dev/probe.sh': '#!/bin/sh\n',
      'oven/justfile': 'heat:\n    true\n',
      'oven/package.json': '{ "scripts": { "bake": "x" } }',
      'oven/trays/notes.md': 'x',
    });
    const ofRoot = [
      'justfile, run with: just <recipe>',
      '    check',
      '    oven: (oven/justfile)',
      '        oven heat',
      'package.json, run with: bun run <script>',
      '    dev',
    ];
    const ofModule = ['oven/package.json, run with: bun run <script>, in oven/', '    bake'];
    const ofAgents = ['agents/dev/, run with: agents/dev/<file>', '    probe.sh'];
    const start = (folder: string) => [
      opening,
      `This session is in ${folder}/. Run a command from the root with: cd "${at('')}"; <command>`,
    ];
    const lines = async (folder: string) => (await list({ folder }))?.text.split('\n');
    expect(await lines('')).toEqual([opening, ...ofRoot, ...ofModule, ...ofAgents]);
    expect(await lines('oven')).toEqual([
      ...start('oven'),
      'oven/justfile, run with: just <recipe>, in oven/',
      '    heat',
      ...ofModule,
      ...ofRoot,
      ...ofAgents,
    ]);
    expect(await lines('oven/trays')).toEqual([
      ...start('oven/trays'),
      ...ofRoot,
      ...ofModule,
      ...ofAgents,
    ]);
  },
);

test('leaves out comments, then parameters, to stay within the budget', async () => {
  const { list } = repository({ justfile: 'x' }, { prints: recipes });
  const full = (await list())!;
  expect(full.shortened).toBe(false);
  expect(full.text).toContain('    lock *ARGS  # Create the lock file');
  expect(full.text).toContain(
    '    stage tag destination="release/assets"  # Stage the release assets',
  );

  const signatures = (await list({ budget: full.text.length - 1 }))!;
  expect(signatures.shortened).toBe(true);
  expect(signatures.text).toContain('    lock *ARGS\n');
  expect(signatures.text).not.toContain('Create the lock file');

  const names = (await list({ budget: signatures.text.length - 1 }))!;
  expect(names.text.split('\n').slice(1, -1)).toEqual([
    'justfile, run with: just <recipe>',
    '    clean, lock, stage',
    '    [Checks] check, test',
    '    [Evals]',
    '    eval:',
    '        [Evals] eval all, eval probe',
  ]);

  const cut = (await list({ budget: 180 }))!;
  expect(cut.text.length).toBeLessThanOrEqual(180);
  expect(cut.text).toEndWith('The list is cut here. A filter shows the rest.');
});

test('a filter keeps the matching dev routines with their headings', async () => {
  const { list } = repository(
    { justfile: 'x', 'package.json': '{ "scripts": { "probe-all": "x", "dev": "x" } }' },
    { prints: recipes },
  );
  expect((await list({ filter: 'Probe' }))?.text.split('\n')).toEqual([
    opening,
    'justfile, run with: just <recipe>',
    '    [Evals]',
    '    eval:',
    '        [Evals]',
    '        eval probe name',
    'package.json, run with: npm run <script>',
    '    probe-all',
  ]);
  expect((await list({ filter: 'checks' }))?.text).toContain(
    '    [Checks]\n    check\n    test *ARGS  # Run the tests',
  );
  expect((await list({ filter: 'release assets' }))?.text).toContain('    stage tag');
  expect((await list({ filter: 'package.json' }))?.text).toContain('    probe-all, dev');
  expect(await list({ filter: 'braise' })).toEqual({
    text: 'No dev routine matches "braise".',
    shortened: false,
  });
});
