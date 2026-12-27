import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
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
import { crc32, deflateSync } from 'node:zlib';
import { createImageCropSetTool } from '../src/images/crops.js';
import { writeNewFolder } from '../src/images/new-folder.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import { Refusal, type Tool } from '../src/tools/tool.js';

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
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-crop-set-')));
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

/** The EXIF data of a picture that is stored turned: one entry, the orientation. */
function turned(orientation: number): Buffer {
  const exif = Buffer.from('49492a00080000000100120103000100000000000000' + '00000000', 'hex');
  exif.writeUInt16LE(orientation, 18);
  return chunk('eXIf', exif);
}

/** An 8-bit PNG with real checksums. Three values per pixel make it RGB, and four RGBA. */
function png(width: number, height: number, pixel: Pixel, ...extra: Buffer[]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = pixel(0, 0).length === 4 ? 6 : 2;
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: width }, (_, x) => pixel(x, y)).flat()]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...[chunk('IHDR', header), ...extra],
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Every pixel has its own color and alpha, and the first one is transparent. */
const map: Pixel = (x, y) => [x * 20, y * 30, x * y, x === 0 && y === 0 ? 0 : 255 - x - y * 12];
const photo: Pixel = (x, y) => [x * 9, y * 9, 77];
const moved =
  (pixel: Pixel, left: number, top: number): Pixel =>
  (x, y) =>
    pixel(x + left, y + top);

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageCropSetTool({ worker });
const signal = new AbortController().signal;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Writes the files into a new folder and calls the tool with it as the workspace. */
function setup(contents: Record<string, Buffer> = { 'map.png': png(12, 8, map) }) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(contents))
    writeFileSync(path.join(workspace, name), bytes);
  const at = (...parts: string[]) => path.join(workspace, ...parts);
  const call = (args: object, using: Tool = tool, abort = signal) =>
    using.invoke(args, { workspace, signal: abort }) as Promise<string>;
  const list = () => (readdirSync(workspace, { recursive: true }) as string[]).sort();
  return { workspace, at, call, list };
}

/** What a refused call tells the agent. */
async function refusal(answer: Promise<string>): Promise<string> {
  const error = await answer.then(
    (text) => new Error(`Not refused: ${text}`),
    (reason: Error) => reason,
  );
  expect(error).toBeInstanceOf(Refusal);
  return error.message;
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

const corner = { file: 'map.png', box: [0, 0, 4, 3], name: 'corner.png' };
const edge = { file: 'map.png', box: [7, 2, 12, 8], name: 'parts/edge.png' };

withWorker('a set of crops', () => {
  test('has the exact pixels, a manifest, and nothing else', async () => {
    const { at, call, list } = setup();
    const source = readFileSync(at('map.png'));
    const answer = await call({ output: 'out/set', crops: [corner, edge] });
    expect(answer).toBe(
      [
        'Wrote 2 crops of 1 image and manifest.json to the new folder out/set. Nothing else changed.',
        'Checked: each PNG has exactly the pixels of its box in the upright image, at the ' +
          'original size with alpha, and no metadata.',
        'manifest.json gives for each crop file, source, source_sha256, box, width, height and sha256.',
        '- map.png, 12 × 8: corner.png 4 × 3, parts/edge.png 5 × 6.',
      ].join('\n'),
    );
    expect(list().map((name) => name.replaceAll('\\', '/'))).toEqual([
      ...['map.png', 'out', 'out/set', 'out/set/corner.png', 'out/set/manifest.json'],
      ...['out/set/parts', 'out/set/parts/edge.png'],
    ]);
    const [first, second] = ['corner.png', 'parts/edge.png'].map((name) =>
      readFileSync(at('out/set', name)),
    );
    expect(await differing(first!, png(4, 3, map))).toBe(0);
    expect(await differing(second!, png(5, 6, moved(map, 7, 2)))).toBe(0);
    expect(readFileSync(at('map.png'))).toEqual(source);

    const parent = { source: '../../map.png', source_sha256: sha256(source) };
    expect(JSON.parse(readFileSync(at('out/set/manifest.json'), 'utf8'))).toEqual({
      version: 1,
      tool: 'image_crop_set',
      sources: [
        {
          ...{ file: '../../map.png', sha256: sha256(source), format: 'PNG', mode: 'RGBA' },
          ...{ width: 12, height: 8, notes: [] },
        },
      ],
      crops: [
        {
          ...{ file: 'corner.png', ...parent, box: corner.box, width: 4, height: 3 },
          sha256: sha256(first!),
        },
        {
          ...{ file: 'parts/edge.png', ...parent, box: edge.box, width: 5, height: 6 },
          sha256: sha256(second!),
        },
      ],
    });
  });

  test('counts boxes in the upright image, and says that it was turned', async () => {
    // > Orientation 6: a viewer turns the stored picture a quarter clockwise, to 8 × 12.
    const { at, call } = setup({ 'photo.png': png(12, 8, photo, turned(6)) });
    const answer = await call({
      output: 'set',
      crops: [{ file: 'photo.png', box: [1, 9, 8, 12], name: 'foot.png' }],
    });
    expect(answer).toContain(
      '- photo.png, 8 × 12; turned upright by its EXIF orientation: foot.png 7 × 3.',
    );
    const upright: Pixel = (x, y) => photo(y, 7 - x);
    const expected = png(7, 3, moved(upright, 1, 9));
    expect(await differing(readFileSync(at('set/foot.png')), expected)).toBe(0);
    const { sources } = JSON.parse(readFileSync(at('set/manifest.json'), 'utf8'));
    expect(sources[0]).toMatchObject({ width: 8, height: 12, mode: 'RGB' });
    expect(sources[0].notes).toEqual(['turned upright by its EXIF orientation']);
  });

  test('is the same when it is repeated, and reads a shared image once', async () => {
    const { at, call } = setup();
    const size = readFileSync(at('map.png')).length;
    const once = createImageCropSetTool({ worker, limits: { file: size, call: size } });
    const crops = [corner, { ...edge, file: './map.png' }];
    await call({ output: 'one', crops }, once);
    await call({ output: 'two', crops }, once);
    for (const name of ['corner.png', 'parts/edge.png', 'manifest.json'])
      expect(readFileSync(at('two', name))).toEqual(readFileSync(at('one', name)));
  });

  test('only checks with preview, and gives the SHA-256 of each image', async () => {
    const { at, call, list } = setup();
    const answer = await call({ output: 'new/set', crops: [corner, edge], preview: true });
    expect(answer).toBe(
      [
        'Preview: 2 crops of 1 image can be written to new/set. Nothing was written.',
        `- map.png, 12 × 8; SHA-256 ${sha256(readFileSync(at('map.png')))}: ` +
          'corner.png 4 × 3, parts/edge.png 5 × 6.',
      ].join('\n'),
    );
    expect(list()).toEqual(['map.png']);
  });

  test('names up to 24 crops of an image, and counts the rest', async () => {
    const { at, call } = setup();
    const crops = Array.from({ length: 26 }, (_, index) => ({ ...corner, name: `${index}.png` }));
    const answer = await call({ output: 'set', crops });
    expect(answer).toContain(', 23.png 4 × 3 and 2 more.');
    expect(readdirSync(at('set'))).toHaveLength(27);
  });

  test('names an image outside the workspace only by its file name', async () => {
    const elsewhere = setup();
    const { at, call } = setup({});
    await call({ output: 'set', crops: [{ ...corner, file: elsewhere.at('map.png') }] });
    const manifest = readFileSync(at('set/manifest.json'), 'utf8');
    expect(JSON.parse(manifest).crops[0].source).toBe('map.png');
    expect(manifest).not.toContain(path.basename(elsewhere.workspace));
  });
});

withWorker('a refused set', () => {
  test('names every image and every box with a problem, and leaves nothing', async () => {
    const { call, list } = setup({
      'map.png': png(12, 8, map),
      'broken.png': png(12, 8, map).subarray(0, 60),
    });
    const crops = [
      corner,
      { file: 'map.png', box: [7, 2, 13, 8], name: 'wide.png' },
      { file: 'map.png', box: [3, 3, 3, 6], name: 'thin.png' },
      { file: 'broken.png', box: [0, 0, 1, 1], name: 'dot.png' },
    ];
    const lines = [
      'Nothing was written. Call again without these crops, or with corrected ones:',
      '- broken.png: The file is not a readable image.',
      '- wide.png: the box [7, 2, 13, 8] leaves map.png, which is 12 × 8 upright.',
      '- thin.png: the box [3, 3, 3, 6] is empty.',
    ].join('\n');
    expect(await refusal(call({ output: 'new/set', crops }))).toBe(lines);
    expect(await refusal(call({ output: 'new/set', crops, preview: true }))).toBe(lines);
    expect(list()).toEqual(['broken.png', 'map.png']);
  });

  test('leaves nothing when a later file cannot be written', async () => {
    const { at, call, list } = setup();
    mkdirSync(at('kept'));
    const long = { ...edge, name: `${'x'.repeat(300)}.png` };
    for (const output of ['kept/set', 'new/deep/set'])
      expect(await refusal(call({ output, crops: [corner, long] }))).toContain(
        `${output} could not be written (`,
      );
    // > Here `new` can be made, and the folder below it cannot.
    const output = `new/${'x'.repeat(300)}/set`;
    expect(await refusal(call({ output, crops: [corner] }))).toContain('could not be written (');
    expect(list()).toEqual(['kept', 'map.png']);
  });

  test('leaves nothing when the call is cancelled before it writes', async () => {
    const { call, list } = setup();
    const cancel = new AbortController();
    const cancelling: Pick<ImageWorker, 'run'> = {
      run: async (...args) => {
        const answer = await worker.run<never>(...args);
        cancel.abort();
        return answer;
      },
    };
    const using = createImageCropSetTool({ worker: cancelling });
    const answer = call({ output: 'new/set', crops: [corner] }, using, cancel.signal);
    await expect(answer).rejects.toThrow('abort');
    expect(list()).toEqual(['map.png']);
  });

  test('refuses an image that is not the expected one', async () => {
    const { at, call, list } = setup();
    const digest = sha256(readFileSync(at('map.png')));
    const old = 'a'.repeat(64);
    expect(await refusal(call({ output: 'set', crops: [{ ...corner, sha256: old }, edge] }))).toBe(
      'Nothing was written, because an image is not the expected one:\n' +
        `- map.png has the SHA-256 ${digest}, not ${old}.`,
    );
    expect(list()).toEqual(['map.png']);
    await call({ output: 'set', crops: [{ ...corner, sha256: digest.toUpperCase() }] });
    expect(existsSync(at('set/corner.png'))).toBe(true);
  });
});

describe('the new folder', () => {
  const unused: Pick<ImageWorker, 'run'> = {
    run: async () => {
      throw new Error('The worker was asked.');
    },
  };
  const strict = createImageCropSetTool({ worker: unused });

  test('must not exist, also not as a file or a link', async () => {
    const { at, call } = setup();
    mkdirSync(at('empty'));
    const isLinked = process.platform !== 'win32'; // < Windows needs a permission for links.
    if (isLinked) symlinkSync(at('nowhere'), at('link'));
    for (const output of [
      'empty',
      'empty/',
      'map.png',
      '.',
      ...(isLinked ? ['link', 'link/'] : []),
    ])
      expect(await refusal(call({ output, crops: [corner] }, strict))).toBe(
        `${output} exists. Give the path of a new folder. Nothing was written.`,
      );
    expect(readdirSync(at('empty'))).toEqual([]);
    if (isLinked) expect(lstatSync(at('link')).isSymbolicLink()).toBe(true);
    expect(existsSync(at('nowhere'))).toBe(false);
  });

  test('can be made in the same missing folder by several calls at once', async () => {
    const { at } = setup({});
    const names = Array.from({ length: 12 }, (_, index) => `set${index}`);
    const files = [{ name: 'a.png', bytes: new Uint8Array([1]) }];
    await Promise.all(
      names.map((name) => writeNewFolder({ name, folder: at('new/deep', name) }, files, signal)),
    );
    expect(readdirSync(at('new/deep')).sort()).toEqual(names.sort());
  });

  test('may have a name that only begins like a device of Windows', async () => {
    const { call } = setup();
    const crops = ['console.png', 'com10.png', 'a.con.png'].map((name) => ({ ...corner, name }));
    await expect(call({ output: 'set', crops }, strict)).rejects.toThrow('The worker was asked.');
  });

  test.each([
    ...['../out.png', '/out.png', 'C:/out.png', 'a/../b.png', './a.png', 'a//b.png', 'a\\b.png'],
    ...['coast', 'coast.jpg', '.png', 'map/.png', 'a?.png', 'a./b.png', 'a /b.png', 'a\nb.png'],
    ...['con.png', 'NUL.tar.png', 'aux/a.png', 'a/com1.png', 'lpt².png', 'prn .png'],
  ])('takes no crop with the name %j', async (name) => {
    const { call, list } = setup();
    const crops = [{ ...corner, name }];
    expect(await refusal(call({ output: 'set', crops }, strict))).toContain(
      'cannot be the name of a crop',
    );
    expect(list()).toEqual(['map.png']);
  });

  test.each([
    [['a.png', 'a.png'], 'a.png and a.png would be the same file. Give each crop its own name.'],
    [['Coast.png', 'coast.PNG'], 'coast.PNG and Coast.png would be the same file.'],
    [['a.png/b.png', 'A.png'], 'A.png would be both a file and the folder of a.png/b.png.'],
    [
      ['manifest.json/a.png'],
      'manifest.json would be both a file and the folder of manifest.json/a.png.',
    ],
  ])('takes no two crops for one place: %j', async (names, reason) => {
    const { call } = setup();
    const crops = names.map((name) => ({ ...corner, name }));
    expect(await refusal(call({ output: 'set', crops }, strict))).toContain(reason);
  });

  test('gets a limited number of pixels, however few images they come from', async () => {
    const { call } = setup();
    const large = ['a.png', 'b.png'].map((name) => ({
      ...{ file: 'map.png', name },
      box: [0, 0, 10_000, 5_001],
    }));
    expect(await refusal(call({ output: 'set', crops: large }, strict))).toBe(
      'The crops have 100,020,000 pixels together. image_crop_set exports up to 100,000,000 per call.',
    );
  });
});
