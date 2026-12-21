import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { MEGABYTE } from '../src/files/source.js';
import { createImageDiffTool } from '../src/images/diff.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import { ImageAnswer, type Tool } from '../src/tools/tool.js';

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

withWorker('the report', () => {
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

withWorker('where the files are', () => {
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

withWorker('refusals', () => {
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

/** The size of an answer image, read from its header, after the signature and the length. */
function sizeOf(bytes: Uint8Array): [number, number] {
  const data = Buffer.from(bytes);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(data.subarray(0, 8)).toEqual(signature);
  expect(data.toString('ascii', 12, 16)).toBe('IHDR');
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

/** The gray levels of an 8-bit gray PNG, row by row. */
function levelsOf(bytes: Uint8Array): number[][] {
  const data = Buffer.from(bytes);
  const [width, height] = sizeOf(data);
  // < Bit depth 8 and color type 0 are gray.
  expect([data[24], data[25]]).toEqual([8, 0]);
  const parts: Buffer[] = [];
  for (let at = 8; at < data.length; at += data.readUInt32BE(at) + 12)
    if (data.toString('ascii', at + 4, at + 8) === 'IDAT')
      parts.push(data.subarray(at + 8, at + 8 + data.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(parts));
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const start = y * (width + 1);
    const above = rows[y - 1] ?? new Array<number>(width).fill(0);
    const row: number[] = [];
    for (let x = 0; x < width; x++) {
      const left = row[x - 1] ?? 0;
      const corner = above[x - 1] ?? 0;
      const predicted = [
        0,
        left,
        above[x]!,
        (left + above[x]!) >> 1,
        paeth(left, above[x]!, corner),
      ][raw[start]!]!;
      row.push((raw[start + 1 + x]! + predicted) & 255);
    }
    rows.push(row);
  }
  return rows;
}

function paeth(left: number, above: number, corner: number): number {
  const estimate = left + above - corner;
  const distances = [left, above, corner].map((value) => Math.abs(estimate - value));
  return [left, above, corner][distances.indexOf(Math.min(...distances))]!;
}

/** The level that the heatmap gives a change, as the Design states it. */
const level = (delta: number) => (delta === 0 ? 0 : 64 + Math.floor((delta * 191) / 255));

const HEAT_LEGEND =
  'Black is unchanged. A changed pixel is 64 + delta × 191 // 255, where delta is its largest ' +
  'channel change, so a change of 1 is dark gray (64) and a change of 255 is white.';

withWorker('the heatmap', () => {
  /** Gray images of 6 × 4, with three changes of 1, 10 and 255. */
  const gray: Pixel = (x) => [x === 4 ? 0 : 100];
  const changes = { '2,1': [101], '0,0': [110], '4,3': [255] };
  const files = { 'a.png': png(6, 4, gray), 'b.png': png(6, 4, edited(gray, changes)) };
  const expected = Array.from({ length: 4 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => {
      const change = changes[`${x},${y}` as keyof typeof changes];
      return change ? level(Math.abs(change[0]! - gray(x, y)[0]!)) : 0;
    }),
  );

  test('shows the whole image, and every change as a level above black', async () => {
    const { call } = setup(files);
    const request = { before: 'a.png', after: 'b.png', heatmap: true };
    const answer = await call(request);
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as unknown as ImageAnswer;
    const plain = await call({ before: 'a.png', after: 'b.png' });
    expect(text).toBe(`${plain}\nHeatmap: the box [0, 0, 6, 4], 6 × 4 pixels. ${HEAT_LEGEND}`);
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe('image/png');
    expect(sizeOf(images[0]!.data)).toEqual([6, 4]);
    expect(levelsOf(images[0]!.data)).toEqual(expected);
    // < A change of 1 is dark gray, one of 10 is lighter, and one of 255 is white.
    expect([expected[1]![2], expected[0]![0], expected[3]![4]]).toEqual([64, 71, 255]);
  });

  test('shows only the box, and names it', async () => {
    const { call } = setup(files);
    const answer = (await call({
      ...{ before: 'a.png', after: 'b.png', heatmap: true },
      heatmapBox: [1, 1, 5, 4],
    })) as ImageAnswer;
    expect(answer.text).toEndWith(`Heatmap: the box [1, 1, 5, 4], 4 × 3 pixels. ${HEAT_LEGEND}`);
    expect(sizeOf(answer.images[0]!.data)).toEqual([4, 3]);
    expect(levelsOf(answer.images[0]!.data)).toEqual(
      expected.slice(1, 4).map((row) => row.slice(1, 5)),
    );
  });

  test('is black for images that are identical', async () => {
    const { call } = setup({ 'a.png': png(6, 4, gray), 'b.png': png(6, 4, gray) });
    const answer = (await call({ before: 'a.png', after: 'b.png', heatmap: true })) as ImageAnswer;
    expect(answer.text).toStartWith('The images are identical: 6 × 4 pixels, L.\nHeatmap:');
    const black = Array.from({ length: 4 }, () => Array<number>(6).fill(0));
    expect(levelsOf(answer.images[0]!.data)).toEqual(black);
  });

  test('sends exactly the options heatmap and heatmapBox to the worker', async () => {
    const { call } = setup(files);
    const seen: object[] = [];
    const recording: Pick<ImageWorker, 'run'> = {
      run: (operation, options, read, signal) => {
        seen.push(options);
        return worker.run(operation, options, read, signal);
      },
    };
    const using = createImageDiffTool({ worker: recording });
    await call({ before: 'a.png', after: 'b.png' }, using);
    await call({ before: 'a.png', after: 'b.png', heatmap: true, heatmapBox: [0, 0, 2, 2] }, using);
    expect(seen).toEqual([
      { allowedBox: null, threshold: 0, heatmap: false, heatmapBox: null },
      { allowedBox: null, threshold: 0, heatmap: true, heatmapBox: [0, 0, 2, 2] },
    ]);
  });

  test('refuses a heatmap above the limit, and names the box that shows every change', async () => {
    const wide: Pixel = () => [50];
    const { call } = setup({
      'a.png': png(1_600, 2, wide),
      'b.png': png(1_600, 2, edited(wide, { '1500,1': [60], '1502,0': [70] })),
    });
    await expect(call({ before: 'a.png', after: 'b.png', heatmap: true })).rejects.toThrow(
      'The heatmap would be 1600 × 2 pixels, above the limit of 1,568 on the long side. ' +
        'Use heatmapBox [1500, 0, 1503, 2], which shows every change.',
    );
  });

  test('refuses a heatmap above the limit for identical images', async () => {
    const same = png(1_600, 2, () => [50]);
    const { call } = setup({ 'a.png': same, 'b.png': same });
    await expect(call({ before: 'a.png', after: 'b.png', heatmap: true })).rejects.toThrow(
      'The heatmap would be 1600 × 2 pixels, above the limit of 1,568 on the long side. ' +
        'The images are identical, so leave out the heatmap.',
    );
  });

  test('refuses a box that leaves the image, and a box without a heatmap', async () => {
    const { call } = setup(files);
    await expect(
      call({ before: 'a.png', after: 'b.png', heatmap: true, heatmapBox: [0, 0, 7, 4] }),
    ).rejects.toThrow(
      'The option heatmapBox must be a nonempty box inside the image, which is 6 × 4.',
    );
    await expect(
      call({ before: 'a.png', after: 'b.png', heatmapBox: [0, 0, 2, 2] }),
    ).rejects.toThrow('Give heatmapBox only together with heatmap.');
    await expect(
      call({ before: 'a.png', after: 'b.png', heatmap: true, heatmapBox: [0, 0, 2] }),
    ).rejects.toThrow();
  });

  test('refuses an answer from the worker that holds no image', async () => {
    const { call } = setup(files);
    const empty: Pick<ImageWorker, 'run'> = {
      // > Only the missing image matters here, so the result is cut short.
      run: async () =>
        ({
          images: [],
          result: {
            heatmap_box: [0, 0, 6, 4],
            summary: { size: [6, 4], mode: 'L', changed_pixels: 0 },
            inputs: [],
          },
        }) as never,
    };
    await expect(
      call(
        { before: 'a.png', after: 'b.png', heatmap: true },
        createImageDiffTool({ worker: empty }),
      ),
    ).rejects.toThrow('The image worker gave no image.');
  });
});
