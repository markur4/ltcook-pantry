/** What Git knows in `file_inspect`: changes, commits and files as they were. */
import { afterEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createFileInspectTool } from '../src/files/tool.js';
import { cleanKitchens, kitchen, withGit } from './kitchen.js';
import { Refusal } from '../src/tools/tool.js';
import { answering } from './answering.js';

afterEach(cleanKitchens);

function inspected() {
  const place = kitchen({ gh: false });
  const { git, write } = place;
  const tool = answering(createFileInspectTool({ run: place.run, node: Bun.which('node')! }));
  return {
    ...place,
    tool,
    ask: (file: string | string[], more: object = {}, workspace = place.repo) =>
      tool.invoke(
        { file, ...more },
        { workspace, signal: new AbortController().signal },
      ) as Promise<string>,
    /** Writes files and commits them. Returns the commit. */
    commit: (message: string, files: Record<string, string> = {}) => {
      for (const [file, text] of Object.entries(files)) write(file, text);
      git('add', '--all');
      git('commit', '--quiet', '--allow-empty', '-m', message);
      return git('rev-parse', 'HEAD');
    },
  };
}

const oven = (heat: string, rest = '') => `import { fire } from './fire.js';

export class Oven {
  warm(to: number) {
    const start = this.heat;
    // stir slowly
    // and wait
    // and wait more
    // and sing
    this.heat = ${heat};
    return start;
  }

  cool() {
    this.heat = 0;
  }
}
${rest}`;

test('a branch comes back as its commits, its files and each change inside its whole method', async () => {
  const { git, commit, ask, write, repo } = inspected();
  commit('build an oven', { 'src/oven.ts': oven('to') });
  git('switch', '--quiet', '-c', 'hot');
  const first = commit('make it hotter\n\nIt was cold.', { 'src/oven.ts': oven('to * 2') });
  commit('tell the cook', { 'docs/guide.md': '# Oven\n\nIt is hot.\n' });
  git('switch', '--quiet', 'main');
  commit('wash up', { 'menu.md': 'salad\n' });
  git('switch', '--quiet', 'hot');
  const answer = await ask('main...HEAD');
  const [title, ...lines] = answer.split('\n');
  expect(title).toMatch(
    /^main\.\.\.HEAD, checkout \S+\/menu \(on hot\): what HEAD changed since it left main at [0-9a-f]{9}\. 2 commits, 2 files, \+4 -1\.$/,
  );
  expect(title).toContain(repo);
  expect(answer).toMatch(
    /\n[0-9a-f]{7,} \d{4}-\d\d-\d\d Cook: make it hotter\n    It was cold\.\n/,
  );
  expect(answer).toContain('\nFiles\nsrc/oven.ts +1 -1\ndocs/guide.md +3 -0 (new)\n');
  // > The method is whole, and the one beside it is left out.
  expect(lines.slice(lines.indexOf('--- src/oven.ts +1 -1'), -1).join('\n')).toStartWith(
    [
      '--- src/oven.ts +1 -1',
      '4-12 Oven.warm',
      '4 |   warm(to: number) {',
      '5 |     const start = this.heat;',
      '6 |     // stir slowly',
      '7 |     // and wait',
      '8 |     // and wait more',
      '9 |     // and sing',
      '-     this.heat = to;',
      '10 +     this.heat = to * 2;',
      '11 |     return start;',
      '12 |   }',
      '13 | ',
      '',
      '--- docs/guide.md +3 -0 (new)',
    ].join('\n'),
  );
  expect(answer).not.toContain('cool()');
  expect(answer).not.toContain('salad');
  expect(answer).toContain('This is complete.');
  expect(answer).toEndWith('code_trace {"names":["Oven.warm"]}');
  // > The other order of dots compares the two states, and says what that means.
  expect(await ask('main..HEAD')).toContain('main has 1 commit that HEAD lacks');
  // > What is missing from the commits is named.
  write('src/oven.ts', oven('to * 3'));
  expect(await ask('main...')).toContain(
    'Not part of this: 1 file with changes that are not committed (src/oven.ts). Name "changes"',
  );
  expect(await ask('main...HEAD:docs/')).not.toContain('--- src/oven.ts');
  expect(await ask('main...HEAD -- docs')).toContain('1 commit, 1 file, +3 -0.');
  expect(await ask('main...HEAD', { paths: ['!docs/**'] })).toContain('1 commit, 1 file, +1 -1.');
  expect(await ask('main...HEAD:nowhere')).toContain('Nothing changed in these paths.');
  expect(await ask(first.slice(0, 8))).toContain(`what the commit ${first.slice(0, 9)} changed`);
});

test('changes shows what is not committed, also in new files, but no secrets', async () => {
  const { git, commit, ask, write } = inspected();
  commit('build an oven', { 'src/oven.ts': oven('to'), '.env': 'KEY=old\n' });
  expect(await ask('changes')).toEndWith('Nothing changed.');
  write('menu.md', 'stew\n');
  git('add', 'menu.md');
  write('src/oven.ts', oven('to * 2'));
  write('src/pan.py', 'def fry():\n    return 1\n');
  write('.env', 'KEY=hidden\n');
  write('keys/cook.pem', 'hidden\n');
  writeFileSync(`${git('rev-parse', '--show-toplevel')}/photo.bin`, Buffer.from([0, 1, 2]));
  const answer = await ask('changes');
  expect(answer).toContain('(on main): what is not committed, compared with HEAD (');
  expect(answer).toContain('6 files, ');
  expect(answer).toContain('- soup\n1 + stew');
  expect(answer).toContain('10 +     this.heat = to * 2;');
  expect(answer).toContain(
    '--- src/pan.py +2 -0 (new, not added to Git)\n1-2 fry\n1 + def fry():\n2 +     return 1',
  );
  expect(answer).toContain('photo.bin (new, not added to Git, no text)');
  expect(answer).toContain('Only listed, because they may hold secrets: .env, keys/cook.pem.');
  expect(answer).not.toContain('hidden');
  expect(answer).toContain('`git status` and `git diff` have nothing to add.');
  expect(await ask('changes:src/pan.py')).toContain('1 file, +2 -0.');
});

test('a rename, a link or its own name does not show the lines of a secret file', async () => {
  const { git, commit, ask, write, repo } = inspected();
  commit('cook', { '.env': 'ONE=hidden\nTWO=hidden\nTHREE=hidden\n' });
  git('mv', '.env', 'settings.txt');
  write('settings.txt', 'ONE=hidden\nTWO=hidden\nTHREE=changed\n');
  symlinkSync('/etc/hostname', `${repo}/host.txt`);
  write('huge.txt', 'x\n'.repeat(300_000));
  const answer = await ask('changes');
  expect(answer).toContain('settings.txt +1 -1 (was .env)');
  expect(answer).toContain('Only listed, because they may hold secrets: settings.txt.');
  expect(answer).toContain('host.txt (new, not added to Git, a link)');
  expect(answer).toContain('huge.txt (new, not added to Git, larger than 512 KiB)');
  expect(answer).not.toContain('hidden');
  expect(await ask('changes:settings.txt')).not.toContain('hidden');
});

test('one commit is compared with the one before it, also the first one and a merge', async () => {
  const { git, commit, ask, repo } = inspected();
  expect(await ask('HEAD')).toContain('1 commit, 1 file, +1 -0.');
  commit('cook', { 'src/oven.ts': oven('to'), 'old name.md': 'a\nb\nc\nd\n', 'gone.md': 'x\n' });
  git('switch', '--quiet', '-c', 'side');
  git('mv', 'old name.md', 'new "näme".md');
  rmSync(`${repo}/gone.md`);
  chmodSync(`${repo}/menu.md`, 0o755);
  const before = git('rev-parse', '--short=9', 'HEAD');
  commit('tidy up', { 'new "näme".md': 'a\nb\nc\nD\n' });
  const tidied = await ask('HEAD');
  expect(tidied).toContain(
    'gone.md +0 -1 (deleted)\nmenu.md +0 -0 (now executable)\nnew "näme".md +1 -1 (was old name.md)',
  );
  expect(tidied).toContain(
    '--- new "näme".md +1 -1 (was old name.md)\n1 | a\n2 | b\n3 | c\n- d\n4 + D',
  );
  expect(tidied).toContain(`Read one as it was with "${before}:gone.md".`);
  expect(await ask(`${before}:gone.md`)).toBe('x\n');
  git('switch', '--quiet', 'main');
  commit('wash up', { 'sink.md': 'clean\n' });
  git('merge', '--quiet', '--no-edit', 'side');
  const merged = await ask('@');
  expect(merged).toContain('what the merge ');
  expect(merged).toContain('2 commits, 3 files');
  expect(merged).not.toContain('sink.md');
  // > Git reads `HEAD@{1}^2` as a date when that commit has no second parent.
  expect(await ask('HEAD@{1}')).toContain('what the commit ');
  // > The name of a branch often means all that happened since.
  expect(await ask('side')).toContain('For all that HEAD changed since side, name "side...HEAD".');
});

test('changes names a conflict and a repository inside the checkout', async () => {
  const { git, commit, ask, write, repo, run } = inspected();
  git('switch', '--quiet', '-c', 'side');
  commit('stew', { 'menu.md': 'stew\n' });
  git('switch', '--quiet', 'main');
  commit('salad', { 'menu.md': 'salad\n' });
  const merged = await run({ directory: repo }, 'git', ['merge', 'side'], {
    signal: new AbortController().signal,
    timeoutSeconds: 10,
  });
  expect(merged.code).toBe(1);
  mkdirSync(`${repo}/nest`);
  git('init', '--quiet', 'nest/inner');
  write('nest/inner/egg.md', 'egg\n');
  const answer = await ask('changes');
  expect(answer).toContain('menu.md +4 -0 (in a merge conflict)');
  expect(answer).toContain('3 + =======\n4 + stew');
  expect(answer).toContain('nest/inner/ (a Git repository of its own, not added)');
  expect(answer).not.toContain('egg');
});

test('a line that is only gone stands in the function that held it', async () => {
  const { commit, ask } = inspected();
  const pies = (lines: string) =>
    `def bake():\n    heat()\n${lines}    serve()\n\n\ndef eat():\n    chew()\n`;
  commit('pies', { 'pies.py': `${pies('    burn()\n')}\n\ndef spill():\n    wipe()\n` });
  commit('tidy', { 'pies.py': pies('') });
  const answer = await ask('HEAD');
  expect(answer).toContain(
    '1-3 bake\n1 | def bake():\n2 |     heat()\n-     burn()\n3 |     serve()',
  );
  expect(answer).toContain('- def spill():\n-     wipe()');
  expect(answer).toContain('"names":["bake"]');
});

test('a file is read as it was in a commit, with every part that a file can have', async () => {
  const { git, commit, ask, write } = inspected();
  commit('cook', {
    'src/oven.ts': oven('to'),
    'bin/cook': '#!/usr/bin/env python3\ndef cook():\n    return 1\n',
    'menu.json': '{ "soup": { "price": 4 } }\n',
    'guide.md': '# Guide\n\n## Oven\n\nHot.\n\n## Sink\n\nWet.\n',
    'latin.txt': 'x',
  });
  writeFileSync(`${git('rev-parse', '--show-toplevel')}/latin.txt`, Buffer.from([0xe9, 0x0a]));
  commit('a letter');
  git('tag', 'v1');
  commit('empty', { 'src/oven.ts': 'gone\n', 'menu.json': '{}\n', 'guide.md': '', 'bin/cook': '' });
  expect(await ask('v1:src/oven.ts')).toStartWith('v1:src/oven.ts: 17 lines, ');
  expect(await ask('v1:src/oven.ts:Oven.cool')).toBe(
    'v1:src/oven.ts:14-16 Oven.cool\n14 |   cool() {\n15 |     this.heat = 0;\n16 |   }',
  );
  expect(await ask('v1:src/oven.ts', { names: ['cool'] })).toContain('15 |     this.heat = 0;');
  expect(await ask('v1:src/oven.ts?SING')).toContain('9 >     // and sing');
  expect(await ask('HEAD~1:bin/cook:cook')).toContain('2 | def cook():');
  expect(await ask('v1:menu.json:soup.price')).toMatchObject({
    file: 'v1:menu.json',
    entries: [{ value: 4 }],
  });
  expect(JSON.stringify(await ask('v1:guide.md#Sink'))).toContain('Wet.');
  expect(await ask('v1:guide.md', { question: 'is the oven hot' })).toContain(
    'v1:guide.md:3-5 Oven',
  );
  expect(await ask('v1:latin.txt')).toBe(
    'v1:latin.txt is not UTF-8 text. A binary file is read only from the disk, and not from a commit.',
  );
  expect(await ask('v1:src')).toBe('v1:src is a folder. Name one of its files: oven.ts.');
  expect(await ask('v1:src/pot.ts:boil')).toBe(
    'There is no file at v1:src/pot.ts:boil: v1 has no src/pot.ts.',
  );
  git('update-index', '--add', '--cacheinfo', `160000,${'12'.repeat(20)},sauces`);
  git('commit', '--quiet', '-m', 'sauces');
  expect(await ask('HEAD:sauces')).toBe(
    'HEAD:sauces is a submodule. Name its folder with `checkout`.',
  );
  // > The old and the new state beside each other.
  write('src/oven.ts', oven('to * 2'));
  const both = await ask(['v1:src/oven.ts:warm', 'src/oven.ts:warm', 'changes:src/']);
  expect(both).toStartWith('=== changes\n');
  expect(both).toContain('=== v1:src/oven.ts\nv1:src/oven.ts:4-12 Oven.warm');
  expect(both).toContain('=== src/oven.ts\nsrc/oven.ts:4-12 Oven.warm');
});

test('a file wins over what its name means to Git, and unknown names say so', async () => {
  const { commit, ask, write, repo, at } = inspected();
  commit('cook', { 'src/oven.ts': oven('to') });
  write('changes', 'a file\n');
  write('main', 'one\ntwo\n');
  expect(await ask('changes')).toBe('changes: 1 line, 7 characters.\n1 | a file');
  expect(await ask('main:2-2')).toBe('main:2\n2 | two');
  expect(await ask('src/pan.ts')).toBe('There is no file at src/pan.ts.');
  expect(await ask('src/pan.ts:fry')).toBe('There is no file at src/pan.ts:fry.');
  expect(await ask('what is hot')).toBe('There is no file at what is hot.');
  expect(await ask('--output=x..HEAD')).toBe('There is no file at --output=x..HEAD.');
  const unknown = `There is no file at side...HEAD, and Git knows no commit side in ${repo}.`;
  expect(await ask('side...HEAD')).toBe(unknown);
  // > One wrong name among several does not cost the others.
  expect(await ask(['side...HEAD', 'main'])).toBe(
    `=== side...HEAD\n${unknown}\n\n=== main\nmain: 2 lines, 8 characters.\n1 | one\n2 | two`,
  );
  mkdirSync(at('plain'));
  expect(await ask('main...HEAD', {}, at('plain'))).toContain('is in no Git checkout.');
  expect(await ask('HEAD', {}, at('plain'))).toBe('There is no file at HEAD.');
});

test('only branches without a common commit are said to have none', async () => {
  const { git, commit, ask, run, repo } = inspected();
  commit('cook', { 'src/oven.ts': oven('to') });
  git('switch', '--quiet', '--orphan', 'pie');
  commit('bake', { 'pie.md': 'pie' });
  expect(await ask('main...pie')).toStartWith('main and pie have no commit in common.');

  const answer = (command: string, reply: Parameters<typeof withGit>[2]) =>
    answering(
      createFileInspectTool({ run: withGit(run, command, reply), node: Bun.which('node')! }),
    ).invoke({ file: 'main...pie' }, { workspace: repo, signal: new AbortController().signal });
  const late = { code: 1, stdout: '', stderr: '', timedOut: true, seconds: 30 };
  expect(await answer('merge-base', () => Promise.resolve(late))).toBe(
    'Git did not finish within 30 seconds.',
  );
  const warned = { ...late, stderr: "warning: unable to access 'attributes'", timedOut: false };
  expect(await answer('merge-base', () => Promise.resolve(warned))).toStartWith(
    'main and pie have no commit in common.',
  );
  const broken = () => Promise.reject(new Error('spawn EMFILE'));
  expect(await answer('merge-base', broken)).toContain('Git could not be started');
});

test('another checkout answers when the call names it', async () => {
  const { git, commit, ask, write, at } = inspected();
  commit('cook', { 'src/oven.ts': oven('to') });
  git('worktree', 'add', '--quiet', '-b', 'side', at('side'));
  write('src/oven.ts', 'broken\n');
  const { checkout } = { checkout: at('side') };
  writeFileSync(`${checkout}/src/oven.ts`, oven('to * 2'));
  const answer = await ask(['changes', 'src/oven.ts:cool'], { checkout });
  expect(answer).toContain(`checkout ${checkout} (on side)`);
  expect(answer).toContain('10 +     this.heat = to * 2;');
  expect(answer).not.toContain('broken');
  expect(answer).toContain('src/oven.ts:14-16 Oven.cool');
  expect(answer).toContain(JSON.stringify({ names: ['Oven.warm'], checkout }));
});

test('a long answer names all that it leaves out, and the next call reads on', async () => {
  const { commit, ask } = inspected();
  const steps = (count: number, word: string) =>
    Array.from({ length: count }, (_, at) => `  ${word}(${at});`).join('\n');
  const files = (word: string) =>
    Object.fromEntries([
      ...[1, 2, 3, 4, 5, 6].map((at) => [
        `src/step${at}.ts`,
        `export function step${at}() {\n${steps(300, word)}\n}\n`,
      ]),
      ['src/short.ts', `export const ${word} = 1;\n`],
      ['bun.lock', `${word}\n`],
    ]);
  commit('stir', files('stir'));
  commit('whisk', files('whisk'));
  const answer = await ask('HEAD', { maxOutputTokens: 4_000 });
  expect(answer.length).toBeLessThan(12_500);
  expect(answer).not.toContain('This is complete');
  // > A short file does not give way to the long ones.
  expect(answer).toContain(
    '--- src/short.ts +1 -1\n- export const stir = 1;\n1 + export const whisk = 1;',
  );
  expect(answer).toContain('Only listed, because a program probably wrote them: bun.lock.');
  const left = /One more call reads them: "HEAD -- ([^"]+)"/.exec(answer)![1]!;
  const seen = [...answer.matchAll(/^--- (\S+)/gm)].map(([, file]) => file!);
  const named = left.split(',');
  expect([...seen, ...named].sort()).toEqual(
    [...Object.keys(files('x'))].filter((file) => file !== 'bun.lock').sort(),
  );
  const [, next] = /Read on with "(HEAD -- src\/step\d\.ts:\d+-302)"/.exec(answer)!;
  const from = Number(/:(\d+)-302$/.exec(next!)![1]);
  const rest = await ask(next!);
  expect(rest).toContain(`\n${from} + `);
  expect(rest).not.toContain(`\n${from - 4} `);
  expect(rest).toContain('\n301 +   whisk(299);');
  expect(await ask('HEAD -- bun.lock')).toContain('- stir\n1 + whisk');
  expect(await ask('HEAD~1..HEAD:bun.lock,src/short.ts')).toContain('1 commit, 2 files, +2 -2.');
  // > The shape of a large change fits where its lines do not.
  const shape = await ask('HEAD', { mode: 'structure' });
  expect(shape).toContain('src/step6.ts +300 -300: step6\n');
  expect(shape).not.toContain('whisk(');
  // > A number above the limit is no reason to refuse.
  expect((await ask('HEAD', { maxOutputTokens: 50_000 })).length).toBeGreaterThan(25_000);
  expect(await ask('HEAD', { match: 'whisk' })).toContain('Without effect here: `match`.');
});

test('the settings of the cook change nothing in the answer', async () => {
  const { git, commit, ask, script, at } = inspected();
  commit('cook', { 'src/oven.ts': oven('to', '\nconst salt = 1;\n') });
  commit('hotter', { 'src/oven.ts': oven('to * 2', '\nconst salt = 1;\n') });
  const plain = await ask('HEAD');
  for (const [name, value] of Object.entries({
    'color.ui': 'always',
    'diff.noprefix': 'true',
    'diff.mnemonicPrefix': 'true',
    'diff.external': script('differ', 'echo surprise'),
    'diff.suppressBlankEmpty': 'true',
    'diff.context': '0',
    'diff.renames': 'false',
    'diff.algorithm': 'patience',
    'diff.interHunkContext': '50',
    'diff.autoRefreshIndex': 'true',
    'i18n.logOutputEncoding': 'latin1',
    'log.follow': 'true',
    'core.abbrev': '20',
    'core.fsmonitor': script('monitor', 'touch "$0.ran"'),
    'log.showSignature': 'true',
    'status.showUntrackedFiles': 'no',
    'status.branch': 'false',
  }))
    git('config', name, value);
  expect(await ask('HEAD')).toBe(plain);
  expect(existsSync(at('monitor.ran'))).toBe(false);
});

test('looking at the changes writes nothing, and a file that was only written again is none', async () => {
  const { commit, ask, repo } = inspected();
  commit('cook', { 'src/oven.ts': oven('to') });
  writeFileSync(`${repo}/photo.bin`, Buffer.from([0, 1, 2]));
  commit('a photo');
  for (const file of ['src/oven.ts', 'photo.bin']) utimesSync(`${repo}/${file}`, 1, 1);
  const index = readFileSync(`${repo}/.git/index`);
  expect(await ask('changes')).toEndWith('Nothing changed.');
  expect(readFileSync(`${repo}/.git/index`).equals(index)).toBe(true);
});

test('one of many new files is read when the call names it', async () => {
  const { ask, write } = inspected();
  for (let at = 100; at < 220; at++) write(`new/pie${at}.md`, `pie ${at}\n`);
  const all = await ask('changes');
  expect(all).not.toContain('is complete');
  expect(await ask('changes:new/pie219.md')).toContain('1 + pie 219');
});

test('many lines that are gone in one place do not stop the reader', async () => {
  const { git, commit, ask } = inspected();
  const pie = (count: number, word: string) =>
    Array.from({ length: count }, (_, at) => `${word} number ${at}\n`).join('');
  commit('bake', { 'pies.txt': `first\n${pie(3_000, 'old')}last\n` });
  const before = git('rev-parse', '--short=9', 'HEAD');
  commit('tidy', { 'pies.txt': `first\n${pie(3_000, 'new')}last\n` });
  let next = 'HEAD -- pies.txt';
  const seen = new Set<string>();
  for (let calls = 0; next && calls < 12; calls++) {
    const answer = await ask(next);
    expect(answer).not.toContain('is complete');
    for (const [line] of answer.matchAll(/^\d+ \+ new number \d+$/gm)) seen.add(line);
    const gone = /gone here\. Read the old version with "([^"]+)"/.exec(answer)?.[1];
    if (calls === 0) {
      expect(gone).toMatch(new RegExp(`^${before}:pies\\.txt:\\d+-3001$`));
      const from = Number(/:(\d+)-3001$/.exec(gone!)![1]);
      expect(answer).toContain(`- old number ${from - 3}\n`);
      expect(await ask(gone!)).toContain(`${from} | old number ${from - 2}\n`);
    }
    next = /Read on with "([^"]+)"/.exec(answer)?.[1] ?? '';
  }
  expect(next).toBe('');
  expect(seen.size).toBe(3_000);
});

test('a line of any length, a changed line end and an odd name are told apart', async () => {
  const { git, commit, ask, repo } = inspected();
  const odd = 'odd\u0001,name.md';
  commit('cook', { 'a.txt': 'one\r\ntwo\r\n', 'b.txt': 'one', [odd]: 'x\n', 'c.md': 'c\n' });
  symlinkSync('c.md', `${repo}/link.md`);
  commit('link');
  rmSync(`${repo}/link.md`);
  const wide = `${'x'.repeat(50_000)}\n`;
  const marks = '-- a/fake\n++ b/fake\n@@ -1 +1 @@\ndiff --git a/x b/x\n';
  commit('tidy', {
    'a.txt': 'one\ntwo\n',
    'b.txt': 'one\n',
    [odd]: 'y\n',
    'c.md': `${marks}\rdiff --git a/y b/y\n`,
    'link.md': 'a file\n',
    'wide.md': `${'short\n'.repeat(300)}${wide}`,
  });
  const answer = await ask('HEAD');
  expect(answer).toContain('a.txt +2 -2 (changed lines no longer end with CRLF)');
  expect(answer).toContain('b.txt +1 -1 (now ends with a line break)');
  expect(answer).toContain('- x\n1 + y');
  expect(answer).toContain('3 + @@ -1 +1 @@\n4 + diff --git a/x b/x\n5 + ');
  expect(answer).toContain('- c.md');
  expect(answer).toContain('1 + a file');
  expect(answer).toContain(`${'x'.repeat(2_000)} [cut]`);
  expect(answer).not.toContain('x'.repeat(2_001));
  expect(answer).not.toContain('is complete');
  expect(await ask('HEAD -- odd\u0001?name.md')).toContain('- x\n1 + y');
  expect(git('status', '--porcelain')).toBe('');
});

test('a call is refused only when nothing of it could be read', async () => {
  const { repo, run, write, git, cook } = kitchen();
  cook('pie');
  write('oven.ts', 'export const heat = 180;\n');
  write('pie.md', '# Pie\n\nBake it.\n');
  git('branch', '--quiet', 'bread', 'main~0');
  const tool = createFileInspectTool({ run, node: Bun.which('node')! });
  const isRefused = (input: object) =>
    tool.invoke(input, { workspace: repo, signal: new AbortController().signal }).then(
      () => false,
      (error: unknown) => {
        expect(error).toBeInstanceOf(Refusal);
        return true;
      },
    );
  const [gone, lost] = ['gone.md', 'lost.md:Soup'];
  const question = 'how hot is the oven';
  for (const input of [
    ...[{ file: gone }, { file: [gone, lost] }, { file: [gone, lost], question }],
    ...[{ file: 'gone..main' }, { file: ['gone..main', gone] }, { file: 'pie.md', paths: ['a'] }],
  ])
    expect([input, await isRefused(input)]).toEqual([input, true]);
  for (const input of [
    ...[{ file: 'oven.ts', match: 'cold' }, { file: 'main..bread' }, { file: [gone, 'oven.ts'] }],
    ...[
      { file: [gone, 'oven.ts'], question },
      { file: [gone, 'oven.ts:heat'], question },
    ],
    ...[{ file: ['main..pie', gone] }, { file: ['gone..main', 'oven.ts'] }],
    ...[{ file: 'oven.ts:cool' }, { file: 'pie.md', section: 'Salt' }, { file: 'pie.md:90-95' }],
  ])
    expect([input, await isRefused(input)]).toEqual([input, false]);
});

test('a folder that Git cannot read is refused', async () => {
  const { repo, run, write } = kitchen();
  write('oven.ts', 'export const heat = 180;\n');
  const late = { code: 1, stdout: '', stderr: '', timedOut: true, seconds: 60 };
  const tool = createFileInspectTool({
    run: withGit(run, 'grep', () => Promise.resolve(late)),
    node: Bun.which('node')!,
  });
  for (const more of [{}, { match: 'heat' }, { question: 'how hot is the oven' }]) {
    const asked = tool.invoke(
      { file: '.', ...more },
      { workspace: repo, signal: new AbortController().signal },
    );
    const error = await asked.catch((problem: unknown) => problem);
    expect(error).toBeInstanceOf(Refusal);
    expect((error as Refusal).message).toContain('It did not finish within 60 seconds.');
  }
});
