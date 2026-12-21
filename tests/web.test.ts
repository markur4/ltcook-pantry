import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Place, Run, RunResult } from '../src/place/run.js';
import { createBrowser } from '../src/web/browser.js';
import {
  createLightpanda,
  LIGHTPANDA_IMAGE,
  type LightpandaOptions,
} from '../src/web/lightpanda.js';
import { createWebStore } from '../src/web/pages.js';
import { createPublicCodeTools } from '../src/web/public-code/tools.js';
import { createWebReader, type ReaderOptions, type WebReader } from '../src/web/reader.js';
import { CONTAINER, createSearxng, IMAGE, PORT, webAvailable } from '../src/web/searxng.js';
import { createWebTools } from '../src/web/tools.js';
import { verifyQuote } from '../src/web/verify.js';
import { answering } from './answering.js';

const servers: { stop(force?: boolean): unknown }[] = [];
const places: string[] = [];
const programs: (() => number[])[] = [];
const readers: WebReader[] = [];
afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.close();
  // > A failed test must not leave a stuck program behind.
  for (const pid of programs.splice(0).flatMap((running) => running()))
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // > It has just ended.
    }
  for (const server of servers.splice(0)) server.stop(true);
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
});

/** A local stand-in for SearXNG or a web site. */
function serve(answer: (request: Request) => Response): string {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: answer });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

type Command = (place: Place, command: string, args: readonly string[]) => Promise<RunResult>;
const fakeRun = (command: Command) =>
  Object.assign(command, { commandLine: async () => '' }) as unknown as Run;
const result = (code: number, stdout = '', stderr = ''): RunResult => ({
  code,
  stdout,
  stderr,
  timedOut: false,
});
const noCommand = fakeRun(async () => {
  throw new Error('No command was expected.');
});
const signal = new AbortController().signal;
const launcher = {
  command: Bun.which('node')!,
  entrypoint: path.join(import.meta.dir, '../plugin/server/web.mjs'),
};
/** The web tools with the packaged web program, which may read the stand-ins on this computer. */
function webTools(searxng: string, options: Partial<ReaderOptions> = {}) {
  const reader = createWebReader({
    ...{ launcher, browser: undefined, allowRanges: '127.0.0.1/32' },
    ...options,
  });
  readers.push(reader);
  return createWebTools(
    createSearxng({ run: noCommand, environment: { PANTRY_SEARXNG_URL: searxng } }),
    reader,
  ).map(answering);
}
const context = { workspace: '/home/cook/pantry', signal };
const install =
  'Install one of them, or set PANTRY_SEARXNG_URL to a SearXNG instance whose settings allow JSON output.';

test('web_search runs several queries, keeps distinct sources and names failed engines', async () => {
  const asked = new Map<string, URLSearchParams>();
  const base = serve((request) => {
    const parameters = new URL(request.url).searchParams;
    asked.set(parameters.get('q')!, parameters);
    if (parameters.get('q') === 'broken') return new Response('off', { status: 403 });
    return Response.json({
      results: [
        {
          url: 'https://example.org/soup#top',
          title: 'Soup  recipe',
          content: 'Salt\nand  pepper.',
        },
        { url: 'https://example.org/soup', title: 'Soup again', content: 'The same page.' },
        { url: 'javascript:alert(1)', title: 'Not a page' },
        { url: 'https://example.org/bread', title: 'Bread' },
      ],
      answers: [{ answer: 'Boil it.' }],
      unresponsive_engines: [
        ['google', 'timeout'],
        ['brave', 'too many requests'],
      ],
    });
  });
  const [search, , content] = webTools(`${base}/`);
  const reply = await search!.invoke(
    { queries: ['soup', 'broken'], language: 'de', results: 5 },
    context,
  );
  expect(reply).toBe(
    [
      's1: 2 queries, language de.',
      '',
      '## soup',
      'Answer: Boil it.',
      '1. Soup recipe',
      '   https://example.org/soup#top',
      '   Salt and pepper.',
      '2. Bread',
      '   https://example.org/bread',
      'Engines with problems: google (timeout), brave (rate limited)',
      '',
      '## broken',
      `SearXNG at ${base} gave no sources: SearXNG search error 403. This usually means that its JSON output is off.`,
    ].join('\n'),
  );
  expect(asked.get('soup')?.get('format')).toBe('json');
  expect(asked.get('soup')?.get('language')).toBe('de');
  expect(await content!.invoke({ id: 's1', find: 'bread' }, context)).toContain('2. Bread');
  const second = (await content!.invoke({ id: 's1', queryIndex: 1 }, context)) as string;
  expect(second).toContain('## broken');
  expect(second).not.toContain('## soup');
  expect(await content!.invoke({ id: 's1', queryIndex: 2 }, context)).toBe(
    's1 has no query 2. It holds 2, counted from 0.',
  );
  expect(await search!.invoke({ queries: ['broken'] }, context)).toStartWith('## broken\nSearXNG');
});

test('without an address, the first search starts the container and later ones find it', async () => {
  let up = false;
  const local = serve(() => (up ? new Response('OK') : new Response('starting', { status: 503 })));
  const calls: string[][] = [];
  const run = fakeRun(async (_, command, args) => {
    calls.push([command, ...args]);
    if (args[0] === 'start') return result(125, '', 'Error: no such container pantry-searxng');
    up = true;
    return result(0, 'a1b2c3');
  });
  const searxng = createSearxng({ run, environment: {}, platform: 'linux', local, waitSeconds: 2 });
  expect(await searxng.address('/home/cook/pantry', signal)).toEqual({ url: local });
  expect(calls.map(([command, action]) => `${command} ${action}`)).toEqual([
    'podman start',
    'podman run',
  ]);
  const created = calls[1]!;
  for (const part of [CONTAINER, IMAGE, `127.0.0.1:${PORT}:8080`]) expect(created).toContain(part);
  expect(created.find((part) => part.startsWith('PANTRY_SEARXNG_SETTINGS='))).toContain(
    'formats: [html, json]',
  );
  expect(await searxng.address('/home/cook/pantry', signal)).toEqual({ url: local });
  expect(calls).toHaveLength(2);
});

test('a start that fails says why and what to install', async () => {
  const local = serve(() => new Response('down', { status: 503 }));
  const missing = createSearxng({
    run: fakeRun(async () => result(127)),
    environment: {},
    platform: 'linux',
    local,
    waitSeconds: 1,
  });
  expect(await missing.address('/home/cook', signal)).toEqual({
    problem: `Neither podman nor docker was found. ${install}`,
  });

  const silent = createSearxng({
    run: fakeRun(async () => result(0)),
    environment: {},
    platform: 'linux',
    local,
    waitSeconds: 1,
  });
  expect(await silent.address('/home/cook', signal)).toEqual({
    problem: `The container ${CONTAINER} runs, but SearXNG did not answer at ${local} within 1 seconds. \`podman logs ${CONTAINER}\` shows why.`,
  });

  // > On Windows the container runs in the workspace's distribution, else in the default one.
  const places: Place[] = [];
  const busy = createSearxng({
    run: fakeRun(async (place, command, args) => {
      places.push(place);
      if (command === 'wsl.exe') return result(0, 'Ubuntu\n');
      return result(
        125,
        '',
        args[0] === 'run' ? 'Error: port 8890 is in use' : 'Error: no such container',
      );
    }),
    environment: {},
    platform: 'win32',
    local,
    waitSeconds: 1,
  });
  expect(await busy.address('\\\\wsl.localhost\\fedora\\home\\cook', signal)).toEqual({
    problem: `podman could not start the container ${CONTAINER} in WSL (fedora): Error: port 8890 is in use\nFix that, or set PANTRY_SEARXNG_URL to a SearXNG instance whose settings allow JSON output.`,
  });
  expect(places.map((place) => place.distro)).toEqual(['fedora', 'fedora', 'fedora']);
  await busy.address('C:\\Users\\cook\\pantry', signal);
  expect(places.slice(3).map((place) => place.distro)).toEqual([
    undefined,
    ...['Ubuntu', 'Ubuntu', 'Ubuntu'],
  ]);
});

test('a container that another session creates at the same time is used, and a broken one says why', async () => {
  let up = false;
  const local = serve(() => new Response('OK', { status: up ? 200 : 503 }));
  const taken = 'Error: the container name "pantry-searxng" is already in use';
  const start = (existing: (asked: number) => ReturnType<typeof result>) => {
    let asked = 0;
    return createSearxng({
      ...{ environment: {}, platform: 'linux', local, waitSeconds: 1 },
      run: fakeRun(async (_, __, args) =>
        args[0] === 'start' ? existing(++asked) : result(125, '', taken),
      ),
    }).address('/home/cook', signal);
  };

  const broken = await start(() => result(125, '', 'Error: port 8890 is in use'));
  expect('problem' in broken && broken.problem).toContain('Error: port 8890 is in use\n');
  const raced = await start((asked) => {
    if (asked === 1) return result(125, '', 'Error: no such container');
    up = true;
    return result(0);
  });
  expect(raced).toEqual({ url: local });
});

test('the web tools are listed only where they can work', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  places.push(folder);
  expect(webAvailable({ PANTRY_SEARXNG_URL: 'http://searx.example' }, 'linux', [])).toBe(true);
  expect(webAvailable({ PATH: folder }, 'linux', [])).toBe(false);
  writeFileSync(path.join(folder, 'docker'), '');
  expect(webAvailable({ PATH: folder }, 'linux', [])).toBe(true);
  expect(webAvailable({ SystemRoot: folder }, 'win32', [])).toBe(false);
  mkdirSync(path.join(folder, 'System32'));
  writeFileSync(path.join(folder, 'System32', 'wsl.exe'), '');
  expect(webAvailable({ SystemRoot: folder }, 'win32', [])).toBe(true);
});

test('web_fetch turns a page into Markdown and stores it; web_content reads on and finds text', async () => {
  const steps = Array.from(
    { length: 60 },
    (_, index) => `<p>Step ${index}: the cook stirs the soup and tastes it again.</p>`,
  ).join('\n');
  const base = serve((request) => {
    const { pathname } = new URL(request.url);
    const html = { 'content-type': 'text/html; charset=utf-8' };
    if (pathname === '/soup')
      return new Response(
        `<!doctype html><html><head><title>Soup</title></head><body><nav><a href="/">Home</a></nav>` +
          `<article><h1>Soup</h1>\n${steps}\n<p>Season with <a href="/salt">salt</a>.</p></article></body></html>`,
        { headers: html },
      );
    if (pathname === '/notes.txt')
      return new Response('salt\npepper\n', { headers: { 'content-type': 'text/plain' } });
    if (pathname === '/kitchen') return new Response('no robots', { status: 403 });
    if (pathname === '/menu.pdf')
      return new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } });
    return new Response('gone', { status: 404 });
  });
  const [, read, content] = webTools(base);

  const page = (await read!.invoke({ url: `${base}/soup` }, context)) as string;
  expect(page).toStartWith(`p1: Soup (${base}/soup)\nCharacters 0 to `);
  expect(page).toContain('Step 59: the cook stirs the soup');
  expect(page).toContain(`[salt](${base}/salt)`);
  expect(page).not.toContain('<p>');

  // > Reading on continues exactly where the last part ended.
  const first = (await content!.invoke({ id: 'p1', limit: 500 }, context)) as string;
  const offset = Number(/with id p1 and offset (\d+)\./.exec(first)![1]);
  const second = (await content!.invoke({ id: 'p1', offset, limit: 500 }, context)) as string;
  const body = (part: string) => part.slice(part.indexOf('\n\n') + 2);
  expect(page).toContain(body(first) + body(second));

  const found = (await read!.invoke(
    { url: `${base}/soup`, find: ['step 42', 'SALT'] },
    context,
  )) as string;
  expect(found).toStartWith(
    `p2: Soup (${base}/soup)\n"step 42" in 1 line, "SALT" in 1 line.\n-- from character `,
  );
  expect(found).toContain('Step 42: the cook');
  expect(await content!.invoke({ id: 'p2', find: 'pepper' }, context)).toContain(
    'None of "pepper" occurs',
  );

  expect(await read!.invoke({ url: `${base}/notes.txt` }, context)).toEndWith('\n\nsalt\npepper\n');
  expect(await read!.invoke({ url: `${base}/menu.pdf` }, context)).toBe(
    `${base}/menu.pdf is application/pdf, which web_fetch cannot read. It reads HTML and text. Once the file is on the disk, file_inspect opens it.`,
  );
  expect(await read!.invoke({ url: `${base}/gone` }, context)).toBe(
    `${base}/gone answered HTTP 404.`,
  );
  expect(await read!.invoke({ url: `${base}/kitchen` }, context)).toBe(
    `${base}/kitchen answered HTTP 403. The site refuses automated reads: take another source from the search.`,
  );
  expect(await read!.invoke({ url: 'ftp://example.org/x' }, context)).toBe(
    'web_fetch reads http and https addresses, and ftp://example.org/x is none. Open a local file with file_inspect.',
  );
  expect(await content!.invoke({ id: 'p99' }, context)).toStartWith(
    'There is no stored answer p99.',
  );
});

test('the store keeps only the newest answers', () => {
  const store = createWebStore(2);
  const [a, b, c] = ['a', 'b', 'c'].map((text) => store.add('page', text, text));
  expect([a, b, c].map((item) => item!.id)).toEqual(['p1', 'p2', 'p3']);
  expect(store.get('p1')).toBeUndefined();
  expect(store.get('p3')?.text).toBe('c');
});

test('a caller that gives up does not fail the others that wait for the same start', async () => {
  let up = false;
  const local = serve(() => (up ? new Response('OK') : new Response('starting', { status: 503 })));
  let started!: () => void;
  const reached = new Promise<void>((resolve) => {
    started = () => resolve();
  });
  const run = fakeRun(async (_, command, args) => {
    if (args[0] === 'start') {
      started();
      return result(125);
    }
    await Bun.sleep(50);
    up = true;
    return result(0, 'a1b2c3');
  });
  const searxng = createSearxng({ run, environment: {}, platform: 'linux', local, waitSeconds: 5 });
  const giving = new AbortController();
  const first = searxng.address('/home/cook/pantry', giving.signal);
  await reached;
  const second = searxng.address('/home/cook/pantry', signal);
  giving.abort();
  expect(
    await first.then(
      () => false,
      () => true,
    ),
  ).toBe(true);
  expect(await second).toEqual({ url: local });
});

test('a download that breaks off is reported as text', async () => {
  const base = serve(
    () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error('connection reset'));
          },
        }),
        { headers: { 'content-type': 'text/plain' } },
      ),
  );
  const [, read] = webTools(base);
  expect(await read!.invoke({ url: `${base}/notes.txt` }, context)).toStartWith(
    `${base}/notes.txt could not be read: `,
  );
});

test('a page that cannot be read says why in plain words, and what to do instead', async () => {
  const closed = serve(() => new Response(''));
  servers.at(-1)!.stop(true);
  const [, read, content] = webTools(closed);
  expect(await read!.invoke({ url: closed }, context)).toStartWith(
    `${closed} could not be read: the connection to the server failed.`,
  );
  expect(await read!.invoke({ url: 'file:///tmp/menu.md' }, context)).toBe(
    'web_fetch reads http and https addresses, and file:///tmp/menu.md is none. Open a local file with file_inspect.',
  );
  expect(await content!.invoke({ id: 'p999' }, context)).toContain(
    'Call web_search or web_fetch again to get a new one.',
  );
});

test('a malformed SearXNG address is reported as text', async () => {
  const [search] = webTools('searx local');
  expect(await search!.invoke({ queries: ['soup'] }, context)).toStartWith(
    'SearXNG at searx local could not be asked: ',
  );
});

test('web_verify finds quotes word for word and shows the longest part of one that is not there', async () => {
  const base = serve(
    () =>
      new Response(
        '<!doctype html><html><head><title>Hooks</title></head><body><article><h1>Hooks</h1>' +
          '<p>The <a href="/context">additionalContext</a> field passes a string from your hook ' +
          'into Claude’s context window.</p><p>Plain stdout is measured whole.</p></article></body></html>',
        { headers: { 'content-type': 'text/html' } },
      ),
  );
  const [, read, , verify] = webTools(base);
  expect(await read!.invoke({ url: `${base}/hooks` }, context)).toContain(
    `[additionalContext](${base}/context)`,
  );
  const quotes = [
    // > Case, punctuation, the link's address and the kind of apostrophe do not count.
    "the additionalContext field passes a string from your hook into Claude's context window",
    'The additionalContext field passes a number from your hook',
    'context window',
    'bananas grow on tall trees',
  ].map((quote) => ({ id: 'p1', quote }));
  quotes.push({ id: 'p9', quote: 'plain stdout is measured' });
  const lines = ((await verify!.invoke({ quotes }, context)) as string).split('\n');
  expect(lines[0]).toBe('1 of 5 quotes found.');
  expect(lines[1]).toMatch(
    /^1\. Found in p1 at character \d+: "The \[additionalContext\]\(http:\/\/127\.0\.0\.1:\d+\/context\) field passes a string from your hook into Claude’s context window"$/,
  );
  expect(lines[2]).toMatch(
    /^2\. Not found in p1\. Its longest part there, 5 of 9 words, at character \d+: "The \[additionalContext\]\(\S+\) field passes a"$/,
  );
  expect(lines.slice(3)).toEqual([
    '3. Too short: quote at least 3 words of p1.',
    '4. Not found in p1. No 3 of its words stand together there.',
    '5. There is no stored page p9. Fetch the source with web_fetch.',
  ]);
  // > A search answer holds snippets of other pages, so it proves no quote.
  await expect(
    verify!.invoke({ quotes: [{ id: 's1', quote: 'plain stdout is' }] }, context),
  ).rejects.toThrow();
});

test('a lone < in a page hides none of the words after it', () => {
  // > Found in the hooks reference of Claude Code: a tag pattern ran from this < to a > far below.
  const page = [
    "Claude receives the string with that tag's `<` replaced by `&lt;`.",
    '| SessionStart | Context only | No blocking or decision control |',
    'A <span class="note">tag</span> and an arrow -> stay apart.',
  ].join('\n');
  expect(verifyQuote(page, 'No blocking or decision control')).toMatchObject({ found: true });
  expect(verifyQuote(page, 'A tag and an arrow')).toMatchObject({ found: true });
});

const html = { 'content-type': 'text/html; charset=utf-8' };
const article = (title: string, text: string) =>
  new Response(
    `<!doctype html><html><head><title>${title}</title></head><body><article><h1>${title}</h1><p>${`${text} `.repeat(30)}</p></article></body></html>`,
    { headers: html },
  );

test('a search narrows by age and site, and reads its sources on request', async () => {
  let asked = new URLSearchParams();
  const base = serve((request) => {
    const url = new URL(request.url);
    if (url.pathname !== '/search') return article('Soup', 'The cook stirs the soup.');
    asked = url.searchParams;
    return Response.json({
      results: [
        { url: `${base}/soup`, title: 'Soup', content: 'Stir.' },
        { url: 'https://shop.example.org/ad', title: 'Ad', content: 'Buy.' },
      ],
    });
  });
  const [search, , content, verify] = webTools(base);
  const reply = await search!.invoke(
    {
      queries: ['soup'],
      recencyFilter: 'week',
      domainFilter: ['-example.org'],
      includeContent: true,
    },
    context,
  );
  expect(asked.get('time_range')).toBe('week');
  expect(asked.get('language')).toBe('en');
  expect(reply).toContain(`   ${base}/soup\n   Stir.\n   Page: p1, `);
  expect(reply).not.toContain('Ad');
  expect(await content!.invoke({ id: 'p1', find: 'stirs' }, context)).toContain(
    '"stirs" in 1 line',
  );
  expect(
    await verify!.invoke({ quotes: [{ id: 'p1', quote: 'the cook stirs the soup' }] }, context),
  ).toStartWith('1 of 1 quotes found.');
});

test('web_fetch reads several pages, raw text and near matches', async () => {
  const base = serve((request) => {
    const { pathname } = new URL(request.url);
    return pathname === '/gone'
      ? new Response('gone', { status: 404 })
      : article(pathname.slice(1), 'The crème brûlée rests for an hour.');
  });
  const [, read, content] = webTools(base);
  const urls = [`${base}/soup`, `${base}/gone`, `${base}/cake`];
  const all = (await read!.invoke({ urls }, context)) as string;
  expect(all).toStartWith(`p1: soup (${base}/soup)`);
  expect(all).toContain(`\n\n${base}/gone answered HTTP 404.\n\np2: cake (${base}/cake)`);

  expect(await read!.invoke({ url: urls[0], mode: 'raw' }, context)).toContain('<article>');
  const find = async (text: string, findMode?: string) =>
    (await content!.invoke({ id: 'p1', find: text, findMode }, context)) as string;
  expect(await find('CRÈME')).toContain('in 1 line');
  expect(await find('CRÈME', 'exact')).toContain('0 matches, exact search.');
  expect(await find('creme brule', 'fuzzy')).toMatch(/[1-9]\d* match(?:es)?, fuzzy search\./);
  await expect(read!.invoke({ url: urls[0], urls }, context)).rejects.toThrow();
});

test('a private address is refused until the setting allows it', async () => {
  const base = serve(() => article('Router', 'The password is soup.'));
  const [, read] = webTools(base, { allowRanges: undefined });
  expect(await read!.invoke({ url: base }, context)).toBe(
    `${base} is a private address, which web_fetch does not read. PANTRY_WEB_ALLOW_RANGES can allow it, for example with 127.0.0.0/8.`,
  );
});

// > A page that declares links, as many do for agents, still has no text of its own.
const needsScript =
  '<html><head><link rel="describedby" href="/llms.txt"></head>' +
  '<body><script>document.body.append("menu")</script></body></html>';
const soup = 'The soup of the day needs a browser. '.repeat(20);
/** What `lightpanda fetch --json` prints for a page. */
const rendered = (page: object) =>
  result(
    0,
    JSON.stringify({ http_status: 200, title: 'Menu', content: soup, error: null, ...page }),
  );
/** A browser whose container engine is a stand-in. `asked` collects what the engine was told. */
function lightpandaWith(
  answer: (args: readonly string[]) => RunResult | Promise<RunResult>,
  options: Partial<LightpandaOptions> = {},
) {
  const asked: string[][] = [];
  const run = fakeRun(async (_, command, args) => {
    asked.push([command, ...args]);
    return answer(args);
  });
  const lightpanda = createLightpanda({ run, platform: 'linux', ...options });
  return { asked, browser: createBrowser(lightpanda, {}) };
}

test('a page that needs JavaScript is read by Lightpanda in a locked container', async () => {
  const base = serve(() => new Response(needsScript, { headers: html }));
  const { asked, browser } = lightpandaWith(
    (args) => (args[0] === 'run' ? rendered({}) : result(0)),
    { allowRanges: '127.0.0.1/32, 10.0.0.0/8' },
  );
  const [, read] = webTools(base, { browser });
  const menu = await read!.invoke({ url: `${base}/menu` }, context);
  expect(menu).toStartWith(`p1: Menu (${base}/menu)`);
  expect(menu).toContain('needs a browser.');
  expect(asked.map((each) => each.slice(0, 2))).toEqual([
    ['podman', 'image'],
    ['podman', 'run'],
  ]);

  const command = asked[1]!.join(' ');
  expect(command).toMatch(/^podman run --rm --name pantry-lightpanda-\w{8} --cap-drop all /);
  expect(command).toContain('--read-only');
  expect(command).toContain('--env LIGHTPANDA_DISABLE_TELEMETRY=true');
  expect(command).toContain(`${LIGHTPANDA_IMAGE} /bin/lightpanda fetch`);
  expect(command).toContain(
    '--block-private-networks --block-cidrs -127.0.0.1/32 --block-cidrs -10.0.0.0/8',
  );
  expect(command).toEndWith(` ${base}/menu`);

  // > The next page needs only its own container.
  await read!.invoke({ url: `${base}/other` }, context);
  expect(asked).toHaveLength(3);
});

test('at most four pages are read at once, and only web addresses', async () => {
  let reading = 0;
  let most = 0;
  const run = fakeRun(async (_, __, args) => {
    if (args[0] !== 'run') return result(0);
    most = Math.max(most, ++reading);
    await Bun.sleep(20);
    reading--;
    return rendered({});
  });
  const lightpanda = createLightpanda({ run, platform: 'linux' });
  const { signal } = new AbortController();
  const read = (url: string) => lightpanda.read(url, '/home/cook/pantry', signal);
  const urls = Array.from({ length: 10 }, (_, page) => `https://example.org/${page}`);
  const pages = await Promise.all(urls.map(read));
  expect(pages).toEqual(urls.map(() => ({ title: 'Menu', markdown: soup.trim() })));
  expect(most).toBe(4);
  for (const url of ['--help', 'file:///etc/passwd'])
    expect(await read(url)).toEqual({ problem: 'the address is not an http or https address.' });
});

test('search and plain pages work when the browser has no address', async () => {
  const base = serve(() => article('Menu', 'Only the first course.'));
  const { browser } = lightpandaWith(() => rendered({}));
  const address = () => Promise.reject(new Error('listen EPERM'));
  const [, read] = webTools(base, { browser: { ...browser!, address } });
  expect(await read!.invoke({ url: base }, context)).toContain('Only the first course.');
});

test('a caller that gives up ends the container of its page', async () => {
  const stop = new AbortController();
  const { asked, browser } = lightpandaWith(async (args) => {
    if (args[0] === 'run') {
      setTimeout(() => stop.abort(new Error('The cook left.')), 20);
      await Bun.sleep(300);
    }
    return rendered({});
  });
  const base = serve(() => new Response(needsScript, { headers: html }));
  const [, read] = webTools(base, { browser });
  const call = read!.invoke({ url: base }, { ...context, signal: stop.signal });
  await expect(call).rejects.toThrow();
  await Bun.sleep(200);
  expect(asked.at(-1)).toEqual(['podman', 'kill', asked[1]![4]!]);
});

test('a page that shows little text at first gets more time', async () => {
  const base = serve(() => new Response(needsScript, { headers: html }));
  const { asked, browser } = lightpandaWith((args) =>
    args[0] !== 'run'
      ? result(0)
      : rendered({ content: args.includes('done') ? `# Menu\n\n${soup}` : 'Loading.' }),
  );
  const [, read] = webTools(base, { browser });
  expect(await read!.invoke({ url: `${base}/menu` }, context)).toContain('needs a browser.');
  expect(asked).toHaveLength(3);
});

const page = (body: string) =>
  new Response(
    `<!doctype html><html><head><title>Kitchen</title></head><body>${body}</body></html>`,
    {
      headers: html,
    },
  );
const paragraphs = (text: string, count: number) => `<p>${`${text} `.repeat(6)}</p>`.repeat(count);
const menus = '<nav><a href="/">Every menu</a></nav>';
const footer = '<footer>Imprint of the kitchen</footer>';

test('a page that the reader cuts to one part comes back whole, without its menus', async () => {
  const stoves = Array.from(
    { length: 60 },
    (_, stove) => `<li><a href="stoves/${stove}">Stove ${stove} has passed the inspection</a></li>`,
  ).join('');
  const base = serve(() =>
    page(
      `${menus}<div class="state"><h2>All stoves operational</h2><img src="da&#9;ta:image/png;base64,AAAA"></div>` +
        `<div class="list"><ul>${stoves}</ul></div>` +
        `<div class="incident"><article>${paragraphs('The oven was cold, and the cook lit it again.', 4)}</article></div>${footer}`,
    ),
  );
  const [, read, content] = webTools(base);
  const status = (await read!.invoke({ url: `${base}/status/now` }, context)) as string;
  expect(status).toContain('All stoves operational');
  expect(status).toContain(`[Stove 7 has passed the inspection](${base}/status/stoves/7)`);
  expect(status).not.toMatch(/Every menu|Imprint|base64/);
  expect(await content!.invoke({ id: 'p1', find: ['Stove 39', 'oven was cold'] }, context)).toMatch(
    /"Stove 39" in 1 line[\s\S]*"oven was cold" in /,
  );
});

/** The answer for a page with an article, and what follows it as left out by the reader. */
async function leftOut(around: string, inArticle = '') {
  const base = serve(() =>
    page(
      `${menus}${around}<article><h1>Kitchen</h1>${paragraphs('The oven was cold, and the cook lit it again.', 12)}${inArticle}</article>${footer}`,
    ),
  );
  const tools = webTools(base);
  const answer = (await tools[1]!.invoke({ url: base }, context)) as string;
  const [before, after = ''] = answer.split('## Left out by the reader\n');
  expect(before).toContain('The oven was cold');
  return { before: before!, after: after.trim(), tools };
}

test('a small part that the reader drops follows the text', async () => {
  const code =
    '<pre><code class="language-sh">stove --light\n\nstove --check all burners now</code></pre>';
  const { before, after, tools } = await leftOut(
    '<div class="state"><h2>All stoves operational</h2><span>Oven ? Operational ✅</span></div>' +
      '<div class="code"><h4>fn <a href="/stir">stirTheSoup</a>(<a href="/pot">Pot</a>)</h4></div>' +
      '<div class="related"><a href="/1">More about bread</a><a href="/2"><h3>Ten cakes</h3><p>Our baker shows them all.</p></a></div>',
    code,
  );
  expect(before).toContain('stove --check all burners now');
  expect(after).toMatch(
    /^## All stoves operational\n\nOven \? Operational ✅\n\n#### fn \[stirTheSoup\]\S+\[Pot\]\S+$/,
  );
  expect(await tools[2]!.invoke({ id: 'p1', find: ['Oven ? Operational'] }, context)).toContain(
    '"Oven ? Operational" in 1 line',
  );
});

test('a long page names the part that the reader dropped, outside the stored text', async () => {
  const { before, after, tools } = await leftOut(
    '<div class="state"><h2>All stoves operational</h2></div>',
    paragraphs('The soup was warm, and the cook tasted it with a spoon.', 20),
  );
  expect(after).toBe('');
  const offset = Number(
    /^The reader left out parts of p1\. They follow the text from offset (\d+): ## All stoves operational …\np1: /.exec(
      before,
    )?.[1],
  );
  expect(await tools[2]!.invoke({ id: 'p1', offset }, context)).toContain(
    '\n\n## Left out by the reader\n\n## All stoves operational',
  );
  const quotes = [
    { id: 'p1', quote: 'All stoves operational' },
    { id: 'p1', quote: 'They follow the text from offset' },
  ];
  expect(await tools[3]!.invoke({ quotes }, context)).toMatch(
    /1\. Found in p1[\s\S]*2\. Not found in p1/,
  );
});

test('only what is new in a list, a table or a sentence counts as left out', async () => {
  const items = '<li>Stir the soup for ten minutes</li><li>Add the salt and the pepper last</li>';
  const row = (stove: string, state: string) =>
    `<tr><td><p>${stove}</p></td><td>${state}</td></tr>`;
  const { after } = await leftOut(
    `<div class="side"><ul>${items}<li>Recall: do not eat the cheese</li></ul>` +
      '<p>On Monday the cook never lit the big oven in the kitchen of the old house again.</p></div>' +
      `<div class="side"><table>${row('Left stove', 'Operational')}${row('The right stove of the old kitchen', 'Major outage')}</table></div>`,
    `<ul>${items}</ul><p>On Monday the cook lit the big oven in the kitchen of the old house again.</p><p>The right stove of the old kitchen</p>`,
  );
  expect(after).toContain('do not eat the cheese');
  expect(after).toContain('the cook never lit the big oven');
  expect(after).toMatch(/The right stove of the old kitchen[\s\S]{0,20}Major outage/);
  expect(after).not.toMatch(/Stir the soup|Add the salt/);
});

test('a state that repeats keeps its place in the part that the reader dropped', async () => {
  const down = 'Down for longer maintenance';
  const states = ['API', 'Operational', 'Web', down, 'Database', down, 'Mail', 'Operational'];
  const { after } = await leftOut(
    `<div class="state">${states.map((state) => `<div>${state}</div>`).join('')}</div>`,
    '<p>Operational</p>',
  );
  expect(after.split(/\n+/)).toEqual(states);
});

test('signs between paragraphs do not count as left out', async () => {
  const { before, after } = await leftOut('<div><span>·</span></div>', '<p>* * *</p>');
  expect(before).not.toContain('left out');
  expect(after).toBe('');
});

test('a name that is a link stays beside its state', async () => {
  const { after } = await leftOut(
    `<table><tr><td><a href="/login">The service that checks who you are</a></td><td>Down</td></tr></table>
     <div><a href="/mail">Mail service</a></div><div>Major outage</div>
     <div><a href="/news">Seven more pots that every kitchen needs</a></div>`,
  );
  expect(after).toMatch(/The service that checks who you are[\s\S]*Down/);
  expect(after).toMatch(/Mail service[\s\S]*Major outage/);
  expect(after).not.toContain('Seven more pots');
});

test('buttons to copy known code do not bring it back', async () => {
  const code = (stove: string) =>
    `<h3>Use ${stove}</h3><div><button>Copy</button><pre><button>Copy</button><code>stove light ${stove} --heat low --time 10</code></pre></div>`;
  const { before, after } = await leftOut(
    '<h3><button>Is gas cheaper?</button></h3>',
    `${code('one') + code('two') + code('three')}<div><a href="#gas">Is gas cheaper?</a></div>`,
  );
  expect(before).toContain('stove light two');
  expect(after.trim()).toBe('### Is gas cheaper?');
  const copied = await leftOut(
    '<button><pre><code>bun add the-soup-kitchen --exact --dev</code></pre></button>',
  );
  expect(copied.after).toContain('bun add the-soup-kitchen --exact --dev');
});

test('very long gaps shrink, and the lines of code stay apart', async () => {
  const gap = `${' '.repeat(150)}</span>\n${' '.repeat(60)}<span>`;
  const { after } = await leftOut(
    `<pre><span>left pot of soup${gap}right pot of soup</span></pre><p>a${'&nbsp;'.repeat(5_000)}b</p>
     <pre>one pot of soup\n\n${' '.repeat(300)}\n\ntwo pots of soup</pre>`,
  );
  expect(after).toMatch(/left pot of soup\n {60}right pot of soup/);
  expect(after).toContain('a b');
  expect(after).toContain('one pot of soup\n\ntwo pots of soup');
});

test('code in a list or with a fence of its own hides nothing that the reader dropped', async () => {
  for (const code of [
    '<ul><li><pre><code>stove --light</code></pre></li></ul>',
    '<pre><code>```sh\nstove --light</code></pre>',
  ])
    expect(
      (await leftOut(`<div>${code}</div><div><p>All stoves are operational since noon</p></div>`))
        .after,
    ).toContain('All stoves are operational since noon');
});

test('an article in one table cell does not come back twice', async () => {
  const lines = Array.from({ length: 60 }, (_, line) => `Line ${line} says that the soup is warm.`);
  const base = serve(() =>
    page(`<table><tr><td>Kitchen news of today<br><br>${lines.join('<br><br>')}</td></tr></table>`),
  );
  const [, read] = webTools(base);
  expect(
    ((await read!.invoke({ url: base }, context)) as string).split('Line 7 says'),
  ).toHaveLength(2);
});

/**
 * Milliseconds for a page that is built to take long. GitHub's macOS needed up to 4.3 seconds for a page
 * that takes 1.2 on a desktop computer. Each slow search that was fixed held its page up for more than
 * 30 seconds, when the web program is ended, so both limits still tell slow code from a slow machine.
 */
const LONGEST_READ = process.env.CI ? 15_000 : 4_000;

test('a page built to take long is read in seconds', async () => {
  const links = `<p>[${'<a href="/1">1</a>, '.repeat(60)}and the recipes of the cook]</p>`;
  for (const around of [
    `<div>${links}</div>`,
    `<p>a${'\u2028'.repeat(400_000)}b</p>`,
    `<p>a${'&nbsp;'.repeat(400_000)}b</p>`,
    `<pre>${'\u00a0'.repeat(400_000)}b</pre>`,
    `<p>a${'<b>&nbsp;</b>'.repeat(50_000)}b</p>`,
    `<p>a${'\n&nbsp;'.repeat(200_000)}b</p>`,
    `<pre>a${'\n\u00a0'.repeat(200_000)}b</pre>`,
    `<p>a${`${'\u00a0'.repeat(199)}<!---->`.repeat(2_000)}b</p>`,
    `<p>a${`${'\u00a0'.repeat(199)}<i></i>`.repeat(2_000)}b</p>`,
    `<pre>a<b>x${' '.repeat(400_000)}\u00a0</b>b</pre>`,
    `<p>a${`${'\u00a0'.repeat(199)}<script>x</script>`.repeat(2_000)}b</p>`,
    `<p>a${`${'\u00a0'.repeat(199)}<b hidden>x</b>`.repeat(2_000)}b</p>`,
    `<table>${`${'\u00a0'.repeat(199)}<tr><td>.</td></tr>`.repeat(2_000)}</table>`,
    `<table>${'<tr><b>'.repeat(1_000)}${'. '.repeat(50_000)}</table>`,
    `<pre>${'\n'.repeat(400_000)}b</pre>`,
    `${'<div>'.repeat(2_000)}The deepest pot${'</div>'.repeat(2_000)}`,
    '<table><tr><td>'.repeat(400),
    '<p>pot</p>'.repeat(200),
  ]) {
    const started = performance.now();
    await leftOut(`<div class="side">${around}</div>`);
    expect(performance.now() - started).toBeLessThan(LONGEST_READ);
  }
}, 80_000);

test('a page with many brackets is read in seconds', async () => {
  // > The reader keeps only the article, so the whole page comes back.
  const article = `<article>${'<p>The oven was cold, so the cook went to the market and bought bread.</p>'.repeat(10)}</article>`;
  const body = `${article}<div class="sidebar">${'[12.1,45.2],'.repeat(70_000)}</div>`;
  const base = serve(
    () =>
      new Response(`<html><body>${body}</body></html>`, {
        headers: { 'content-type': 'text/html' },
      }),
  );
  const started = performance.now();
  expect(await webTools(base)[1]!.invoke({ url: base }, context)).toContain('12.1,45.2');
  expect(performance.now() - started).toBeLessThan(LONGEST_READ);
}, 40_000);

test('a menu that would fill the first answer follows the text', async () => {
  const menu = (count: number) =>
    `<div class="menu">${Array.from({ length: count }, (_, at) => `<h3>Shelf ${at}</h3><ul><li><a href="/pot-${at}">Pot number ${at} with a lid and a long handle</a></li><li>${at}.1 no changes</li></ul>`).join('')}</div>`;
  const manual = (length: number) =>
    `<h2>Name</h2><p>stove - heats a pot</p><h2>Use</h2>${'<div><p>Put the pot on the stove, turn the knob to the right and wait until the soup boils.</p></div>'.repeat(length)}`;
  const list = Array.from(
    { length: 200 },
    (_, at) => `<li><a href="/soup-${at}">Soup number ${at}</a></li>`,
  ).join('');
  const base = serve((request) => {
    const page = new URL(request.url).pathname;
    const body = {
      ...{ '/long': menu(150) + manual(90), '/short': menu(20) + manual(3), '/list': list },
      '/titled': `${menu(150)}<p><a href="/day">The soup of the day</a></p>${manual(90).replace(/^.*?<\/h2><div>/, '<div>')}`,
    }[page];
    return new Response(`<html><head><title>Stove</title></head><body>${body}</body></html>`, {
      headers: { 'content-type': 'text/html' },
    });
  });
  const tools = webTools(base);
  const read = async (page: string) =>
    (await tools[1]!.invoke({ url: `${base}/${page}` }, context)) as string;

  const long = await read('long');
  const offset = Number(
    /^p1 began with many links\. They follow its text from offset (\d+)\.$/m.exec(long)?.[1],
  );
  expect(long).toMatch(/\n\n## Name\n\nstove - heats a pot/);
  const links = (await tools[2]!.invoke({ id: 'p1', offset, limit: 50_000 }, context)) as string;
  expect(links).toContain('## Links before the text\n\n### Shelf 0');
  expect(links).toContain('Pot number 149');
  expect(links).toContain('149.1 no changes');
  expect(links).not.toContain('Put the pot on the stove');

  // > A title that is a link stays with its text.
  const titled = await read('titled');
  expect(titled).toMatch(
    /p2 began with many links\.[^]*\n\n\[The soup of the day\]\(\S+\)\n\nPut the pot on/,
  );

  // > A shorter menu leaves room for the text, and a list of links can be the content.
  for (const page of ['short', 'list']) {
    const answer = await read(page);
    expect(answer).not.toContain('began with many links');
    expect(answer).toMatch(/Pot number 0|Soup number 0/);
  }
});

/** A web program that gets stuck, ends or takes its time when an address says so. It logs its calls. */
function moodyProgram(healthy = () => true) {
  const place = mkdtempSync(path.join(tmpdir(), 'pantry-test-'));
  places.push(place);
  const entrypoint = path.join(place, 'program.mjs');
  const log = path.join(place, 'started');
  const callLog = path.join(place, 'called');
  writeFileSync(log, '');
  writeFileSync(callLog, '');
  writeFileSync(
    entrypoint,
    `import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');
const answer = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize')
    answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'kitchen', version: '1' } });
  if (method === 'ping') answer(id, {});
  if (method !== 'tools/call') return;
  appendFileSync(${JSON.stringify(callLog)}, id + '\\n');
  const { urls, includeContent } = params.arguments;
  const found = ['https://example.org/good', 'https://example.org/stuck'];
  const wanted = urls ?? (includeContent ? found : []);
  if (wanted.some((url) => url.endsWith('slow'))) await new Promise((done) => setTimeout(done, 3000));
  if (wanted.some((url) => url.endsWith('crash'))) process.exit(1);
  while (wanted.some((url) => url.endsWith('stuck')));
  const pages = wanted.map((url) => ({ url, title: 'Soup', content: 'The soup of ' + url }));
  const queries = [{ query: 'soup', sources: found.map((url) => ({ title: 'Soup', url, snippet: '' })) }];
  answer(id, { content: [], structuredContent: urls ? { pages } : { responseId: 'r1', queries, pages } });
}).on('close', () => process.exit());`,
  );
  const started = () => readFileSync(log, 'utf8').trim().split('\n').map(Number);
  const running = () =>
    started().filter((pid) => {
      try {
        return pid && process.kill(pid, 0);
      } catch {
        return false;
      }
    });
  programs.push(running);
  const alive = () => running().length;
  const called = () => readFileSync(callLog, 'utf8').length;
  const tools = webTools(
    serve(() => new Response('OK', { status: healthy() ? 200 : 503 })),
    { launcher: { ...launcher, entrypoint }, patienceMs: 1000 },
  );
  return { entrypoint, tools, started, called, alive };
}
const held =
  'could not be read: it held up or ended the program that turns pages into text. The mode raw returns its HTML.';

test('a page that holds the web program up fails alone, and the next page is read', async () => {
  const { tools, alive } = moodyProgram();
  const urls = ['good', 'stuck', 'crash', 'fine'].map((page) => `https://example.org/${page}`);
  const together = tools[1]!.invoke({ urls }, context);
  // > A call that waits for the same program is read again too.
  const beside = tools[1]!.invoke({ url: 'https://example.org/beside' }, context);
  const answer = (await together) as string;
  for (const page of ['good', 'fine'])
    expect(answer).toContain(`The soup of https://example.org/${page}`);
  for (const page of ['stuck', 'crash'])
    expect(answer).toContain(`https://example.org/${page} ${held}`);
  expect(await beside).toContain('The soup of https://example.org/beside');
  expect(await tools[1]!.invoke({ url: 'https://example.org/next' }, context)).toContain('next');
  for (let wait = 0; wait < 100 && alive() > 1; wait++) await Bun.sleep(100);
  expect(alive()).toBe(1);
}, 30_000);

test('a page that was alone in the web program is not read a second time', async () => {
  const { tools, started } = moodyProgram();
  expect(await tools[1]!.invoke({ url: 'https://example.org/stuck' }, context)).toBe(
    `https://example.org/stuck ${held}`,
  );
  expect(started()).toHaveLength(1);
}, 30_000);

test('a slow page keeps its program as long as that answers', async () => {
  const { tools } = moodyProgram();
  expect(await tools[1]!.invoke({ url: 'https://example.org/slow' }, context)).toContain(
    'The soup of https://example.org/slow',
  );
}, 30_000);

test('a search keeps its sources when one of their pages holds the program up', async () => {
  const { tools } = moodyProgram();
  const answer = (await tools[0]!.invoke(
    { queries: ['soup'], includeContent: true },
    context,
  )) as string;
  expect(answer).toContain('https://example.org/good');
  expect(answer).toMatch(/Page: p\d+, 36 characters/);
  expect(answer).toContain(`https://example.org/stuck ${held}`);
}, 30_000);

test('a search that waits while another page ends the program is asked again', async () => {
  let healthy = true;
  const { tools, called, alive } = moodyProgram(() => healthy);
  // > The first search gives the program its settings, so that the next calls share it.
  await tools[0]!.invoke({ queries: ['soup'] }, context);
  healthy = false;
  const before = called();
  const stuck = tools[1]!.invoke({ url: 'https://example.org/stuck' }, context);
  const search = tools[0]!.invoke({ queries: ['bread'] }, context);
  while (called() === before) await Bun.sleep(20);
  while (alive() > 0) await Bun.sleep(20);
  healthy = true;
  expect(await search).toContain('https://example.org/good');
  expect(await stuck).toBe(`https://example.org/stuck ${held}`);
}, 30_000);

test('a program that is held up ends with the server', async () => {
  const { entrypoint, called, alive } = moodyProgram();
  const server = Bun.spawn({
    cmd: [
      process.execPath,
      '-e',
      `import { createWebReader } from ${JSON.stringify(path.join(import.meta.dir, '../src/web/reader.ts'))};
const reader = createWebReader({ launcher: ${JSON.stringify({ ...launcher, entrypoint })}, browser: undefined });
process.once('SIGTERM', () => process.exit(143));
await reader.read(['https://example.org/stuck'], 'readable', '/home/cook/pantry', new AbortController().signal);`,
    ],
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  while (!called()) await Bun.sleep(20);
  expect(alive()).toBe(1);
  server.kill('SIGTERM');
  expect(await server.exited).toBe(143);
  for (let wait = 0; wait < 100 && alive() > 0; wait++) await Bun.sleep(20);
  expect(alive()).toBe(0);
}, 30_000);

test('a program that is held up ends after its caller gave up', async () => {
  const { tools, called, alive } = moodyProgram();
  const caller = new AbortController();
  const given = tools[1]!.invoke(
    { url: 'https://example.org/stuck' },
    { ...context, signal: caller.signal },
  );
  const failure = given.then(
    () => undefined,
    (error: unknown) => error,
  );
  // > Not after a fixed time, because a slow computer may not have started the program yet.
  while (!called()) await Bun.sleep(20);
  caller.abort();
  expect(await failure).toBeDefined();
  expect(alive()).toBe(1);
  for (let wait = 0; wait < 100 && alive() > 0; wait++) await Bun.sleep(100);
  expect(alive()).toBe(0);
}, 30_000);

test('an article comes back without the stories around it', async () => {
  const base = serve(() =>
    page(
      `${menus}<article><h1>Soup</h1>${paragraphs('The cook stirs the soup, tastes it and adds salt.', 12)}</article>` +
        `<div class="related"><a href="/1">More about bread</a> <a href="/2">More about cake</a></div>` +
        `<section id="comments">${paragraphs('More about my own soup, said a reader.', 40)}</section>${footer}`,
    ),
  );
  const [, read] = webTools(base);
  const story = await read!.invoke({ url: base }, context);
  expect(story).toContain('adds salt.');
  expect(story).not.toMatch(/Every menu|More about|Imprint/);
});

test('the browser reads a short page with scripts too, and only more of its text counts', async () => {
  const news = paragraphs('The kitchen publishes its news here.', 3);
  const script = '<script src="/news.js"></script>';
  const check = '<p>Your browser shows that it is not an automated scraper.</p>';
  const base = serve(({ url }) =>
    page(
      `<main>${news}${url.endsWith('/check') ? check : ''}${url.endsWith('/plain') ? '' : script}</main>`,
    ),
  );
  const textWith = async (answer: RunResult, address = base) => {
    const { asked, browser } = lightpandaWith((args) => (args[0] === 'run' ? answer : result(0)));
    const [, read] = webTools(base, { browser });
    const text = (await read!.invoke({ url: address }, context)) as string;
    expect(text).toContain('The kitchen publishes its news here.');
    return { text, runs: asked.filter((command) => command[1] === 'run').length };
  };
  const full = `${'The kitchen publishes its news here. '.repeat(18)}${'A new oven arrived today. '.repeat(30)}`;
  expect((await textWith(rendered({ content: full }))).text).toContain('A new oven arrived');

  const menu = `${'The kitchen publishes its news here. '.repeat(18)}Every menu`;
  expect((await textWith(rendered({ content: menu }))).text).not.toContain('Every menu');
  const stop = new AbortController();
  const { browser } = lightpandaWith(async (args) => {
    if (args[0] === 'run') stop.abort(new Error('The cook left.'));
    return rendered({ http_status: 403 });
  });
  const [, read] = webTools(base, { browser });
  await expect(read!.invoke({ url: base }, { ...context, signal: stop.signal })).rejects.toThrow();

  const failed = await textWith(rendered({ http_status: 403 }));
  expect(failed.runs).toBe(1);
  expect(failed.text).not.toContain('could not be read');

  // > A page without scripts is complete, and a check for people is not run by a program.
  for (const address of [`${base}/plain`, `${base}/check`])
    expect(await textWith(rendered({ content: full }), address)).toMatchObject({ runs: 0 });
});

test('the mode rendered asks the browser without plain HTTP, which found only a part', async () => {
  let visits = 0;
  const base = serve(() => {
    visits++;
    return article('Menu', 'Only the first course.');
  });
  const { browser } = lightpandaWith((args) => (args[0] === 'run' ? rendered({}) : result(0)));
  const [, read] = webTools(base, { browser });
  expect(await read!.invoke({ url: base }, context)).toContain('Only the first course.');
  expect(visits).toBe(1);
  expect(await read!.invoke({ url: base, mode: 'rendered' }, context)).toContain(
    'needs a browser.',
  );
  expect(visits).toBe(1);

  const [, strict] = webTools(base, { browser, allowRanges: undefined });
  expect(await strict!.invoke({ url: base, mode: 'rendered' }, context)).toContain(
    'is a private address, which web_fetch does not read.',
  );
  const [, off] = webTools(base);
  expect(await off!.invoke({ url: base, mode: 'rendered' }, context)).toBe(
    `${base} was not read: PANTRY_CRAWL4AI_URL turns the browser off. Leave out \`mode\` to read the page without one.`,
  );
});

test('the answer says why the browser did not read a page either', async () => {
  const base = serve(() => new Response('no robots', { status: 403 }));
  const refused = `${base} answered HTTP 403. The site refuses automated reads: take another source from the search.`;
  const answerTo = async (page: RunResult) => {
    const { browser } = lightpandaWith((args) => (args[0] === 'run' ? page : result(0)));
    const [, read] = webTools(base, { browser });
    return read!.invoke({ url: base }, context);
  };
  expect(await answerTo(rendered({ http_status: 403 }))).toBe(
    `${refused} Lightpanda did not read it either: the site answered HTTP 403.`,
  );
  expect(await answerTo(rendered({ http_status: 429, bot_challenge: 'vercel' }))).toBe(
    `${refused} Lightpanda did not read it either: the site lets only people in.`,
  );
  const unreachable = {
    ...{ http_status: 0, title: '', error: 'CouldntConnect' },
    content: '# Navigation failed\n\nReason: CouldntConnect',
  };
  expect(await answerTo(rendered(unreachable))).toBe(
    `${refused} Lightpanda did not read it either: it could not open the address (CouldntConnect).`,
  );
  expect(await answerTo(rendered({ content: '' }))).toBe(
    `${refused} Lightpanda did not read it either: the page shows no text.`,
  );
  expect(await answerTo(rendered({ content: 'Please wait.' }))).toBe(
    `${refused} Lightpanda did not read it either: found only 4 words: "# Menu Please wait."`,
  );
  expect(await answerTo(result(125, '', 'Error: no space\nleft on device'))).toBe(
    `${refused} Lightpanda did not read it either: podman could not run it: Error: no space left on device`,
  );
  const [, plain] = webTools(base);
  expect(await plain!.invoke({ url: base }, context)).toBe(refused);
});

test('the first page downloads Lightpanda and removes the Crawl4AI of version 0.25.0', async () => {
  const base = serve(() => new Response(needsScript, { headers: html }));
  let slow = true;
  const { asked, browser } = lightpandaWith(
    async (args) => {
      if (args[0] === 'image') return result(1);
      if (args[0] === 'pull' && slow) await Bun.sleep(300);
      return args[0] === 'run' ? rendered({}) : result(0);
    },
    { patienceSeconds: 0.1 },
  );
  const [, read] = webTools(base, { browser });
  const early = await read!.invoke({ url: `${base}/menu` }, context);
  expect(early).toStartWith(`${base}/menu could not be read: `);
  expect(early).toContain(
    'Lightpanda did not read it either: its image of 60 MB is still being downloaded.',
  );
  expect(early).toContain(`${base}/llms.txt`);
  slow = false;
  await Bun.sleep(400);
  expect(await read!.invoke({ url: `${base}/menu` }, context)).toContain('needs a browser.');
  expect(asked.slice(0, 4).map((each) => each.join(' '))).toEqual([
    `podman image inspect ${LIGHTPANDA_IMAGE}`,
    `podman pull ${LIGHTPANDA_IMAGE}`,
    'podman rm --force pantry-crawl4ai',
    'podman rmi localhost/pantry-crawl4ai:0.9.6-1',
  ]);

  const none = lightpandaWith(() => result(127));
  const [, without] = webTools(base, { browser: none.browser });
  expect(await without!.invoke({ url: `${base}/menu` }, context)).toContain(
    'Lightpanda did not read it either: neither podman nor docker was found.',
  );
});

test('a Crawl4AI of your own takes the place of Lightpanda, and off means no browser', async () => {
  const base = serve(() => new Response(needsScript, { headers: html }));
  const asked: (string | null)[] = [];
  const crawl4ai = serve((request) => {
    asked.push(new URL(request.url).pathname, request.headers.get('authorization'));
    return Response.json({ markdown: `# Menu\n\n${soup}`, success: true });
  });
  const lightpanda = createLightpanda({ run: noCommand });
  const own = { PANTRY_CRAWL4AI_URL: `${crawl4ai}/`, CRAWL4AI_API_TOKEN: 'salt' };
  const [, read] = webTools(base, { browser: createBrowser(lightpanda, own) });
  expect(await read!.invoke({ url: base }, context)).toContain('needs a browser.');
  expect(asked).toEqual(['/md', 'Bearer salt']);
  expect(createBrowser(lightpanda, { PANTRY_CRAWL4AI_URL: 'off' })).toBeUndefined();
});

test('only the web program can send pages to Lightpanda', async () => {
  const { asked, browser } = lightpandaWith(() => rendered({}));
  const { url, token } = await browser!.address('/home/cook/pantry');
  const ask = (headers: Record<string, string>) =>
    fetch(`${url}/md`, { method: 'POST', headers, body: '{"url":"https://example.org"}' });
  expect((await ask({})).status).toBe(401);
  expect((await ask({ authorization: 'Bearer pepper' })).status).toBe(401);
  expect(asked).toEqual([]);
  expect((await ask({ authorization: `Bearer ${token}` })).status).toBe(200);
  browser!.close();
});

test('public code is found on grep.app, and a file comes with the login of the GitHub CLI', async () => {
  const fetched = globalThis.fetch;
  const asked: string[] = [];
  const match =
    'Repository: cook/soup\nPath: src/pot.ts\nURL: https://github.com/cook/soup/blob/main/src/pot.ts\nLicense: MIT\n--- Snippet 1 (Line 1) ---\nstir(pot);';
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return Response.json({ id: 1, result: { content: [{ type: 'text', text: match }] } });
  }) as unknown as typeof fetch;
  const commands: string[] = [];
  const run = fakeRun(async (_, command, args) => {
    commands.push([command, ...args].join(' '));
    return result(
      0,
      'HTTP/2.0 200 OK\nContent-Type: application/vnd.github.raw+json\r\n\r\nsalt\npepper\nstir(pot);\n',
    );
  });
  const store = createWebStore();
  try {
    const [search, read] = createPublicCodeTools(run, store, {}).map(answering);
    const reply = await search!.invoke({ query: 'stir(', repo: 'cook/soup' }, context);
    expect(reply).toStartWith('s1: stir(\n');
    expect(reply).toContain('stir(pot);');
    expect(asked).toEqual(['https://mcp.grep.app/']);

    const url = 'https://github.com/cook/soup/blob/main/src/pot.ts';
    expect(await read!.invoke({ url, startLine: 2 }, context)).toBe(
      `p2: cook/soup/src/pot.ts at main, lines 2 to 3 of 3 (${url})\nCharacters 0 to 17 of 17.\n\npepper\nstir(pot);`,
    );
    expect(commands[0]).toContain(
      'gh api --hostname github.com repos/cook/soup/contents/src/pot.ts',
    );
    expect(await read!.invoke({ repo: 'cook/soup', path: '../pot' }, context)).toStartWith(
      'No file can be read with this input: path must be a relative file path',
    );
    expect(store.get('p2')?.text).toContain('pepper');
    globalThis.fetch = (async () =>
      new Response('', { status: 504, statusText: 'Gateway Timeout' })) as unknown as typeof fetch;
    expect(await search!.invoke({ query: 'stir(' }, context)).toBe(
      'The search on grep.app failed: HTTP 504 Gateway Timeout. This often passes: search once more.',
    );
  } finally {
    globalThis.fetch = fetched;
  }
  expect(createPublicCodeTools(run, store, { PANTRY_PUBLIC_CODE_SEARCH: 'off' })).toEqual([]);
});
