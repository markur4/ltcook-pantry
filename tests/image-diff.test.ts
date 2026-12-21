import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { MEGABYTE } from '../src/files/source.js';
import { createImageDiffTool } from '../src/images/diff.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import type { Tool } from '../src/tools/tool.js';

// > These tests run the real Python worker, with the environment that `just check-python` creates.
const root = path.join(import.meta.dir, '..');
const python =
  process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
beforeAll(() => {
  if (!existsSync(python))
    throw new Error(`There is no Python environment at ${python}. Run \`just check-python\`.`);
});

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-diff-')));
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

/** What the report says once about its bounds. */
const EXCLUSIVE = '(left, top, right, bottom; right and bottom are exclusive).';

/** A color for each place, so that a swapped or shifted pixel shows. */
const cake: Pixel = (x, y) => [10 * x + y, 20 + y, 100 + x];
/** The pixel function with some places changed, named as `x,y`. */
const edited =
  (base: Pixel, changes: Record<string, number[]>): Pixel =>
  (x, y) =>
    changes[`${x},${y}`] ?? base(x, y);

/** MAE, RMSE and PSNR as the report writes them, from the absolute errors of all samples. */
function figures(errors: number[], samples: number): string {
  const mae = errors.reduce((sum, error) => sum + error, 0) / samples;
  const rmse = Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / samples);
  const fixed = (value: number) => value.toLocaleString('en-US', { maximumSignificantDigits: 4 });
  const psnr = (20 * Math.log10(255 / rmse)).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `MAE ${fixed(mae)}, RMSE ${fixed(rmse)}, PSNR ${psnr} dB.`;
}

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageDiffTool({ worker });
const signal = new AbortController().signal;

/** Writes the files into a new folder and calls the tool with it as the workspace. */
function setup(files: Record<string, Buffer>) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(path.join(workspace, name), bytes);
  const call = (request: object, using: Tool = tool, at = workspace) =>
    using.invoke(request, { workspace: at, signal });
  return { workspace, call };
}

describe('the report', () => {
  test('identical images get one sentence', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake), 'b.png': png(4, 3, cake) });
    expect(await call({ before: 'a.png', after: 'b.png' })).toBe(
      'The images are identical: 4 × 3 pixels, RGB.',
    );
  });

  test('a change outside the allowed box is found with its position and bounds', async () => {
    const { call } = setup({
      'before.png': png(4, 3, cake),
      'after.png': png(4, 3, edited(cake, { '3,2': [cake(3, 2)[0]! + 9, ...cake(3, 2).slice(1)] })),
    });
    const text = await call({ before: 'before.png', after: 'after.png', allowedBox: [0, 0, 3, 3] });
    expect(text).toBe(
      [
        '4 × 3 pixels, compared in RGB.',
        `Changed: 1 pixel, within [3, 2, 4, 3] ${EXCLUSIVE}`,
        'Largest change: 9 of 255 in one channel, at x=3, y=2.',
        'Inside the allowed box [0, 0, 3, 3]: 0 pixels changed. ' +
          'Outside it: 1 pixel changed, within [3, 2, 4, 3].',
        'Above the threshold 0 (a channel differs by more than that): 1 pixel.',
        'MAE 0.25, RMSE 1.5, PSNR 44.61 dB.',
      ].join('\n'),
    );
    expect(figures([9], 36)).toBe('MAE 0.25, RMSE 1.5, PSNR 44.61 dB.');
  });

  test('a change inside the allowed box is not outside it', async () => {
    const { call } = setup({
      'a.png': png(4, 3, cake),
      'b.png': png(4, 3, edited(cake, { '1,1': [0, 0, 0] })),
    });
    const text = await call({ before: 'a.png', after: 'b.png', allowedBox: [1, 1, 2, 2] });
    expect(text).toContain(
      'Inside the allowed box [1, 1, 2, 2]: 1 pixel changed. Outside it: nothing changed.',
    );
  });

  test('a mask separates the changes inside from those outside', async () => {
    const mask: Pixel = (x) => [x < 2 ? 255 : 0];
    const { call } = setup({
      'a.png': png(4, 3, cake),
      'b.png': png(4, 3, edited(cake, { '0,0': [0, 25, 100], '3,1': [31, 21, 105] })),
      'mask.png': png(4, 3, mask),
    });
    const text = await call({ before: 'a.png', after: 'b.png', allowedMask: 'mask.png' });
    expect(text).toContain('Changed: 2 pixels, within [0, 0, 4, 2]');
    expect(text).toContain('Largest change: 5 of 255 in one channel, at x=0, y=0.');
    expect(text).toContain(
      'Inside the allowed mask (mask.png): 1 pixel changed. ' +
        'Outside it: 1 pixel changed, within [3, 1, 4, 2].',
    );
    expect(text).toContain(figures([5, 2], 36));
  });

  test('the threshold counts the pixels above it, and the figures follow the errors', async () => {
    const gray: Pixel = (x, y) => [(x * 7 + y * 3) % 200];
    const changes = {
      '1,1': [gray(1, 1)[0]! + 4],
      '4,3': [gray(4, 3)[0]! - 10],
      '0,4': [gray(0, 4)[0]! + 1],
    };
    const { call } = setup({
      'a.png': png(5, 5, gray),
      'b.png': png(5, 5, edited(gray, changes)),
    });
    const text = await call({ before: 'a.png', after: 'b.png', threshold: 3 });
    expect(text).toBe(
      [
        '5 × 5 pixels, compared in L.',
        `Changed: 3 pixels, within [0, 1, 5, 5] ${EXCLUSIVE}`,
        'Largest change: 10 of 255 in one channel, at x=4, y=3.',
        'Above the threshold 3 (a channel differs by more than that): 2 pixels.',
        figures([4, 10, 1], 25),
      ].join('\n'),
    );
  });

  test('a palette image is compared in RGB, and the report says so', async () => {
    const palette = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ];
    const index: Pixel = (x, y) => [(x + y) % 3];
    const { call } = setup({
      'palette.png': png(4, 3, index, palette),
      'rgb.png': png(4, 3, (x, y) => palette[(x + y) % 3]!),
    });
    expect(await call({ before: 'palette.png', after: 'rgb.png' })).toBe(
      [
        'The images are identical: 4 × 3 pixels, RGB.',
        'Notes:',
        '- palette.png has the mode P and was compared in RGB.',
      ].join('\n'),
    );
  });
});

describe('where the files are', () => {
  test('a relative path with checkout belongs to the checkout', async () => {
    const { workspace: checkout } = setup({ 'a.png': png(4, 3, cake), 'b.png': png(4, 3, cake) });
    const { call } = setup({});
    expect(await call({ before: 'a.png', after: 'b.png', checkout })).toStartWith(
      'The images are identical',
    );
  });

  test('an absolute path needs no checkout', async () => {
    const { workspace } = setup({ 'a.png': png(4, 3, cake), 'b.png': png(4, 3, cake) });
    const { call } = setup({});
    const request = { before: path.join(workspace, 'a.png'), after: path.join(workspace, 'b.png') };
    expect(await call(request)).toStartWith('The images are identical');
  });
});

describe('refusals', () => {
  /** A worker that fails the test when a call reaches it. */
  const untouched: Pick<ImageWorker, 'run'> = {
    run: () => Promise.reject(new Error('The worker must not be called.')),
  };

  test('a box together with a mask is refused before any file is read', async () => {
    const { call } = setup({});
    await expect(
      call(
        { before: 'a.png', after: 'b.png', allowedBox: [0, 0, 1, 1], allowedMask: 'm.png' },
        createImageDiffTool({ worker: untouched }),
      ),
    ).rejects.toThrow('Give either allowedBox or allowedMask, not both.');
  });

  test('a missing file is named', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake) });
    await expect(call({ before: 'a.png', after: 'gone.png' })).rejects.toThrow(
      'There is no file at gone.png.',
    );
    await expect(call({ before: 'a.png', after: '.' })).rejects.toThrow('. is not a file.');
  });

  test('a file over a limit is refused with its name and the limit', async () => {
    const limited = createImageDiffTool({
      worker: untouched,
      limits: { file: 2 * MEGABYTE, call: 3 * MEGABYTE },
    });
    const { call } = setup({
      'huge.png': Buffer.alloc(2 * MEGABYTE + 1),
      'big.png': Buffer.alloc(2 * MEGABYTE),
      'also.png': Buffer.alloc(2 * MEGABYTE),
    });
    await expect(call({ before: 'huge.png', after: 'big.png' }, limited)).rejects.toThrow(
      'huge.png has 2,097,153 bytes. image_diff reads up to 2 MiB per file.',
    );
    await expect(call({ before: 'big.png', after: 'also.png' }, limited)).rejects.toThrow(
      'also.png brings the images to 4,194,304 bytes. image_diff reads up to 3 MiB per call.',
    );
  });

  test('images of different sizes are refused with both sizes', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake), 'b.png': png(5, 3, cake) });
    await expect(call({ before: 'a.png', after: 'b.png' })).rejects.toThrow(
      'The images differ in size: 4 × 3 and 5 × 3.',
    );
  });

  test('a box that leaves the image is refused', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake), 'b.png': png(4, 3, cake) });
    await expect(
      call({ before: 'a.png', after: 'b.png', allowedBox: [0, 0, 5, 3] }),
    ).rejects.toThrow('A box must be nonempty and inside the image');
  });

  test('a format that is not listed is refused with the name of its file', async () => {
    const ppm = Buffer.concat([Buffer.from('P6\n1 1\n255\n'), Buffer.from([0, 0, 0])]);
    const { call } = setup({ 'before.ppm': ppm, 'after.png': png(1, 1, () => [0, 0, 0]) });
    await expect(call({ before: 'before.ppm', after: 'after.png' })).rejects.toThrow(
      'before.ppm: The format PPM is not supported.',
    );
  });

  test('a file that is no image is refused with its name', async () => {
    const { call } = setup({ 'a.png': png(4, 3, cake), 'note.png': Buffer.from('salt') });
    await expect(call({ before: 'a.png', after: 'note.png' })).rejects.toThrow(
      'note.png: The file is not a readable image.',
    );
  });

  test('inputs that do not fit the schema are refused', async () => {
    const { call } = setup({});
    for (const bad of [
      { before: 'a.png' },
      { before: 'a.png', after: 'b.png', threshold: 256 },
      { before: 'a.png', after: 'b.png', threshold: 1.5 },
      { before: 'a.png', after: 'b.png', allowedBox: [0, 0, 1] },
      { before: 'a.png', after: 'b.png', allowedBox: [-1, 0, 1, 1] },
      { before: 'a.png', after: 'b.png', size: 3 },
    ])
      await expect(call(bad)).rejects.toThrow();
  });

  test('the description stays below what Claude Code keeps', () => {
    expect(tool.description.length).toBeLessThan(4_096);
    expect(tool.inputSchema).toMatchObject({ required: ['before', 'after'] });
    expect(tool.readOnly).toBe(true);
    expect(tool.alwaysVisible).toBeUndefined();
  });
});
