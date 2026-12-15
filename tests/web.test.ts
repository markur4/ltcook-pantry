import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Place, Run, RunResult } from '../src/place/run.js';
import { createWebStore } from '../src/web/pages.js';
import { CONTAINER, createSearxng, IMAGE, PORT, webAvailable } from '../src/web/searxng.js';
import { createWebTools } from '../src/web/tools.js';
import { verifyQuote } from '../src/web/verify.js';

const servers: { stop(force?: boolean): unknown }[] = [];
const places: string[] = [];
afterEach(() => {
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
const context = { workspace: '/home/cook/pantry', signal };
const install =
  'Install podman, or set PANTRY_SEARXNG_URL to a SearXNG instance whose settings allow JSON output.';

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
  const searxng = createSearxng({
    run: noCommand,
    environment: { PANTRY_SEARXNG_URL: `${base}/` },
  });
  const [search, , content] = createWebTools(searxng);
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
      'Engines that did not answer: google (timeout), brave (too many requests)',
      '',
      '## broken',
      `SearXNG at ${base} answered HTTP 403, which usually means its JSON output is off.`,
    ].join('\n'),
  );
  expect(asked.get('soup')?.get('format')).toBe('json');
  expect(asked.get('soup')?.get('language')).toBe('de');
  expect(await content!.invoke({ id: 's1', find: 'bread' }, context)).toContain('2. Bread');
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
    problem: `The container ${CONTAINER} runs, but SearXNG did not answer at ${local} within 1 s. \`podman logs ${CONTAINER}\` shows why.`,
  });

  // > On Windows the container runs in the workspace's distribution, else in the default one.
  const places: Place[] = [];
  const busy = createSearxng({
    run: fakeRun(async (place, command, args) => {
      places.push(place);
      if (command === 'wsl.exe') return result(0, 'Ubuntu\n');
      return args[0] === 'run' ? result(125, '', 'Error: port 8890 is in use') : result(125);
    }),
    environment: {},
    platform: 'win32',
    local,
    waitSeconds: 1,
  });
  expect(await busy.address('\\\\wsl.localhost\\fedora\\home\\cook', signal)).toEqual({
    problem: `podman could not start the container ${CONTAINER} in WSL (fedora): Error: port 8890 is in use\nFix that, or set PANTRY_SEARXNG_URL to a SearXNG instance whose settings allow JSON output.`,
  });
  expect(places.map((place) => place.distro)).toEqual(['fedora', 'fedora']);
  await busy.address('C:\\Users\\cook\\pantry', signal);
  expect(places.slice(2).map((place) => place.distro)).toEqual([undefined, 'Ubuntu', 'Ubuntu']);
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
  const searxng = createSearxng({ run: noCommand, environment: { PANTRY_SEARXNG_URL: base } });
  const [, read, content] = createWebTools(searxng);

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
    `${base}/menu.pdf is application/pdf, which web_fetch cannot read. It reads HTML and text.`,
  );
  expect(await read!.invoke({ url: `${base}/gone` }, context)).toBe(
    `${base}/gone answered HTTP 404.`,
  );
  expect(await read!.invoke({ url: `${base}/kitchen` }, context)).toBe(
    `${base}/kitchen answered HTTP 403. The site refuses automated reads: take another source from the search.`,
  );
  expect(await read!.invoke({ url: 'ftp://example.org/x' }, context)).toBe(
    'web_fetch reads http and https addresses. ftp://example.org/x is not one.',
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
  const fetched = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(new Error('connection reset'));
        },
      }),
      { headers: { 'content-type': 'text/plain' } },
    )) as unknown as typeof fetch;
  try {
    const searxng = createSearxng({
      run: noCommand,
      environment: { PANTRY_SEARXNG_URL: 'http://127.0.0.1:9' },
    });
    const [, read] = createWebTools(searxng);
    expect(await read!.invoke({ url: 'https://example.org/notes.txt' }, context)).toBe(
      'https://example.org/notes.txt did not finish: connection reset',
    );
  } finally {
    globalThis.fetch = fetched;
  }
});

test('a malformed SearXNG address is reported as text', async () => {
  const searxng = createSearxng({
    run: noCommand,
    environment: { PANTRY_SEARXNG_URL: 'searx local' },
  });
  const [search] = createWebTools(searxng);
  expect(await search!.invoke({ queries: ['soup'] }, context)).toStartWith(
    '## soup\nSearXNG at searx local did not answer: ',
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
  const searxng = createSearxng({ run: noCommand, environment: { PANTRY_SEARXNG_URL: base } });
  const [, read, , verify] = createWebTools(searxng);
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
