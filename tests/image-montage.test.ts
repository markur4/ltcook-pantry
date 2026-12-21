import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { MEGABYTE } from '../src/files/source.js';
import { createImageMontageTool } from '../src/images/montage.js';
import { createImageWorker, type ImageWorker, type InputImage } from '../src/images/worker.js';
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

  test('is an input of the tool that defaults to true, and the tool stays read-only', () => {
    expect(tool.inputSchema).toMatchObject({
      properties: { page: { type: 'boolean', default: true } },
    });
    expect(tool.readOnly).toBe(true);
  });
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
    expect(tool.readOnly).toBe(true);
    expect(tool.alwaysVisible).toBeUndefined();
  });
});
