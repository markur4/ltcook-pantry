import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { MEGABYTE } from '../src/files/source.js';
import { createImageMontageTool } from '../src/images/montage.js';
import { createImageWorker, type ImageWorker, type InputImage } from '../src/images/worker.js';
import { createPantryServer } from '../src/mcp/server.js';
import { ImageAnswer, Refusal, type Tool } from '../src/tools/tool.js';

// > These tests run the real Python worker, with the environment that `just check-python` creates.
const root = path.join(import.meta.dir, '..');
const python =
  process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
// > Without the environment, these tests are skipped, and one warning says why.
const hasPython = existsSync(python);
if (!hasPython)
  console.warn(`Skipped: there is no Python environment at ${python}. Run \`just check-python\`.`);
const withWorker = describe.skipIf(!hasPython);

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-montage-')));
  places.push(place);
  return place;
}

type Pixel = (x: number, y: number) => number[];

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

/**
 * An 8-bit PNG with real checksums. One value per pixel makes it gray, or a palette image where a
 * palette is given. Three values make it RGB.
 */
function png(width: number, height: number, pixel: Pixel, palette?: number[][]): Buffer {
  const channels = pixel(0, 0).length;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = palette ? 3 : channels === 3 ? 2 : 0;
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: width }, (_, x) => pixel(x, y)).flat()]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(palette ? [chunk('PLTE', Buffer.from(palette.flat()))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A color for each place, so that a swapped or shifted panel shows. */
const cake: Pixel = (x, y) => [10 * x + y, 20 + y, 100 + x];

/** The size of an answer image, read from its header, after the signature and the length. */
function sizeOf(bytes: Uint8Array): [number, number] {
  const data = Buffer.from(bytes);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(data.subarray(0, 8)).toEqual(signature);
  expect(data.toString('ascii', 12, 16)).toBe('IHDR');
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageMontageTool({ worker });
const signal = new AbortController().signal;

/** Writes the files into a new folder and calls the tool with it as the workspace. */
function setup(files: Record<string, Buffer>) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(path.join(workspace, name), bytes);
  const call = (request: object, using: Tool = tool, at = workspace) =>
    using.invoke(request, { workspace: at, signal });
  /** The answer of a call that must hold one sheet. */
  const sheet = async (request: object, using?: Tool) => {
    const answer = await call(request, using);
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe('image/png');
    return { text, size: sizeOf(images[0]!.data) };
  };
  return { workspace, call, sheet };
}

/** Two files of different sizes: `a.png` is 10 × 5 and `b.png` is 7 × 9. */
const pair = () => setup({ 'a.png': png(10, 5, cake), 'b.png': png(7, 9, cake) });
const BOXES = 'Panels (boxes are [left, top, right, bottom]; right and bottom are exclusive):';

withWorker('the sheet', () => {
  test('puts panels of two files and one file twice in a row, reading each file once', async () => {
    const { sheet } = pair();
    const reads: string[][] = [];
    const sent: object[] = [];
    const recording: Pick<ImageWorker, 'run'> = {
      run: (operation, options, read, abort) => {
        sent.push(options);
        const spy = async () => {
          const images = await read();
          reads.push(images.map(({ name }) => name));
          return images;
        };
        return worker.run(operation, options, spy, abort);
      },
    };
    const request = {
      panels: [{ file: 'a.png' }, { file: 'b.png' }, { file: './a.png' }],
    };
    const { text, size } = await sheet(request, createImageMontageTool({ worker: recording }));
    expect(size).toEqual([27, 9]);
    expect(text).toBe(
      [
        'The sheet is 27 × 9 pixels, at scale 1.',
        BOXES,
        '1. a.png: source [0, 0, 10, 5], output [0, 0, 10, 5]',
        '2. b.png: source [0, 0, 7, 9], output [10, 0, 17, 9]',
        '3. ./a.png: source [0, 0, 10, 5], output [17, 0, 27, 5]',
      ].join('\n'),
    );
    // < `./a.png` is the file `a.png`, so one file was read, and two panels name it.
    expect(reads).toEqual([['a.png', 'b.png']]);
    expect(sent).toEqual([
      {
        panels: [
          { image: 0, box: null },
          { image: 1, box: null },
          { image: 0, box: null },
        ],
        ...{ layout: 'row', columns: null, box: null, scale: 1 },
      },
    ]);
  });

  test('crops a panel to its own box, or else to the shared box', async () => {
    const { sheet } = pair();
    const { text, size } = await sheet({
      panels: [{ file: 'a.png', box: [0, 0, 4, 3] }, { file: 'b.png' }],
      box: [1, 1, 6, 5],
    });
    expect(size).toEqual([9, 4]);
    expect(text).toBe(
      [
        'The sheet is 9 × 4 pixels, at scale 1.',
        BOXES,
        '1. a.png: source [0, 0, 4, 3], output [0, 0, 4, 3]',
        '2. b.png: source [1, 1, 6, 5], output [4, 0, 9, 4]',
      ].join('\n'),
    );
  });

  test('draws a caption for each label, and names the label in the text', async () => {
    const { sheet } = pair();
    const plain = await sheet({ panels: [{ file: 'a.png' }, { file: 'b.png' }] });
    const labeled = await sheet({
      panels: [
        { file: 'a.png', label: 'before' },
        { file: 'b.png', label: 'after' },
      ],
    });
    expect(plain.size).toEqual([17, 9]);
    // < The captions add room on both sides of the panels.
    expect(labeled.size[0]).toBeGreaterThan(plain.size[0]);
    expect(labeled.size[1]).toBeGreaterThan(plain.size[1]);
    expect(labeled.text).toContain('1. "before" (a.png): source [0, 0, 10, 5], output [');
    expect(labeled.text).toContain('2. "after" (b.png): source [0, 0, 7, 9], output [');
  });

  test.each([
    ['a row', { layout: 'row' }, [27, 9]],
    ['a row by default', {}, [27, 9]],
    ['a column', { layout: 'column' }, [10, 19]],
    ['a grid of two columns', { layout: 'grid', columns: 2 }, [17, 14]],
    ['a grid that picks its columns', { layout: 'grid' }, [17, 14]],
    ['a grid of one column', { layout: 'grid', columns: 1 }, [10, 19]],
  ])('lays three panels out as %s', async (_, layout, expected) => {
    const { sheet } = pair();
    const panels = [{ file: 'a.png' }, { file: 'b.png' }, { file: 'a.png' }];
    expect((await sheet({ panels, ...layout })).size).toEqual(expected as [number, number]);
  });

  test('scales every panel', async () => {
    const { sheet } = pair();
    const { text, size } = await sheet({
      panels: [{ file: 'a.png', box: [1, 1, 5, 4] }],
      scale: 2,
    });
    expect(size).toEqual([8, 6]);
    expect(text).toContain('The sheet is 8 × 6 pixels, at scale 2.');
    expect(text).toContain('1. a.png: source [1, 1, 5, 4], output [0, 0, 8, 6]');
  });

  test('names an input that the worker converted', async () => {
    const palette = [
      [255, 0, 0],
      [0, 255, 0],
    ];
    const { sheet } = setup({
      'palette.png': png(4, 3, (x) => [x % 2], palette),
      'rgb.png': png(4, 3, cake),
    });
    const { text } = await sheet({ panels: [{ file: 'palette.png' }, { file: 'rgb.png' }] });
    expect(text).toEndWith(
      'Notes:\n- palette.png has the mode P and was converted to an 8-bit image.',
    );
  });

  test('a relative path with checkout belongs to the checkout', async () => {
    const { workspace: checkout } = pair();
    const { sheet } = setup({});
    expect((await sheet({ panels: [{ file: 'a.png' }], checkout })).size).toEqual([10, 5]);
  });
});

withWorker('a sheet above the limit', () => {
  const files = () => setup({ 'wide.png': png(1_000, 10, () => [200]) });
  const panels = [{ file: 'wide.png' }, { file: 'wide.png' }];

  test('is refused with the scale that fits, and that scale then works', async () => {
    const { call, sheet } = files();
    const refusal = await call({ panels }).catch((error: Error) => error);
    expect(refusal).toBeInstanceOf(Error);
    const message = (refusal as Error).message;
    expect(message).toBe(
      'The sheet would be 2000 × 10 pixels, above the limit of 1,568 on the long side. ' +
        'Use scale 0.78 or less.',
    );
    const suggested = Number(/Use scale (\d\.\d\d) or less/.exec(message)![1]);
    const { size, text } = await sheet({ panels, scale: suggested });
    expect(size).toEqual([1_560, 8]);
    expect(text).toStartWith('The sheet is 1,560 × 8 pixels, at scale 0.78.');
  });

  test('is refused with advice when no scale makes it fit', async () => {
    const { call } = files();
    const label = 'x'.repeat(200);
    const crowd = Array.from({ length: 24 }, () => ({ file: 'wide.png', label }));
    await expect(call({ panels: crowd })).rejects.toThrow(
      'No scale makes it fit. Use fewer panels, a smaller box or shorter labels.',
    );
  });

  test('is shown at the size of its largest allowed side', async () => {
    const { sheet } = setup({ 'tall.png': png(2, 1_568, () => [9]) });
    expect((await sheet({ panels: [{ file: 'tall.png' }] })).size).toEqual([2, 1_568]);
  });
});

withWorker('the page', () => {
  const two = [{ file: 'a.png', label: 'before' }, { file: 'b.png' }];
  const base64Of = (answer: ImageAnswer) => Buffer.from(answer.images[0]!.data).toString('base64');

  test('is written for two panels, and the last line of the text names it', async () => {
    const pages = path.join(folder(), 'pages');
    const { call } = pair();
    const answer = (await call(
      { panels: two },
      createImageMontageTool({ worker, pages }),
    )) as ImageAnswer;
    expect(answer.images).toHaveLength(1);
    const lines = answer.text.split('\n');
    const last = lines.at(-1)!;
    expect(last).toStartWith(`Page: ${pages}${path.sep}montage-`);
    const file = last.slice('Page: '.length);
    expect(readdirSync(pages)).toEqual([path.basename(file)]);
    // < The page holds the sheet that the agent got, and no line of the text before it changed.
    const html = readFileSync(file, 'utf8');
    expect(html).toContain(`url(data:image/png;base64,${base64Of(answer)})`);
    expect(lines.at(-2)).toStartWith('2. b.png: source [0, 0, 7, 9], output [');
  });

  test('names each panel by its label, or else by the base name of its file', async () => {
    const pages = folder();
    const { call, workspace } = pair();
    const absolute = path.join(workspace, 'b.png');
    const answer = (await call(
      { panels: [{ file: 'a.png', label: 'before' }, { file: absolute }] },
      createImageMontageTool({ worker, pages }),
    )) as ImageAnswer;
    const html = readFileSync(answer.text.split('\n').at(-1)!.slice('Page: '.length), 'utf8');
    expect(html).toContain('<span>1/2 · before · tap for next</span>');
    expect(html).toContain('<span>2/2 · b.png · tap for next</span>');
  });

  test('is left out for one panel, with `page: false` and without a folder', async () => {
    const pages = folder();
    const { sheet } = pair();
    const plain = (await sheet({ panels: two })).text;
    const writing = createImageMontageTool({ worker, pages });
    const one = await sheet({ panels: [{ file: 'a.png' }] }, writing);
    const off = await sheet({ panels: two, page: false }, writing);
    const without = await sheet({ panels: two }, tool);
    expect(readdirSync(pages)).toEqual([]);
    expect(one.text).not.toContain('Page');
    expect(off.text).toBe(plain);
    expect(without.text).toBe(plain);
    expect(plain).not.toContain('Page');
  });

  test('is no refusal when it cannot be written, and the sheet is answered', async () => {
    const blocker = path.join(folder(), 'file');
    writeFileSync(blocker, '');
    const { call } = pair();
    const failing = createImageMontageTool({ worker, pages: path.join(blocker, 'pages') });
    const answer = (await call({ panels: two }, failing)) as ImageAnswer;
    expect(answer.images).toHaveLength(1);
    expect(answer.text.split('\n').at(-1)).toMatch(
      /^No page: it could not be written \([A-Z]+\)\.$/,
    );
  });

  test('is an input of the tool that defaults to true, beside the optional `output`', () => {
    expect(tool.inputSchema).toMatchObject({
      properties: { page: { type: 'boolean', default: true }, output: { type: 'string' } },
    });
  });
});

/** The size of an 8-bit RGBA PNG and its bytes, four for each pixel, row by row. */
function decoded(bytes: Buffer): { size: [number, number]; pixels: Buffer } {
  const [width, height] = sizeOf(bytes);
  expect([bytes[24], bytes[25], bytes[28]]).toEqual([8, 6, 0]); // < 8 bits, RGBA, not interlaced
  const data: Buffer[] = [];
  for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12)
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT')
      data.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(data));
  const row = width * 4;
  const pixels = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!;
    for (let x = 0; x < row; x++) {
      const at = y * row + x;
      const left = x < 4 ? 0 : pixels[at - 4]!;
      const up = y === 0 ? 0 : pixels[at - row]!;
      const corner = x < 4 || y === 0 ? 0 : pixels[at - row - 4]!;
      const guess = left + up - corner;
      const [a, b, c] = [left, up, corner].map((value) => Math.abs(guess - value));
      const paeth = a! <= b! && a! <= c! ? left : b! <= c! ? up : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!;
      pixels[at] = (raw[y * (row + 1) + 1 + x]! + predicted) & 255;
    }
  }
  return { size: [width, height], pixels };
}

/** The pixels of one box of a decoded sheet. */
function region(sheet: ReturnType<typeof decoded>, [left, top, right, bottom]: number[]): Buffer {
  const row = sheet.size[0] * 4;
  return Buffer.concat(
    Array.from({ length: bottom! - top! }, (_, y) =>
      sheet.pixels.subarray((top! + y) * row + left! * 4, (top! + y) * row + right! * 4),
    ),
  );
}

/** The names in a folder, in order. */
const listed = (place: string) => readdirSync(place).sort();

/** Two coordinate grids of 30 × 25 pixels. Only the blue value tells them apart. */
const grid =
  (blue: number): Pixel =>
  (x, y) => [8 * x, 9 * y, blue];
const grids = () =>
  setup({ 'before.png': png(30, 25, grid(40)), 'after.png': png(30, 25, grid(200)) });
const boxed = (before: string, after: string) => [
  { file: 'before.png', label: before, box: [5, 7, 21, 19] },
  { file: 'after.png', label: after, box: [5, 7, 21, 19] },
];

withWorker('a saved sheet', () => {
  /** The region that the sheet must show, cut and enlarged by Pillow without the tool. */
  function enlarged(file: string): Buffer {
    const script =
      'import sys; from PIL import Image; ' +
      'crop = Image.open(sys.argv[1]).crop((5, 7, 21, 19)).convert("RGBA"); ' +
      'sys.stdout.buffer.write(crop.resize((32, 24), Image.Resampling.LANCZOS).tobytes())';
    const run = Bun.spawnSync([python, '-c', script, file]);
    expect(run.exitCode).toBe(0);
    return Buffer.from(run.stdout);
  }

  /** The regions of both grids, as the sheet must show them. */
  const expected = (workspace: string) =>
    ['before.png', 'after.png'].map((name) => enlarged(path.join(workspace, name)));

  /** Checks the two panels of a saved sheet against the text of its answer and against Pillow. */
  function expectPanels(file: string, text: string, [before, after]: Buffer[]) {
    const sheet = decoded(readFileSync(file));
    const outputs = [...text.matchAll(/source \[5, 7, 21, 19\], output \[(.*)\]/g)].map((found) =>
      found[1]!.split(', ').map(Number),
    );
    expect(outputs).toHaveLength(2);
    const [first, second] = outputs as [number[], number[]];
    // < Before stands left of After, and each region is 32 × 24 pixels without its caption.
    expect(first).toEqual([0, 0, 32, 24]);
    expect(second[0]).toBeGreaterThanOrEqual(32);
    expect([second[1], second[2]! - second[0]!, second[3]]).toEqual([0, 32, 24]);
    expect(region(sheet, first).equals(before!)).toBe(true);
    expect(region(sheet, second).equals(after!)).toBe(true);
  }

  test('has the bytes of the picture in the answer, with the panels in their order', async () => {
    const { call, workspace } = grids();
    const request = { panels: boxed('Before', 'After'), scale: 2, page: false };
    const plain = (await call(request)) as ImageAnswer;
    // < The folder `review` does not exist yet.
    const answer = (await call({ ...request, output: 'review/sheet.png' })) as ImageAnswer;
    const [width, height] = sizeOf(answer.images[0]!.data);
    expect(answer.text).toBe(`Wrote review/sheet.png: ${width} × ${height}, RGBA.\n${plain.text}`);
    expect(answer.images).toEqual(plain.images);
    const file = path.join(workspace, 'review', 'sheet.png');
    expect(readFileSync(file)).toEqual(Buffer.from(answer.images[0]!.data));
    expectPanels(file, answer.text, expected(workspace));
  });

  test('of a grid with other labels than ASCII stands alone, beside the page', async () => {
    const pages = folder();
    const { call, workspace } = grids();
    const writing = createImageMontageTool({ worker, pages });
    const request = {
      panels: boxed('Vorher – Käse', 'Après – crème'),
      ...{ layout: 'grid', scale: 2 },
    };
    const output = path.join(workspace, 'sheet.png');
    const answer = (await call({ ...request, output }, writing)) as ImageAnswer;
    const lines = answer.text.split('\n');
    expect(lines[0]).toStartWith(`Wrote ${output}: `);
    expect(lines.at(-2)).toStartWith('2. "Après – crème" (after.png): source');
    const page = lines.at(-1)!.slice('Page: '.length);
    expect(listed(pages)).toEqual([path.basename(page)]);
    expect(listed(workspace)).toEqual(['after.png', 'before.png', 'sheet.png']);
    expect(readFileSync(output)).toEqual(Buffer.from(answer.images[0]!.data));

    // < The sheet is moved away, and then the page and the inputs are gone.
    const regions = expected(workspace);
    const moved = path.join(folder(), 'moved.png');
    writeFileSync(moved, readFileSync(output));
    for (const gone of [page, output]) rmSync(gone);
    for (const name of ['before.png', 'after.png']) rmSync(path.join(workspace, name));
    expectPanels(moved, answer.text, regions);
  });

  test('is not written without `output`, and the text stays as it was', async () => {
    const pages = folder();
    const { call, workspace } = pair();
    const writing = createImageMontageTool({ worker, pages });
    const request = { panels: [{ file: 'a.png' }, { file: 'b.png' }] };
    const answer = (await call(request, writing)) as ImageAnswer;
    const [page] = listed(pages);
    expect(answer.text).toBe(
      [
        'The sheet is 17 × 9 pixels, at scale 1.',
        BOXES,
        '1. a.png: source [0, 0, 10, 5], output [0, 0, 10, 5]',
        '2. b.png: source [0, 0, 7, 9], output [10, 0, 17, 9]',
        `Page: ${path.join(pages, page!)}`,
      ].join('\n'),
    );
    expect(page).toEndWith('.html');
    expect(listed(pages)).toHaveLength(1);
    expect(listed(workspace)).toEqual(['a.png', 'b.png']);
  });

  test('stays as it is when the page fails', async () => {
    const blocker = path.join(folder(), 'file');
    writeFileSync(blocker, '');
    const { call, workspace } = pair();
    const failing = createImageMontageTool({ worker, pages: path.join(blocker, 'pages') });
    const request = { panels: [{ file: 'a.png' }, { file: 'b.png' }], output: 'sheet.png' };
    const answer = (await call(request, failing)) as ImageAnswer;
    expect(answer.text.split('\n')[0]).toBe('Wrote sheet.png: 17 × 9, RGBA.');
    expect(answer.text.split('\n').at(-1)).toMatch(
      /^No page: it could not be written \([A-Z]+\)\.$/,
    );
    const file = path.join(workspace, 'sheet.png');
    expect(readFileSync(file)).toEqual(Buffer.from(answer.images[0]!.data));
  });
});

describe('an output that cannot be saved', () => {
  const panels = [{ file: 'before.png' }, { file: 'after.png' }];
  /** The sources of a workspace of `grids`, to see that they keep every byte. */
  const sources = (workspace: string) =>
    ['before.png', 'after.png'].map((name) => readFileSync(path.join(workspace, name)));
  /**
   * A stand-in for the worker, which notes that it ran and answers with a few bytes. It names two
   * panels, because a page is only written for two or more.
   */
  function standIn(meanwhile: () => void = () => {}) {
    let runs = 0;
    const panel = { label: '', source_box: [0, 0, 1, 1], output_box: [0, 0, 1, 1] };
    const result = { size: [1, 1], scale: 1, panels: [panel, panel], inputs: [] };
    const worker: Pick<ImageWorker, 'run'> = {
      run: async () => {
        runs += 1;
        meanwhile();
        const images = [{ mimeType: 'image/png', bytes: Buffer.from('a picture') }];
        return { images, result } as never;
      },
    };
    const pages = folder();
    return { pages, tool: createImageMontageTool({ worker, pages }), runs: () => runs };
  }

  test('is refused before anything is rendered: not a PNG, taken, or an input', async () => {
    const { call, workspace } = grids();
    const at = (name: string) => path.join(workspace, name);
    const { tool: using, runs, pages } = standIn();
    writeFileSync(at('taken.png'), 'mine');
    linkSync(at('before.png'), at('hard.png'));
    const inputs = ['before.png', './after.png', 'hard.png'];
    const taken = ['taken.png'];
    // > Windows needs a special right for a link.
    if (process.platform !== 'win32') {
      symlinkSync(at('before.png'), at('alias.png'));
      symlinkSync(at('nowhere'), at('dead.png'));
      inputs.push('alias.png');
      taken.push('dead.png');
    }
    // > Other letters name the same file only on a file system that ignores case.
    if (existsSync(at('BEFORE.png'))) inputs.push('BEFORE.png');
    const before = sources(workspace);
    const names = listed(workspace);

    const refused = async (output: string, message: string) =>
      expect(call({ panels, output }, using)).rejects.toThrow(new Refusal(message));
    for (const output of ['sheet.jpg', 'sheet'])
      await refused(output, `${output} must end in .png. It is written as a lossless PNG file.`);
    for (const output of inputs)
      await refused(output, `${output} is an input. Write the result to a new file.`);
    for (const output of taken) await refused(output, `${output} exists. Choose another name.`);

    expect(runs()).toBe(0);
    expect(sources(workspace)).toEqual(before);
    expect(readFileSync(at('taken.png'), 'utf8')).toBe('mine');
    expect(listed(workspace)).toEqual(names);
    expect(listed(pages)).toEqual([]);
  });

  test('is refused where its folder cannot be written, without a file or a page', async () => {
    const { call, workspace } = grids();
    const { tool: using, pages } = standIn();
    writeFileSync(path.join(workspace, 'file'), '');
    const before = sources(workspace);
    await expect(call({ panels, output: 'file/sheet.png' }, using)).rejects.toThrow(
      /^file\/sheet\.png could not be written \([A-Z]+\)\.$/,
    );
    // > Root may write everywhere, and Windows has no such bits.
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = path.join(workspace, 'locked');
      mkdirSync(locked, { mode: 0o500 });
      await expect(call({ panels, output: 'locked/sheet.png' }, using)).rejects.toThrow(
        new Refusal('locked/sheet.png could not be written (EACCES).'),
      );
      expect(listed(locked)).toEqual([]);
    }
    expect(sources(workspace)).toEqual(before);
    expect(listed(pages)).toEqual([]);
  });

  test('is refused when a file appeared meanwhile, which stays as it is', async () => {
    const { call, workspace } = grids();
    const file = path.join(workspace, 'sheet.png');
    const { tool: using, pages } = standIn(() => writeFileSync(file, 'theirs'));
    await expect(call({ panels, output: 'sheet.png' }, using)).rejects.toThrow(
      new Refusal('sheet.png exists. Choose another name.'),
    );
    expect(readFileSync(file, 'utf8')).toBe('theirs');
    expect(listed(pages)).toEqual([]);
  });

  // > A limit on the size of files makes a real write stop half-way. Windows has no such limit.
  test.skipIf(process.platform === 'win32')('leaves no part of a half-written file', () => {
    const source = png(4, 3, cake);
    const { workspace } = setup({ 'a.png': source });
    const pages = folder();
    const script = path.join(folder(), 'call.ts');
    const montage = path.join(root, 'src', 'images', 'montage.ts');
    // < The process may write files of 8,192 bytes, and the picture has 20,000.
    writeFileSync(
      script,
      `import { createImageMontageTool } from ${JSON.stringify(montage)};
const images = [{ mimeType: 'image/png', bytes: Buffer.alloc(20000) }];
const result = { size: [1, 1], scale: 1, panels: [], inputs: [] };
const worker = { run: async () => ({ images, result }) };
const tool = createImageMontageTool({ worker, pages: ${JSON.stringify(pages)} });
const context = { workspace: ${JSON.stringify(workspace)}, signal: new AbortController().signal };
await tool.invoke({ panels: [{ file: 'a.png' }], output: 'sheet.png' }, context).then(
  () => console.log('saved'),
  (error) => console.log(error.message),
);
`,
    );
    // > The ignored signal turns the limit into the error `EFBIG`, in place of ending the process.
    const shell = `trap '' XFSZ; ulimit -f 8; exec "$0" "$@"`;
    const run = Bun.spawnSync(['bash', '-c', shell, process.execPath, script], {
      env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.stdout.toString()).toBe('sheet.png could not be written (EFBIG).\n');
    expect(listed(workspace)).toEqual(['a.png']);
    expect(readFileSync(path.join(workspace, 'a.png')).equals(source)).toBe(true);
    expect(listed(pages)).toEqual([]);
  });
});

test('a host reads that the tool writes and only adds, and nothing new about other tools', async () => {
  const other = (name: string, readOnly: boolean): Tool => ({
    name,
    readOnly,
    description: name,
    inputSchema: { type: 'object' },
    invoke: async () => name,
  });
  const server = createPantryServer({
    tools: [tool, other('reads', true), other('writes', false)],
    workspace: folder(),
    version: '0.0.0',
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const { tools } = await client.listTools();
    expect(tools.map(({ name, annotations }) => [name, annotations])).toStrictEqual([
      ['image_montage', { readOnlyHint: false, destructiveHint: false, openWorldHint: false }],
      ['reads', { readOnlyHint: true }],
      ['writes', { readOnlyHint: false }],
    ]);
  } finally {
    await client.close();
  }
});

withWorker('refusals', () => {
  test('a box that leaves its image is refused with the name of its file', async () => {
    const { call } = pair();
    await expect(
      call({ panels: [{ file: 'a.png' }, { file: 'b.png', box: [0, 0, 8, 9] }] }),
    ).rejects.toThrow('b.png: panels[1]: A box must be nonempty and inside the image.');
  });

  test('a file that is no image is refused with its name', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake), 'note.png': Buffer.from('salt') });
    await expect(call({ panels: [{ file: 'a.png' }, { file: 'note.png' }] })).rejects.toThrow(
      'note.png: The file is not a readable image.',
    );
  });

  test('a label of two lines is refused', async () => {
    const { call } = pair();
    await expect(call({ panels: [{ file: 'a.png', label: 'one\ntwo' }] })).rejects.toThrow(
      'Labels must be single-line printable text.',
    );
  });

  test('columns beyond the panels are refused', async () => {
    const { call } = pair();
    await expect(call({ panels: [{ file: 'a.png' }], layout: 'grid', columns: 2 })).rejects.toThrow(
      'Columns must be a grid column count between 1 and the panel count.',
    );
  });
});

describe('refusals before the worker', () => {
  /** A worker that fails the test when a call reaches it. */
  const untouched: Pick<ImageWorker, 'run'> = {
    run: () => Promise.reject(new Error('The worker must not be called.')),
  };
  const guarded = createImageMontageTool({ worker: untouched });

  test('columns without a grid are refused', async () => {
    const { call } = setup({});
    await expect(call({ panels: [{ file: 'a.png' }], columns: 2 }, guarded)).rejects.toThrow(
      'Give columns only together with the layout grid.',
    );
    await expect(
      call({ panels: [{ file: 'a.png' }], layout: 'column', columns: 2 }, guarded),
    ).rejects.toThrow('Give columns only together with the layout grid.');
  });

  test('a missing file is named', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake) });
    await expect(
      call({ panels: [{ file: 'a.png' }, { file: 'gone.png' }] }, guarded),
    ).rejects.toThrow('There is no file at gone.png.');
    await expect(call({ panels: [{ file: '.' }] }, guarded)).rejects.toThrow('. is not a file.');
  });

  test('inputs that do not fit the schema are refused', async () => {
    const { call } = setup({});
    const panel = { file: 'a.png' };
    for (const bad of [
      {},
      { panels: [] },
      { panels: Array.from({ length: 25 }, () => panel) },
      { panels: [{}] },
      { panels: [{ file: '' }] },
      { panels: [{ file: 'a.png', label: 'x'.repeat(201) }] },
      { panels: [{ file: 'a.png', box: [0, 0, 1] }] },
      { panels: [{ file: 'a.png', box: [-1, 0, 1, 1] }] },
      { panels: [{ file: 'a.png', size: 3 }] },
      { panels: [panel], layout: 'diagonal' },
      { panels: [panel], columns: 0 },
      { panels: [panel], columns: 1.5 },
      { panels: [panel], box: [0, 0, 1.5, 1] },
      { panels: [panel], scale: 0 },
      { panels: [panel], scale: -1 },
      { panels: [panel], page: 'yes' },
      { panels: [panel], size: 3 },
    ])
      await expect(call(bad, guarded)).rejects.toThrow();
  });

  test('the byte limits count each distinct file once, and name the tool', async () => {
    const limited = (worker: Pick<ImageWorker, 'run'>) =>
      createImageMontageTool({ worker, limits: { file: 2 * MEGABYTE, call: 3 * MEGABYTE } });
    const { call } = setup({
      'huge.png': Buffer.alloc(2 * MEGABYTE + 1),
      'big.png': Buffer.alloc(2 * MEGABYTE),
      'also.png': Buffer.alloc(2 * MEGABYTE),
    });
    await expect(call({ panels: [{ file: 'huge.png' }] }, limited(untouched))).rejects.toThrow(
      'huge.png has 2,097,153 bytes. image_montage reads up to 2 MiB per file.',
    );
    await expect(
      call({ panels: [{ file: 'big.png' }, { file: 'also.png' }] }, limited(untouched)),
    ).rejects.toThrow(
      'also.png brings the images to 4,194,304 bytes. image_montage reads up to 3 MiB per call.',
    );
    // < The same file in two panels adds its bytes once, so this call reaches the worker.
    const read: InputImage[][] = [];
    const fake: Pick<ImageWorker, 'run'> = {
      run: async (_operation, _options, reading) => {
        read.push(await reading());
        // > A worker's answer of the right shape; the generic `Result` cannot be named here.
        return {
          images: [{ mimeType: 'image/png', bytes: Buffer.from('PNG') }],
          result: {
            ...{ size: [1, 1], scale: 1 },
            panels: Array.from({ length: 2 }, () => ({
              ...{ label: '', source_box: [0, 0, 1, 1], output_box: [0, 0, 1, 1] },
            })),
            inputs: [{ format: 'PNG', mode: 'RGB', frames: 1, oriented: false }],
          },
        } as never;
      },
    };
    const request = { panels: [{ file: 'big.png' }, { file: 'big.png' }] };
    expect(await call(request, limited(fake))).toBeInstanceOf(ImageAnswer);
    expect(read.map((images) => images.map(({ bytes }) => bytes.length))).toEqual([[2 * MEGABYTE]]);
  });

  test('an answer from the worker without an image is refused', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake) });
    const empty: Pick<ImageWorker, 'run'> = {
      // > Only the missing image matters here.
      run: async () =>
        ({
          images: [],
          result: { size: [1, 1], scale: 1, panels: [], inputs: [] },
        }) as never,
    };
    await expect(
      call({ panels: [{ file: 'a.png' }] }, createImageMontageTool({ worker: empty })),
    ).rejects.toThrow('The image worker gave no image.');
  });

  test('the description stays below what Claude Code keeps', () => {
    expect(tool.name).toBe('image_montage');
    expect(tool.description.length).toBeLessThan(4_096);
    expect(tool.inputSchema).toMatchObject({ required: ['panels'] });
    expect([tool.readOnly, tool.addsOnly]).toEqual([false, true]);
    expect(tool.alwaysVisible).toBeUndefined();
  });
});
