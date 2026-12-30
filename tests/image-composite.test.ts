import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { MEGABYTE } from '../src/files/source.js';
import { createImageCompositeTool } from '../src/images/composite.js';
import { namesStream } from '../src/images/edits.js';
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
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-composite-')));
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

/** An 8-bit PNG with real checksums. One value per pixel makes it gray, three make it RGB. */
function png(width: number, height: number, pixel: Pixel): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = pixel(0, 0).length === 3 ? 2 : 0;
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: width }, (_, x) => pixel(x, y)).flat()]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const blue: Pixel = () => [10, 20, 30];
const red: Pixel = () => [200, 30, 40];
/** The 16 × 10 case of issue 139: a 6 × 4 patch at (5, 3) with one protected pixel. */
const expected: Pixel = (x, y) =>
  x >= 5 && x < 11 && y >= 3 && y < 7 && !(x === 8 && y === 4) ? red(x, y) : blue(x, y);
const files = () => ({ 'base.png': png(16, 10, blue), 'patch.png': png(6, 4, red) });
const request = {
  base: 'base.png',
  patch: 'patch.png',
  box: [5, 3, 11, 7],
  output: 'out.png',
};

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageCompositeTool({ worker });
const signal = new AbortController().signal;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Writes the files into a new folder and calls the tool with it as the workspace. */
function setup(contents: Record<string, Buffer>) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(contents))
    writeFileSync(path.join(workspace, name), bytes);
  const at = (name: string) => path.join(workspace, name);
  const call = (args: object, using: Tool = tool) => using.invoke(args, { workspace, signal });
  return { workspace, at, call };
}

/** How many pixels two PNG files differ in, as the worker's `diff` operation counts them. */
async function differing(one: Buffer, other: Buffer): Promise<number> {
  const images = [
    { name: 'one', bytes: one },
    { name: 'other', bytes: other },
  ];
  const { result } = await worker.run<{ summary: { changed_pixels: number } }>(
    'diff',
    { allowedBox: null, threshold: 0 },
    async () => images,
    signal,
  );
  return result.summary.changed_pixels;
}

withWorker('the composite', () => {
  test('writes the PNG and says what was placed and changed', async () => {
    const { at, call } = setup(files());
    const answer = await call({ ...request, protect: [[8, 4, 9, 5]] });
    expect(answer).toBe(
      [
        'Wrote out.png: 16 × 10, RGB.',
        'Placed patch.png [0, 0, 6, 4] into box [5, 3, 11, 7]: scale 1 × 1, exact pixels.',
        'Changed 23 pixels within [5, 3, 11, 7], none outside the region ' +
          '(region: 24 pixels, 1 pixel protected).',
      ].join('\n'),
    );
    expect(await differing(readFileSync(at('out.png')), png(16, 10, expected))).toBe(0);
    // < The inputs stay as they were.
    expect(Buffer.compare(readFileSync(at('base.png')), files()['base.png']!)).toBe(0);
    expect(existsSync(at('out.png.json'))).toBe(false);
  });

  test('writes a record with the arguments and the SHA-256 of each file', async () => {
    const mask = png(16, 10, () => [255]);
    const { at, call } = setup({ ...files(), 'mask.png': mask });
    const answer = (await call({ ...request, mask: 'mask.png', record: true })) as string;
    expect(answer).toContain('Record: out.png.json');
    const record = JSON.parse(readFileSync(at('out.png.json'), 'utf8'));
    expect(record.tool).toBe('image_composite');
    expect(record.arguments).toMatchObject({ ...request, mask: 'mask.png', opacity: 1 });
    expect(record.inputs).toEqual(
      ['base.png', 'patch.png', 'mask.png'].map((file) => ({
        file,
        sha256: sha256(readFileSync(at(file))),
      })),
    );
    expect(record.output).toEqual({ file: 'out.png', sha256: sha256(readFileSync(at('out.png'))) });
    // > The recorded arguments repeat the edit byte for byte.
    await call({ ...record.arguments, output: 'again.png' });
    expect(readFileSync(at('again.png'))).toEqual(readFileSync(at('out.png')));
  });

  test('answers with the picture of the result and its weights when asked', async () => {
    const { call } = setup(files());
    const answer = await call({ ...request, show: true });
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(text).toContain('The picture shows [0, 0, 16, 10] of the result on the left');
    expect(text).toContain('The picture is 36 × 10, at full size.');
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe('image/png');
    const picture = Buffer.from(images[0]!.data);
    expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([36, 10]);
  });

  test('copies a region within one file, which it reads once', async () => {
    const stripes: Pixel = (x) => [x * 10];
    const { at } = setup({ 'base.png': png(12, 4, stripes) });
    const read: InputImage[][] = [];
    const spy: Pick<ImageWorker, 'run'> = {
      run: (operation, options, reading, abort) =>
        worker.run(
          operation,
          options,
          async () => {
            const images = await reading();
            read.push(images);
            return images;
          },
          abort,
        ),
    };
    const once = createImageCompositeTool({ worker: spy, limits: { file: 200, call: 100 } });
    const workspace = path.dirname(at('base.png'));
    await once.invoke(
      {
        base: 'base.png',
        patch: './base.png',
        box: [8, 0, 12, 4],
        patchBox: [0, 0, 4, 4],
        output: 'out.png',
      },
      { workspace, signal },
    );
    expect(read[0]).toHaveLength(2);
    expect(read[0]![0]!.bytes).toBe(read[0]![1]!.bytes);
    const moved = png(12, 4, (x) => [x >= 8 ? (x - 8) * 10 : x * 10]);
    expect(await differing(readFileSync(at('out.png')), moved)).toBe(0);
  });

  test('says that a patch was resampled, turned, converted and clipped', async () => {
    const { call } = setup({
      'base.png': png(40, 40, () => [0]),
      'patch.png': png(4, 4, red),
    });
    const answer = (await call({ ...request, box: [0, 0, 8, 8], rotate: 45 })) as string;
    expect(answer).toContain(
      'into box [0, 0, 8, 8]: scale 2 × 2, resampled, rotated 45° counterclockwise.',
    );
    expect(answer).toContain('- patch.png was converted to gray, because base.png is gray.');
    expect(answer).toContain(
      '- The turned patch reaches beyond base.png. The part outside was cut off.',
    );
    expect(answer).toContain('none outside the region');
  });

  test('takes relative paths from checkout', async () => {
    const { workspace: checkout, at } = setup(files());
    const elsewhere = setup({});
    await elsewhere.call({ ...request, checkout });
    expect(existsSync(at('out.png'))).toBe(true);
    expect(existsSync(elsewhere.at('out.png'))).toBe(false);
  });

  test('passes on a refusal of the worker and writes nothing', async () => {
    const { at, call } = setup(files());
    await expect(call({ ...request, box: [0, 0, 12, 4] })).rejects.toThrow(
      'Use box [3, 0, 9, 4], which keeps its shape, or pass stretch: true.',
    );
    await expect(call({ ...request, box: [12, 8, 18, 12] })).rejects.toThrow(
      'must be nonempty and inside the base, which is 16 × 10.',
    );
    expect(existsSync(at('out.png'))).toBe(false);
  });

  test('replaces an existing output only with overwrite', async () => {
    const { at, call } = setup({ ...files(), 'out.png': Buffer.from('keep') });
    await expect(call(request)).rejects.toThrow('out.png exists.');
    expect(readFileSync(at('out.png'), 'utf8')).toBe('keep');
    await call({ ...request, protect: [[8, 4, 9, 5]], overwrite: true });
    expect(await differing(readFileSync(at('out.png')), png(16, 10, expected))).toBe(0);
  });
});

describe('before the worker', () => {
  /** A worker that fails the test when a call reaches it. */
  const untouched: Pick<ImageWorker, 'run'> = {
    run: () => Promise.reject(new Error('The worker must not be called.')),
  };
  const guarded = createImageCompositeTool({ worker: untouched });

  test('an output that is an input is refused, with and without overwrite', async () => {
    const mask = png(16, 10, () => [255]);
    const { call } = setup({ ...files(), 'mask.png': mask });
    for (const output of ['base.png', 'patch.png', 'mask.png'])
      for (const overwrite of [false, true])
        await expect(
          call({ ...request, mask: 'mask.png', output, overwrite }, guarded),
        ).rejects.toThrow(`${output} is an input. Write the result to a new file.`);
  });

  test('a second name of an input is refused, as a folder that ignores case would give', async () => {
    const { call, at } = setup(files());
    // < A hard link has another name and the same inode, as `Base.png` has on such a folder.
    linkSync(at('base.png'), at('alias.png'));
    await expect(
      call({ ...request, output: 'alias.png', overwrite: true }, guarded),
    ).rejects.toThrow('alias.png is an input. Write the result to a new file.');
    expect(Buffer.compare(readFileSync(at('base.png')), files()['base.png']!)).toBe(0);
  });

  test('an existing record is refused without overwrite, before any image is read', async () => {
    const { call } = setup({ ...files(), 'out.png.json': Buffer.from('keep') });
    await expect(call({ ...request, record: true }, guarded)).rejects.toThrow(
      'out.png.json exists. Choose another name, or pass overwrite: true.',
    );
  });

  test('an existing output is refused, and so is a name without .png', async () => {
    const { call } = setup({ ...files(), 'out.png': Buffer.from('keep') });
    await expect(call(request, guarded)).rejects.toThrow('out.png exists.');
    await expect(call({ ...request, output: 'out.jpg' }, guarded)).rejects.toThrow(
      'out.jpg must end in .png.',
    );
  });

  test('a missing file is named, and a large one is refused', async () => {
    const { call } = setup({ 'base.png': png(16, 10, blue), 'big.png': Buffer.alloc(MEGABYTE) });
    await expect(call(request, guarded)).rejects.toThrow('There is no file at patch.png.');
    const limited = createImageCompositeTool({
      worker: untouched,
      limits: { file: 1_000, call: 2_000 },
    });
    await expect(call({ ...request, patch: 'big.png' }, limited)).rejects.toThrow(
      'big.png has 1,048,576 bytes. image_composite reads up to',
    );
  });

  test('inputs that do not fit the schema are refused', async () => {
    const { call } = setup({});
    const { box: _box, ...boxless } = request;
    for (const bad of [
      {},
      boxless,
      { ...request, box: [0, 0, 1] },
      { ...request, patchBox: [-1, 0, 1, 1] },
      { ...request, rotate: 361 },
      { ...request, opacity: 1.5 },
      { ...request, feather: -1 },
      { ...request, stretch: 'yes' },
      { ...request, polygon: [[0, 0]] },
      { ...request, size: 3 },
    ])
      await expect(call(bad, guarded)).rejects.toThrow();
  });

  test('the description and the schema of the tool', () => {
    expect(tool.name).toBe('image_composite');
    expect(tool.description.length).toBeLessThan(1_800);
    expect(tool.inputSchema).toMatchObject({ required: ['base', 'patch', 'box', 'output'] });
    expect(tool.readOnly).toBe(false);
    expect(tool.alwaysVisible).toBeUndefined();
  });
});

describe('a colon in an output path', () => {
  test.each([
    ['D:\\art\\before.png:x.png', true],
    ['before.png:x.png', true],
    ['\\\\server\\share\\before.png:x.png', true],
    ['D:\\art\\after.png', false],
    ['D:/art/after.png', false],
    ['\\\\server\\share\\after.png', false],
  ])('%s names a stream of another file: %p', (file, expected) => {
    expect(namesStream(file)).toBe(expected);
  });
});
