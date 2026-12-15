/** A script stands in for `wsl.exe`, so these tests run the real helper without Windows. */
import { afterEach, expect, test as everywhere } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRun, type RunOptions } from '../src/place/run.js';
import { createWslHelper } from '../src/place/wsl-helper.js';

// > macOS has neither GNU `timeout` nor `env --chdir`, and no WSL to stand in for.
const test = everywhere.skipIf(process.platform !== 'linux');

const places: string[] = [];
afterEach(() => {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

const node = path.dirname(Bun.which('node')!);

/** `startup` is the start-up file of the shell that tells the PATH. */
function kitchenInWsl(startup = `PATH='${node}':$PATH`) {
  const directory = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(directory);
  const script = (name: string, body: string) => {
    writeFileSync(path.join(directory, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(directory, name), 0o755);
    return path.join(directory, name);
  };
  // > Notes each start and its process, then runs what follows `--exec`.
  script(
    'wsl.exe',
    `while [ "$1" != --exec ]; do shift; done; shift\necho "$$ $1 $3" >> '${directory}/starts'\nexec "$@"`,
  );
  const shell = script('shell', `${startup}\neval "$2"`);
  const env = { ...process.env, PATH: `${directory}:/usr/bin:/bin` };
  const run = createRun(env, { shell });
  const starts = () =>
    readFileSync(path.join(directory, 'starts'), 'utf8').trim().split('\n').slice(1); // < The first asks for the PATH.
  return {
    ...{ directory, env, starts },
    sh: (text: string, options: Partial<RunOptions> = {}) =>
      run({ distro: 'Fedora', directory }, 'sh', ['-c', text], {
        signal: new AbortController().signal,
        timeoutSeconds: 10,
        ...options,
      }),
    run,
    helperPid: () => Number(starts().at(-1)!.split(' ')[0]),
  };
}

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; !condition(); tries++) {
    if (tries > 200) throw new Error('This never happened.');
    await Bun.sleep(20);
  }
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('runs every command through one helper, also several at once', async () => {
  const { sh, starts } = kitchenInWsl();
  const slow = sh('sleep 0.3; echo slow');
  expect(await sh('cat; echo burnt >&2; exit 3', { input: 'soup' })).toMatchObject({
    code: 3,
    stdout: 'soup',
    stderr: 'burnt\n',
    timedOut: false,
  });
  expect((await slow).stdout).toBe('slow\n');
  expect(starts()).toHaveLength(1);
});

test('passes on text of every kind unchanged', async () => {
  const { sh, starts } = kitchenInWsl();
  // > Node.js itself would take U+2028 for the end of a line.
  const input = `"crème" \\n\u2028 'brûlée' $HOME\r\n${'🍮'.repeat(200_000)}\n`;
  expect((await sh('cat', { input })).stdout).toBe(input);
  expect(starts()).toHaveLength(1);
});

test('keeps small and large outputs complete when they come at once', async () => {
  const { sh } = kitchenInWsl();
  const large = Array.from({ length: 4 }, () => sh(`head -c 8000000 /dev/zero | tr '\\0' '\\1'`));
  const small = Array.from({ length: 20 }, (_, n) =>
    sh(`sleep 0.${n % 10}; head -c 60000 /dev/zero | tr '\\0' x; echo end`),
  );
  for (const { stdout } of await Promise.all(small)) expect(stdout).toHaveLength(60_004);
  for (const { stdout } of await Promise.all(large)) expect(stdout).toHaveLength(8_000_000);
});

test('reports a missing folder and a missing program as wsl.exe did', async () => {
  const { run, directory, starts } = kitchenInWsl();
  const options = { signal: new AbortController().signal, timeoutSeconds: 10 };
  const nowhere = { distro: 'Fedora', directory: `${directory}/nowhere` };
  expect((await run(nowhere, 'true', [], options)).code).toBe(125);
  const missing = await run({ distro: 'Fedora', directory }, 'soup-nowhere', [], options);
  expect(missing.code).toBe(127);
  expect(missing.searched).toContain('the PATH of your interactive shell in WSL (Fedora)');
  expect(starts()).toHaveLength(1);
});

test('ends a command at its time limit, when it is cancelled, and when it prints too much', async () => {
  const { sh, starts, directory } = kitchenInWsl();
  const pid = (name: string) => Number(readFileSync(path.join(directory, name), 'utf8'));
  expect(await sh('echo $$ > limit; sleep 30', { timeoutSeconds: 1 })).toMatchObject({
    timedOut: true,
  });
  expect(alive(pid('limit'))).toBe(false);

  const cancel = new AbortController();
  const cancelled = sh('echo $$ > cancelled; sleep 30', { signal: cancel.signal });
  cancelled.catch(() => {});
  await until(() => existsSync(path.join(directory, 'cancelled')));
  cancel.abort(new Error('never mind'));
  await expect(cancelled).rejects.toThrow('never mind');
  expect(alive(pid('cancelled'))).toBe(false);

  await expect(sh('yes')).rejects.toThrow('too much output');
  expect((await sh('echo fine')).stdout).toBe('fine\n');
  expect(starts()).toHaveLength(1);
});

test('does not wait for a program that stays in the background', async () => {
  const { sh } = kitchenInWsl();
  const from = performance.now();
  expect((await sh('sleep 5 & echo done')).stdout).toBe('done\n');
  expect(performance.now() - from).toBeLessThan(3000);
});

test('says so when the helper dies, and starts another one for the next command', async () => {
  const { sh, starts, helperPid, directory } = kitchenInWsl();
  const lost = sh('touch begun; sleep 1');
  const neighbour = sh('sleep 1');
  for (const each of [lost, neighbour]) each.catch(() => {});
  await until(() => existsSync(path.join(directory, 'begun')));
  process.kill(helperPid(), 'SIGKILL');
  await expect(lost).rejects.toThrow('The helper inside WSL ended before the command did.');
  await expect(neighbour).rejects.toThrow('The helper inside WSL ended');
  const again = await Promise.all([sh('echo again'), sh('echo again'), sh('echo again')]);
  expect(again.map(({ stdout }) => stdout)).toEqual(['again\n', 'again\n', 'again\n']);
  expect(starts()).toHaveLength(2);
});

test('starts wsl.exe for each command when WSL has no Node.js', async () => {
  const { sh, starts, directory } = kitchenInWsl('PATH="$(dirname "$0")/tools"');
  mkdirSync(path.join(directory, 'tools'));
  for (const tool of ['sh', 'env', 'timeout', 'printenv', 'tr', 'dirname'])
    symlinkSync(Bun.which(tool)!, path.join(directory, 'tools', tool));
  expect((await sh('echo one')).stdout).toBe('one\n');
  expect((await sh('echo two; exit 4')).code).toBe(4);
  expect(starts().map((start) => start.split(' ')[1])).toEqual(['env', 'timeout', 'timeout']);
});

test('ends without work, and starts again when there is some', async () => {
  const { env, starts, helperPid } = kitchenInWsl();
  writeFileSync(path.join(env.PATH.split(':')[0]!, 'starts'), 'the PATH\n');
  const helper = createWslHelper({
    ...{ distro: 'Fedora', path: `${node}:${env.PATH}`, env },
    idleSeconds: 0.2,
  });
  const options = {
    ...{ signal: new AbortController().signal, timeoutSeconds: 10 },
    ...{ input: '', maxOutput: 1000 },
  };
  const echo = () => helper(['sh', '-c', 'sleep 0.4; echo hot'], options);
  expect(await echo()).toMatchObject({ code: 0, stdout: 'hot\n' });
  const first = helperPid();
  await until(() => !alive(first));
  expect(await echo()).toMatchObject({ code: 0, stdout: 'hot\n' });
  expect(starts()).toHaveLength(2);
});
