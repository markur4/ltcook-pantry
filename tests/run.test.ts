import { afterEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createQuickRun,
  createRun,
  hostPath,
  locate,
  type Run,
  wslShare,
} from '../src/place/run.js';

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

/** A program `soup` outside the inherited PATH, and a stand-in shell with this start-up file. */
function shelf(startup: string) {
  const base = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(base);
  const script = (name: string, body: string) => {
    const file = path.join(base, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  script('tools/soup', 'echo hot');
  // > Like a real shell: the start-up file first, then the command that follows `-ic`.
  const shell = script(
    'shell',
    `echo asked >> '${base}/asked'\n${startup}\neval "$2"\necho 'Goodbye!'`,
  );
  const starting =
    (run: Run) =>
    (program: string, ...args: string[]) =>
      run({ directory: base }, program, args, {
        signal: new AbortController().signal,
        timeoutSeconds: 10,
      });
  const lookup = { shell, timeoutSeconds: 1 };
  const log = path.join(base, 'asked');
  return {
    start: starting(createRun(process.env, lookup)),
    quick: starting(createQuickRun(process.env, lookup)),
    /** How often the shell was started. */
    asked: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0),
  };
}

const extendsPath = 'PATH="$(dirname "$0")/tools:$PATH"';

test("commands find programs on the PATH of the user's shell", async () => {
  const { start, asked } = shelf(`echo 'Welcome back!'\n${extendsPath}`);
  expect(await start('soup')).toMatchObject({ code: 0, stdout: 'hot\n' });
  expect(await start('soup')).toMatchObject({ code: 0 });
  expect(asked()).toBe(1);
});

test('a quick run asks the shell only for a program that is not on the inherited PATH', async () => {
  const { quick, asked } = shelf(extendsPath);
  expect(await quick('sh', '-c', 'echo fine; exit 3')).toMatchObject({ code: 3, stdout: 'fine\n' });
  expect(asked()).toBe(0);
  expect(await quick('soup')).toMatchObject({ code: 0, stdout: 'hot\n' });
  expect(asked()).toBe(1);
  const { quick: search } = shelf(':');
  expect((await search('soup')).searched).toContain('the PATH of your interactive shell');
});

test('text that looks like the answer in a start-up file does not win', async () => {
  const { start } = shelf(`echo '<<pantry-path:/nowhere:pantry-path>>'\n${extendsPath}`);
  expect(await start('soup')).toMatchObject({ code: 0, stdout: 'hot\n' });
});

test('a missing program is reported with the PATH that was searched', async () => {
  const { start } = shelf(':');
  const result = await start('soup');
  expect(result.code).toBe(127);
  expect(result.searched).toContain('the PATH of your interactive shell');
  expect(result.searched).toContain('restart the session');
});

test('keeps the inherited PATH when the shell hangs', async () => {
  const { start } = shelf('sleep 30');
  expect(await start('sh', '-c', 'echo fine')).toMatchObject({ code: 0, stdout: 'fine\n' });
  const result = await start('soup');
  expect(result.code).toBe(127);
  expect(result.searched).toContain('did not finish within 1 s');
});

test('keeps the inherited PATH when the shell fails, and asks only once', async () => {
  const { start, asked } = shelf('exit 3');
  expect(await start('sh', '-c', 'echo fine')).toMatchObject({ code: 0 });
  expect((await start('soup')).searched).toContain('printed no PATH (exit status 3)');
  expect(asked()).toBe(1);
});

test('tells an agent how to start a command where the repository lives', async () => {
  const run = createRun(process.env, false);
  expect(await run.commandLine({ directory: '/home/cook/menu' }, 'just check')).toBe('just check');
  expect(
    await run.commandLine({ distro: 'Fedora', directory: '/home/cook/my menu' }, 'just check'),
  ).toBe(`wsl.exe -d Fedora -- sh -lc 'cd "/home/cook/my menu" && just check'`);
});

test('reads a Windows drive that is named through WSL as the drive itself', () => {
  const read = (directory: string, ...parts: string[]) =>
    hostPath(locate(directory, { distro: 'Fedora', directory: '/srv' }, 'win32'), ...parts);
  // > Windows refuses to read `\\wsl$\Fedora\mnt\c`. Agents name such a folder in both ways.
  expect(read('\\\\wsl.localhost\\Fedora\\mnt\\c\\menu', 'justfile')).toBe('C:\\menu\\justfile');
  expect(read('/mnt/d/my menu', 'agents/dev/', 'weigh.sh')).toBe(
    'D:\\my menu\\agents\\dev\\weigh.sh',
  );
  expect(read('/mnt/c')).toBe('C:\\');
  expect(read('/mnt/cellar/menu')).toBe('\\\\wsl.localhost\\Fedora\\mnt\\cellar\\menu');
  expect(read('/srv/mnt/c/menu')).toBe('\\\\wsl.localhost\\Fedora\\srv\\mnt\\c\\menu');
  expect(read('/')).toBe('\\\\wsl.localhost\\Fedora');
});

test('names the share of WSL as this Windows knows it', () => {
  expect(wslShare('win32', '10.0.19045')).toBe('\\\\wsl$');
  expect(wslShare('win32', '10.0.21354')).toBe('\\\\wsl.localhost');
  expect(wslShare('win32', '10.0.26100')).toBe('\\\\wsl.localhost');
  expect(wslShare('linux', '6.6.87.2-microsoft-standard-WSL2')).toBe('\\\\wsl.localhost');
});

test('keeps the inherited PATH when no lookup is wanted', async () => {
  const result = await createRun(process.env, false)({ directory: tmpdir() }, 'soup-nowhere', [], {
    signal: new AbortController().signal,
    timeoutSeconds: 10,
  });
  expect(result).toMatchObject({
    code: 127,
    searched: 'The pantry searched the PATH it was started with.',
  });
});
