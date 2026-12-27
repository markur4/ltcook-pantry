import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { missingFolder } from '../src/place/paths.js';
import { hostPath, locate, type Run } from '../src/place/run.js';
import { askUntilFound, defaultDistribution, sessionPlace } from '../src/place/session.js';

/** A session on Windows, and how often it asked WSL for the default distribution. */
function windows(workspace: string, distro: string | undefined = 'Fedora') {
  let asked = 0;
  return {
    asked: () => asked,
    home: (...named: (string | undefined)[]) =>
      sessionPlace(workspace, named, {
        platform: 'win32',
        ask: async () => {
          asked += 1;
          return distro;
        },
      }),
  };
}

test('a Linux path beside a workspace on a Windows drive belongs to the default distribution', async () => {
  const { home, asked } = windows('C:\\kitchen');
  const session = await home(undefined, '/home/cook/menu');
  expect(session).toEqual({ directory: 'C:\\kitchen', linuxPathsIn: 'Fedora' });
  expect(asked()).toBe(1);
  const menu = locate('/home/cook/menu', session, 'win32');
  expect(menu).toEqual({ directory: '/home/cook/menu', distro: 'Fedora' });
  expect(hostPath(menu)).toEndWith('\\Fedora\\home\\cook\\menu');

  // > The workspace itself and another checkout on Windows stay there, and still know the distribution.
  const other = locate('D:\\cellar', session, 'win32');
  expect(other).toEqual({ directory: 'D:\\cellar', linuxPathsIn: 'Fedora' });
  expect(locate('/srv/wine.md', other, 'win32')).toEqual({
    directory: '/srv/wine.md',
    distro: 'Fedora',
  });
});

test('a Windows drive that is named as in WSL is read by Windows itself', async () => {
  const { home, asked } = windows('C:\\kitchen');
  const session = await home('/mnt/d/my menu');
  expect(locate('/mnt/d/my menu', session, 'win32')).toEqual({ directory: 'D:\\my menu' });
  expect(asked()).toBe(0);
});

test('WSL is asked only for a path that needs it', async () => {
  const drive = windows('C:\\kitchen');
  const paths = ['C:\\menu', 'src/soup.ts', '//wsl.localhost/debian/srv', undefined];
  expect(await drive.home(...paths)).toEqual({ directory: 'C:\\kitchen' });
  // > This one exists from the root of the current drive, which is how Windows reads it.
  expect(await drive.home('/')).toEqual({ directory: 'C:\\kitchen' });
  expect(drive.asked()).toBe(0);

  const share = windows('\\\\wsl.localhost\\debian\\home\\cook');
  expect(await share.home('/srv/menu')).toEqual({ directory: '/home/cook', distro: 'debian' });
  expect(share.asked()).toBe(0);

  const ask = () => Promise.reject(new Error('Linux asks nobody.'));
  expect(await sessionPlace('/home/cook', ['/gone/menu'], { platform: 'linux', ask })).toEqual({
    directory: '/home/cook',
  });
});

// > On Linux and macOS a real folder stands in for one below the root of the current Windows drive.
test.skipIf(process.platform === 'win32')(
  'a path that Windows has stays there, also beside one in WSL',
  async () => {
    const { home, asked } = windows('C:\\kitchen');
    const here = tmpdir();
    expect(await home(`${here}:Setup`)).toEqual({ directory: 'C:\\kitchen' });
    expect(asked()).toBe(0);

    const session = await home(here, '/gone/menu');
    expect(locate(here, session, 'win32').distro).toBeUndefined();
    expect(locate('/gone/menu', session, 'win32').distro).toBe('Fedora');
  },
);

test('a call that writes does not send its output to WSL when Windows has an input', async () => {
  let asked = 0;
  const ask = async () => {
    asked += 1;
    return 'Fedora';
  };
  const place = (...named: string[]) =>
    sessionPlace('C:\\kitchen', named, { platform: 'win32', ask, writes: true });
  expect(await place('/', '/gone/new.png')).toEqual({ directory: 'C:\\kitchen' });
  expect(asked).toBe(0);
  expect((await place('/gone/soup.png', '/gone/new.png')).linuxPathsIn).toBe('Fedora');
});

test('without WSL a Linux path stays as it is named', async () => {
  // > A default value would replace `undefined`, so this session has an empty name.
  const session = await windows('C:\\kitchen', '').home('/gone/menu');
  expect(session).toEqual({ directory: 'C:\\kitchen' });
  const gone = locate('/gone/menu', session, 'win32');
  expect(gone).toEqual({ directory: '/gone/menu' });
  expect(await missingFolder(gone)).toBe('/gone/menu does not exist.');
});

test('the default distribution is what wsl.exe answers, or nothing', async () => {
  const wsl = (code: number, stdout: string) =>
    defaultDistribution(
      (async () => ({ code, stdout, stderr: '', timedOut: false })) as unknown as Run,
      AbortSignal.timeout(1_000),
    );
  expect(await wsl(0, 'Fedora\n')).toBe('Fedora');
  expect(await wsl(1, 'WSL is not installed.')).toBeUndefined();
  expect(await wsl(127, '')).toBeUndefined();
});

test('keeps the distribution that WSL named, and asks again after no answer', async () => {
  const answers = [undefined, new Error('WSL is too slow.'), 'Fedora', 'debian'];
  const ask = askUntilFound(async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  expect(await ask()).toBeUndefined();
  expect(await ask()).toBeUndefined();
  expect(await Promise.all([ask(), ask()])).toEqual(['Fedora', 'Fedora']);
  expect(await ask()).toBe('Fedora');
});
