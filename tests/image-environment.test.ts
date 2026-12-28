import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LARGE } from '../src/files/program.js';
import {
  createPythonEnvironment,
  dataFolder,
  findUv,
  type PythonEnvironmentOptions,
} from '../src/images/environment.js';
import { createImageWorker, type InputImage } from '../src/images/worker.js';
import { Refusal } from '../src/tools/tool.js';

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-images-')));
  places.push(place);
  return place;
}

const node = Bun.which('node')!;
const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const script = (file: string, body: string) => {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
};
const touch = (file: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '');
  return file;
};

// -- Finding uv

describe('finding uv', () => {
  test('looks in PATH first', () => {
    const bin = folder();
    const uv = touch(path.join(bin, 'uv'));
    const environment = { PATH: ['/nowhere', bin].join(path.delimiter) };
    expect(findUv(environment, 'linux', '/home/cook')).toBe(uv);
  });

  test('looks in the usual folders of the user, which a short PATH lacks', () => {
    const home = folder();
    const cargo = touch(path.join(home, '.cargo', 'bin', 'uv'));
    expect(findUv({ PATH: '' }, 'darwin', home)).toBe(cargo);
    const local = touch(path.join(home, '.local', 'bin', 'uv'));
    expect(findUv({}, 'linux', home)).toBe(local);
  });

  test('says nothing is found where uv is missing', () => {
    const home = folder();
    expect(findUv({ PATH: home }, 'win32', home)).toBeUndefined();
  });

  test('calls the program uv.exe on Windows, and finds it in the folders of the user', () => {
    const home = folder();
    touch(path.join(home, 'bin', 'uv'));
    expect(findUv({ PATH: path.join(home, 'bin') }, 'win32', home)).toBeUndefined();
    const exe = touch(path.join(home, '.local', 'bin', 'uv.exe'));
    expect(findUv({ PATH: path.join(home, 'bin') }, 'win32', home)).toBe(exe);
  });
});

// -- The data folder

describe('the data folder', () => {
  test('is the folder that Claude Code offers', () => {
    expect(dataFolder({ CLAUDE_PLUGIN_DATA: '/home/cook/plugin-data' })).toBe(
      '/home/cook/plugin-data',
    );
  });

  test('is a cache folder of the user where the variable is empty or missing', () => {
    const cache = path.join(homedir(), '.cache', 'ltcook-pantry');
    expect(dataFolder({ CLAUDE_PLUGIN_DATA: '' })).toBe(cache);
    expect(dataFolder({})).toBe(cache);
  });
});

// -- Installing

const LOCK = 'version = 1\n# the lock of the image tools\n';
const hashOf = (lock: string) => createHash('sha256').update(lock).digest('hex').slice(0, 16);

/** A project with a lock, a data folder and a uv that is a stand-in. */
function kitchen(options: Partial<PythonEnvironmentOptions> = {}) {
  const base = folder();
  const project = path.join(base, 'project');
  mkdirSync(project);
  writeFileSync(path.join(project, 'uv.lock'), LOCK);
  const log = path.join(base, 'uv.log');
  const uv = script(path.join(base, 'uv'), `exec '${node}' '${here('./fake-uv.mjs')}' "$@"`);
  const data = path.join(base, 'data');
  // > The variables are what the server has, and uv receives them.
  const environment: NodeJS.ProcessEnv = {
    ...{ PATH: process.env.PATH, FAKE_UV_LOG: log },
    ...{ HTTPS_PROXY: 'http://proxy.example:3128', VIRTUAL_ENV: '/home/cook/session-venv' },
  };
  const python = createPythonEnvironment({ uv, data, project, environment, ...options });
  const calls = (): Record<string, unknown>[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  return { base, project, data, uv, environment, python, calls, log };
}
const signal = () => new AbortController().signal;

describe('the Python environment', () => {
  test('installs into a folder that the lock names, with the exact uv arguments', async () => {
    const { python, data, project, calls, environment } = kitchen();
    const interpreter = await python.interpreter(signal());
    const folder = path.join(data, 'python', hashOf(LOCK));
    expect(interpreter).toBe(path.join(folder, 'bin', 'python'));
    expect(existsSync(path.join(folder, 'ready'))).toBe(true);
    expect(calls()).toEqual([
      {
        ...{ cwd: project, target: folder },
        args: [
          ...['sync', '--frozen', '--no-build', '--no-dev', '--no-install-project'],
          ...['--compile-bytecode', '--link-mode', 'copy', '--no-progress'],
        ],
        virtualEnv: null,
        proxy: 'http://proxy.example:3128',
      },
    ]);
    // < The server's own variables stay as they were.
    expect(environment.VIRTUAL_ENV).toBe('/home/cook/session-venv');
    expect(environment.UV_PROJECT_ENVIRONMENT).toBeUndefined();
  });

  test('takes the data folder from Claude Code, and a new folder for a changed lock', async () => {
    const { base, project, uv, environment } = kitchen();
    environment.CLAUDE_PLUGIN_DATA = path.join(base, 'plugin-data');
    const install = () =>
      createPythonEnvironment({ uv, project, environment }).interpreter(signal());
    const named = (lock: string) =>
      path.join(base, 'plugin-data', 'python', hashOf(lock), 'bin', 'python');
    expect(await install()).toBe(named(LOCK));
    const changed = LOCK + '[[package]]\n';
    writeFileSync(path.join(project, 'uv.lock'), changed);
    expect(await install()).toBe(named(changed));
  });

  test('names the interpreter of Windows in its Scripts folder', async () => {
    const { python, data, project, uv, environment } = kitchen();
    await python.interpreter(signal());
    const windows = createPythonEnvironment({ uv, data, project, environment, platform: 'win32' });
    expect(await windows.interpreter(signal())).toBe(
      path.join(data, 'python', hashOf(LOCK), 'Scripts', 'python.exe'),
    );
  });

  test('uses a finished environment without uv', async () => {
    const { python, data, project, environment, calls } = kitchen();
    const first = await python.interpreter(signal());
    // > A new server, and a uv that is gone, find the environment as the first one left it.
    const again = createPythonEnvironment({ uv: '/home/cook/gone/uv', data, project, environment });
    expect(await again.interpreter(signal())).toBe(first);
    expect(await python.interpreter(signal())).toBe(first);
    expect(calls()).toHaveLength(1);
  });

  test('refuses with the last lines of uv, and installs again at the next call', async () => {
    const { python, environment, calls, data } = kitchen();
    environment.FAKE_UV_MODE = 'fail';
    const refusal: unknown = await python.interpreter(signal()).catch((error) => error);
    expect(refusal).toBeInstanceOf(Refusal);
    const message = (refusal as Refusal).message;
    expect(message).toContain('uv could not install the Python packages for the image tools');
    expect(message).toContain('error: step 4 failed');
    expect(message).toContain('error: step 8 failed');
    expect(message).not.toContain('error: step 3 failed');
    expect(existsSync(path.join(data, 'python', hashOf(LOCK), 'ready'))).toBe(false);

    delete environment.FAKE_UV_MODE;
    expect(await python.interpreter(signal())).toEndWith(path.join('bin', 'python'));
    expect(calls()).toHaveLength(2);
  });

  test('says when uv cannot be started', async () => {
    const { base, project, data, environment } = kitchen();
    const missing = createPythonEnvironment({
      ...{ uv: path.join(base, 'missing', 'uv'), data, project, environment },
    });
    await expect(missing.interpreter(signal())).rejects.toThrow(/could not install.*ENOENT/s);
  });

  test('lets calls at the same time share one installation', async () => {
    const { python, environment, calls } = kitchen();
    environment.FAKE_UV_MODE = 'slow';
    const interpreters = await Promise.all([1, 2, 3].map(() => python.interpreter(signal())));
    expect(new Set(interpreters).size).toBe(1);
    expect(calls()).toHaveLength(1);
  });

  test('lets a call stop waiting, while the installation goes on for the others', async () => {
    const { python, environment, calls } = kitchen();
    environment.FAKE_UV_MODE = 'slow';
    const impatient = new AbortController();
    const waiting = python.interpreter(impatient.signal);
    const patient = python.interpreter(signal());
    impatient.abort(new Error('The cook gave up.'));
    await expect(waiting).rejects.toThrow('The cook gave up.');
    expect(await patient).toEndWith(path.join('bin', 'python'));
    expect(calls()).toHaveLength(1);
  });

  test('stops an installation that takes too long, and tries again at the next call', async () => {
    const { python, environment, data } = kitchen({ seconds: 0.5 });
    environment.FAKE_UV_MODE = 'hang';
    await expect(python.interpreter(signal())).rejects.toThrow(
      'uv took longer than 0.5 seconds to install the Python packages for the image tools',
    );
    expect(existsSync(path.join(data, 'python', hashOf(LOCK), 'ready'))).toBe(false);
    delete environment.FAKE_UV_MODE;
    expect(await python.interpreter(signal())).toEndWith(path.join('bin', 'python'));
  });

  test('keeps the two newest finished environments after an installation', async () => {
    const { python, data } = kitchen();
    const root = path.join(data, 'python');
    // > Three finished environments of older locks, an unfinished one and a stray file.
    for (const [name, day] of [
      ['old1', 1],
      ['old2', 2],
      ['old3', 3],
    ] as const) {
      const ready = touch(path.join(root, name, 'ready'));
      utimesSync(ready, new Date(2020, 0, day), new Date(2020, 0, day));
    }
    touch(path.join(root, 'unfinished', 'bin', 'python'));
    touch(path.join(root, 'stray.txt'));
    await python.interpreter(signal());
    const left = (name: string) => existsSync(path.join(root, name));
    expect([left('old1'), left('old2'), left('old3')]).toEqual([false, false, true]);
    expect([left(hashOf(LOCK)), left('unfinished'), left('stray.txt')]).toEqual([true, true, true]);
  });

  test('does not clean up after a failed installation', async () => {
    const { python, data, environment } = kitchen();
    const root = path.join(data, 'python');
    for (const name of ['old1', 'old2', 'old3']) touch(path.join(root, name, 'ready'));
    environment.FAKE_UV_MODE = 'fail';
    await python.interpreter(signal()).catch(() => {});
    expect(['old1', 'old2', 'old3'].every((name) => existsSync(path.join(root, name)))).toBe(true);
  });
});

// -- The worker

/** A worker whose interpreter is a stand-in, started the way the server starts Python. */
function workshop(seconds?: number) {
  const base = folder();
  const modules = path.join(base, 'modules');
  mkdirSync(modules);
  const fake = `exec '${node}' '${here('./fake-python.mjs')}' "$@"`;
  const python = script(path.join(base, 'python'), fake);
  const environment = { interpreter: async () => python };
  const worker = createImageWorker({ environment, modules, ...(seconds && { seconds }) });
  return { modules, python, worker };
}
/** What a call passes for its images. The worker reads them once the call has its place. */
const reading = (images: InputImage[]) => async () => images;
const nothing = reading([]);
const pictures = [
  { name: 'soup.png', bytes: Buffer.from('SOUP') },
  { name: 'bread.png', bytes: Buffer.from('BREAD!') },
];
const noAnswer = 'The image worker gave no answer. It may have taken too much time or memory.';

describe('the image worker', () => {
  test('sends the request line and the bytes of the images behind it', async () => {
    const { worker, modules } = workshop();
    process.env.PANTRY_TEST_SECRET = 'the cook told nobody';
    const options = { box: [1, 2] };
    const { result, images } = await worker.run<any>('echo', options, reading(pictures), signal());
    delete process.env.PANTRY_TEST_SECRET;
    expect(images).toEqual([]);
    expect(result.request).toEqual({
      ...{ operation: 'echo', options: { box: [1, 2] }, megabytes: LARGE.megabytes },
      images: [{ bytes: 4 }, { bytes: 6 }],
    });
    expect(result.received).toEqual(['SOUP', 'BREAD!']);
    expect(result.rest).toBe(0);
    expect(result.argv).toEqual(['-E', '-s', '-B', '-m', 'pantry_images']);
    expect(result.cwd).toBe(modules);
    // < The worker sees none of the user's variables.
    expect(result.env).not.toContain('PANTRY_TEST_SECRET');
    expect(result.env).not.toContain('HOME');
  });

  test('sends a request without images', async () => {
    const { worker } = workshop();
    const { result } = await worker.run<any>('echo', {}, nothing, signal());
    expect(result.request.images).toEqual([]);
  });

  test('starts NumPy and SciPy with one thread, and adds no other variable', async () => {
    const seen: NodeJS.ProcessEnv[] = [];
    const worker = createImageWorker({
      environment: { interpreter: async () => '/home/cook/python' },
      run: async (_command, _args, _request, _bytes, { env }) => {
        seen.push(env);
        return Buffer.from('{"result":1}\n');
      },
    });
    await worker.run('echo', {}, nothing, signal());
    const bare = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
    const threads = { OPENBLAS_NUM_THREADS: '1', DUCC0_NUM_THREADS: '1' };
    expect(seen).toEqual([{ ...bare, ...threads }]);
  });

  test('returns the result with the answer images behind its line', async () => {
    const { worker } = workshop();
    const answer = await worker.run(
      'images',
      {
        result: { width: 3 },
        images: [
          { mimeType: 'image/png', text: 'HEAT' },
          { mimeType: 'image/webp', text: 'MAP!!' },
        ],
      },
      reading(pictures),
      signal(),
    );
    expect(answer.result).toEqual({ width: 3 });
    expect(answer.images.map(({ mimeType, bytes }) => [mimeType, bytes.toString()])).toEqual([
      ['image/png', 'HEAT'],
      ['image/webp', 'MAP!!'],
    ]);
  });

  test('turns a problem into a refusal, with the name of the image that it names', async () => {
    const { worker } = workshop();
    const refuse = (options: object) =>
      worker.run('problem', options, reading(pictures), signal()).catch((error) => error);
    const general = await refuse({ problem: 'The images differ in size.' });
    expect(general).toBeInstanceOf(Refusal);
    expect(general.message).toBe('The images differ in size.');
    const named = await refuse({ problem: 'It is no image.', image: 1 });
    expect(named).toBeInstanceOf(Refusal);
    expect(named.message).toBe('bread.png: It is no image.');
    expect((await refuse({ problem: 'Too many.', image: 7 })).message).toBe('Too many.');
  });

  const skewed = (skew: number) => ({
    ...{ skew, result: 1 },
    images: [{ mimeType: 'image/png', text: 'AB' }],
  });
  test.each([
    ['one that is not JSON', 'malformed', {}],
    ['with neither result nor problem', 'neither', {}],
    ['that is missing', 'silent', {}],
    ['whose images are shorter than listed', 'images', skewed(2)],
    ['whose images are longer than listed', 'images', skewed(-1)],
  ])('refuses an answer %s', async (_, operation, options) => {
    const { worker } = workshop();
    const run = worker.run(operation, options, reading(pictures), signal());
    const refusal = await run.catch((error) => error);
    expect(refusal).toBeInstanceOf(Refusal);
    expect(refusal.message).toBe(noAnswer);
  });

  test('refuses when the interpreter cannot be installed', async () => {
    const worker = createImageWorker({
      environment: {
        interpreter: async () => {
          throw new Refusal('uv could not install the Python packages for the image tools.');
        },
      },
    });
    await expect(worker.run('echo', {}, nothing, signal())).rejects.toThrow('could not install');
  });

  test('stops with its signal, before and during the run', async () => {
    const { worker } = workshop();
    const before = AbortSignal.abort(new Error('The cook left.'));
    await expect(worker.run('echo', {}, nothing, before)).rejects.toThrow('The cook left.');
    const during = new AbortController();
    const running = worker.run('sleep', { milliseconds: 20_000 }, nothing, during.signal);
    setTimeout(() => during.abort(new Error('The cook left.')), 300);
    const started = Date.now();
    await expect(running).rejects.toThrow('The cook left.');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test('runs two workers at once, and the others wait for their turn', async () => {
    const { worker } = workshop();
    const sleep = () => worker.run<any>('sleep', { milliseconds: 600 }, nothing, signal());
    const times = (await Promise.all([sleep(), sleep(), sleep(), sleep()])).map(
      ({ result }) => result as { startedAt: number; endedAt: number },
    );
    const [first, second, ...others] = times.sort((a, b) => a.startedAt - b.startedAt);
    // < The first two overlap, and each of the others starts after one of them has ended.
    expect(second!.startedAt).toBeLessThan(first!.endedAt);
    const firstEnd = Math.min(first!.endedAt, second!.endedAt);
    expect(others.map(({ startedAt }) => startedAt >= firstEnd)).toEqual([true, true]);
  });

  test('lets a waiting call leave the queue without taking a place', async () => {
    const { worker } = workshop();
    const sleep = () => worker.run('sleep', { milliseconds: 600 }, nothing, signal());
    const running = [sleep(), sleep()];
    const impatient = new AbortController();
    const waiting = worker.run('echo', {}, nothing, impatient.signal);
    setTimeout(() => impatient.abort(new Error('The cook left.')), 100);
    await expect(waiting).rejects.toThrow('The cook left.');
    await Promise.all(running);
    // > Both places are free again.
    const [one, other] = await Promise.all([
      worker.run('echo', {}, nothing, signal()),
      worker.run('echo', {}, nothing, signal()),
    ]);
    expect([one.images, other.images]).toEqual([[], []]);
  });

  test('stops a worker that takes too long, and says that it gave no answer', async () => {
    const { worker } = workshop(0.5);
    const started = Date.now();
    const refusal = await worker
      .run('sleep', { milliseconds: 20_000 }, nothing, signal())
      .catch((error) => error);
    expect(refusal).toBeInstanceOf(Refusal);
    expect(refusal.message).toBe(noAnswer);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test('gets the answer of a worker that leaves without reading its input', async () => {
    const { worker } = workshop();
    // > Four MiB are more than a pipe holds, so the server writes into a pipe that has closed.
    const bytes = Buffer.alloc(4 * 1024 * 1024, 7);
    const tart = reading([{ name: 'tart.png', bytes }]);
    const { result } = await worker.run('early', {}, tart, signal());
    expect(result).toEqual({ early: true });
    // < The server went on.
    expect((await worker.run('echo', {}, nothing, signal())).images).toEqual([]);
  });

  test('reads the images only once the call has its place', async () => {
    const { worker } = workshop();
    const reads: string[] = [];
    const reader = (name: string) => async () => {
      reads.push(name);
      return [];
    };
    const sleep = (name: string) =>
      worker.run('sleep', { milliseconds: 800 }, reader(name), signal());
    const running = [sleep('first'), sleep('second')];
    const third = worker.run('echo', {}, reader('third'), signal());
    await Bun.sleep(300);
    // < The third call waits, and holds no bytes.
    expect(reads).toEqual(['first', 'second']);
    await Promise.all([...running, third]);
    expect(reads).toEqual(['first', 'second', 'third']);
  });

  test('frees the place when reading the images fails', async () => {
    const { worker } = workshop();
    const failing = async (): Promise<InputImage[]> => {
      throw new Error('The pantry door stuck.');
    };
    // > Three calls fail, one more than there are places. A place that was kept would block it.
    for (let call = 0; call < 3; call++)
      await expect(worker.run('echo', {}, failing, signal())).rejects.toThrow(
        'The pantry door stuck.',
      );
    const { result } = await worker.run<any>('echo', {}, reading(pictures), signal());
    expect(result.received).toEqual(['SOUP', 'BREAD!']);
  });

  test('refuses a call at once when too many wait for their turn', async () => {
    const { worker } = workshop();
    const leave = new AbortController();
    // > Two calls run and 32 wait, which is all that the queue holds.
    const calls = Array.from({ length: 34 }, () =>
      worker.run('sleep', { milliseconds: 20_000 }, nothing, leave.signal).catch(() => {}),
    );
    await Bun.sleep(300);
    const refusal = await worker.run('echo', {}, nothing, signal()).catch((error) => error);
    expect(refusal).toBeInstanceOf(Refusal);
    expect(refusal.message).toBe('The image tools are busy with other images. Try again.');
    leave.abort(new Error('The cook left.'));
    await Promise.all(calls);
  });

  test('installs through the environment, and starts the interpreter that it made', async () => {
    const { project, data, uv, environment, calls } = kitchen();
    const modules = folder();
    const worker = createImageWorker({
      environment: createPythonEnvironment({ uv, data, project, environment }),
      modules,
    });
    const first = await worker.run<any>('echo', {}, reading(pictures), signal());
    const second = await worker.run<any>('echo', {}, nothing, signal());
    expect([first.result.received, second.result.cwd]).toEqual([['SOUP', 'BREAD!'], modules]);
    expect(calls()).toHaveLength(1);
  });
});

// -- With the real uv

describe('the real installation', () => {
  test.skipIf(!process.env.PANTRY_TEST_INSTALL)(
    'installs the locked packages, and the interpreter imports them',
    async () => {
      const uv = findUv();
      expect(uv).toBeDefined();
      const data = folder();
      const python = createPythonEnvironment({ uv: uv!, data });
      const interpreter = await python.interpreter(signal());
      execFileSync(interpreter, ['-c', 'import numpy, PIL'], { stdio: 'pipe' });
      expect(await python.interpreter(signal())).toBe(interpreter);
    },
    300_000,
  );
});
