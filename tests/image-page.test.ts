import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pageOf, writePage } from '../src/images/page.js';

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-page-')));
  places.push(place);
  return place;
}

const sheet = Buffer.from('not a real png, but bytes that base64 can tell apart');
const encoded = sheet.toString('base64');

/** The `style` of each panel of a page, in order. */
const stylesOf = (html: string) =>
  [...html.matchAll(/<div style="([^"]*)"><\/div>/g)].map((m) => m[1]);

describe('the page of a montage', () => {
  // > A grid of four panels of different sizes on a sheet of 120 × 80 pixels.
  const grid = pageOf(
    sheet,
    [120, 80],
    [
      { name: 'a', box: [0, 0, 40, 20] },
      { name: 'b', box: [60, 0, 120, 30] },
      { name: 'c', box: [0, 40, 30, 80] },
      { name: 'd', box: [30, 30, 90, 70] },
    ],
  );

  test('cuts each panel out of the sheet by its output box', () => {
    // < The size is the sheet's width over the panel's, and the position is the box's left or top
    // < over the room that is left on that side, in percent.
    expect(stylesOf(grid)).toEqual([
      'width:min(100%,calc((100svh - 3em)*40/20));aspect-ratio:40/20;background-size:300% auto;' +
        'background-position:0% 0%',
      'width:min(100%,calc((100svh - 3em)*60/30));aspect-ratio:60/30;background-size:200% auto;' +
        'background-position:100% 0%',
      'width:min(100%,calc((100svh - 3em)*30/40));aspect-ratio:30/40;background-size:400% auto;' +
        'background-position:0% 100%',
      'width:min(100%,calc((100svh - 3em)*60/40));aspect-ratio:60/40;background-size:200% auto;' +
        'background-position:50% 75%',
    ]);
  });

  test('puts a panel as wide or as high as the sheet at position 0', () => {
    const stack = pageOf(
      sheet,
      [50, 40],
      [
        { name: 'top', box: [0, 0, 50, 10] },
        { name: 'rest', box: [0, 10, 50, 40] },
        { name: 'all', box: [0, 0, 50, 40] },
      ],
    );
    expect(stylesOf(stack).map((style) => style!.replace(/.*background-position:/, ''))).toEqual([
      '0% 0%',
      '0% 100%',
      '0% 0%',
    ]);
  });

  test('shows the first panel, and the last label leads back to the first', () => {
    expect(grid.match(/<input[^>]*checked/g)).toEqual([
      '<input type="radio" name="panel" id="p0" checked',
    ]);
    expect(grid.match(/<input /g)).toHaveLength(4);
    const leads = [...grid.matchAll(/<label for="(p\d)" id="(v\d)">/g)].map((m) => [m[2], m[1]]);
    expect(leads).toEqual([
      ['v0', 'p1'],
      ['v1', 'p2'],
      ['v2', 'p3'],
      ['v3', 'p0'],
    ]);
    expect(grid).toContain('#p3:checked~main #v3{display:block}');
  });

  test('tags each panel with its number, its name and the way on', () => {
    expect(grid).toContain('<span>1/4 · a · tap for next</span>');
    expect(grid).toContain('<span>4/4 · d · tap for next</span>');
  });

  test('keeps the tag off the panel, and lets the whole window react to a tap', () => {
    // < A tag on the panel hid the changed spot, and a thumb missed a strip of a few pixels.
    expect(grid.match(/<\/div><span>/g)).toHaveLength(4);
    expect(grid).not.toContain('position:absolute');
    expect(grid).toMatch(/main>label\{[^}]*min-height:100svh/);
  });

  test('shows a name as text, and not as markup', () => {
    const html = pageOf(
      sheet,
      [20, 10],
      [
        { name: `<i>"new"</i> & 'old'`, box: [0, 0, 10, 10] },
        { name: 'b', box: [10, 0, 20, 10] },
      ],
    );
    expect(html).toContain('1/2 · &#60;i&#62;&#34;new&#34;&#60;/i&#62; &#38; &#39;old&#39; · tap');
    expect(html).not.toContain('<i>');
  });

  test('has a Content Security Policy, no script and no address', () => {
    expect(grid).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; ' +
        "style-src 'unsafe-inline'\">",
    );
    expect(grid).not.toContain('<script');
    expect(grid).not.toMatch(/https?:/);
  });

  test('holds the sheet once', () => {
    expect(grid.split(encoded)).toHaveLength(2);
    expect(grid).toContain(`url(data:image/png;base64,${encoded})`);
  });
});

describe('writing a page', () => {
  const NAME = /^montage-\d{8}-\d{6}-[0-9a-f]{8}\.html$/;

  test('creates the folder and writes the page with a name of the pattern', async () => {
    const pages = path.join(folder(), 'data', 'pages');
    const file = await writePage(pages, '<p>page</p>');
    expect(path.isAbsolute(file)).toBe(true);
    expect(path.dirname(file)).toBe(pages);
    expect(path.basename(file)).toMatch(NAME);
    expect(readFileSync(file, 'utf8')).toBe('<p>page</p>');
    // < The page holds the user's pixels, so only its owner may read it. Windows has no such bits.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test('gives two calls two files', async () => {
    const pages = folder();
    const first = await writePage(pages, 'one');
    const second = await writePage(pages, 'two');
    expect(second).not.toBe(first);
    expect(readdirSync(pages)).toHaveLength(2);
    expect(readFileSync(first, 'utf8')).toBe('one');
    expect(readFileSync(second, 'utf8')).toBe('two');
  });

  test('removes pages that are older than a day, and nothing else', async () => {
    const pages = folder();
    const stale = path.join(pages, 'montage-20200101-000000-0badf00d.html');
    const young = path.join(pages, 'montage-20200101-000000-cafebabe.html');
    const other = path.join(pages, 'notes.html');
    const different = path.join(pages, 'montage-20200101-000000-0badf00d.txt');
    for (const file of [stale, young, other, different]) writeFileSync(file, 'x');
    const old = (Date.now() - 25 * 60 * 60 * 1_000) / 1_000;
    const recent = (Date.now() - 23 * 60 * 60 * 1_000) / 1_000;
    // > The files with other names are as old as the stale page, so only their names keep them.
    for (const file of [stale, other, different]) utimesSync(file, old, old);
    utimesSync(young, recent, recent);
    const file = await writePage(pages, 'new');
    expect(existsSync(stale)).toBe(false);
    for (const kept of [young, other, different, file]) expect(existsSync(kept)).toBe(true);
  });

  test('throws the error of a folder that cannot be created', async () => {
    const blocker = path.join(folder(), 'file');
    writeFileSync(blocker, '');
    const error: unknown = await writePage(path.join(blocker, 'pages'), 'x').catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as NodeJS.ErrnoException).code).toBeString();
  });
});
