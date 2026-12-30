import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { createImageCompositeTool } from '../src/images/composite.js';
import { createImageDiffTool } from '../src/images/diff.js';
import { createImageMaskTool } from '../src/images/mask.js';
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
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-mask-')));
  places.push(place);
  return place;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

/**
 * An 8-bit PNG of one color. One value makes it gray, three make it RGB. With `orientation`, it
 * carries the EXIF field that says how a viewer turns it.
 */
function png(width: number, height: number, color: number[], orientation?: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = color.length === 3 ? 2 : 0;
  const row = Buffer.from([0, ...Array.from({ length: width }, () => color).flat()]);
  // > A TIFF header with one field: orientation, a short, one value.
  const exif = Buffer.from('4d4d002a0000000800010112000300000001000000000000' + '0000', 'hex');
  if (orientation !== undefined) exif.writeUInt16BE(orientation, 18);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(orientation === undefined ? [] : [chunk('eXIf', exif)]),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The rows of an 8-bit gray PNG, as a file of the tool holds them. */
function grayOf(file: string): number[][] {
  const bytes = readFileSync(file);
  const data: Buffer[] = [];
  let width = 0;
  let height = 0;
  for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12) {
    const type = bytes.toString('ascii', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at));
    if (type === 'IDAT') data.push(body);
    if (type !== 'IHDR') continue;
    [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
    expect([body[8], body[9], body[12]]).toEqual([8, 0, 0]); // < 8 bits, gray, not interlaced
  }
  const raw = inflateSync(Buffer.concat(data));
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)]!;
    const row: number[] = [];
    for (let x = 0; x < width; x++) {
      const left = row[x - 1] ?? 0;
      const up = rows[y - 1]?.[x] ?? 0;
      const corner = rows[y - 1]?.[x - 1] ?? 0;
      const guess = left + up - corner;
      const [a, b, c] = [left, up, corner].map((value) => Math.abs(guess - value));
      const paeth = a! <= b! && a! <= c! ? left : b! <= c! ? up : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!;
      row.push((raw[y * (width + 1) + 1 + x]! + predicted) & 255);
    }
    rows.push(row);
  }
  return rows;
}

const values = (rows: number[][], value: number) =>
  rows.flat().filter((each) => each === value).length;

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageMaskTool({ worker });
const signal = new AbortController().signal;

/** Writes the files into a new folder and calls a tool with it as the workspace. */
function setup(contents: Record<string, Buffer> = { 'art.png': png(10, 8, [10, 20, 30]) }) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(contents))
    writeFileSync(path.join(workspace, name), bytes);
  const at = (name: string) => path.join(workspace, name);
  const call = (args: object, using: Tool = tool) => using.invoke(args, { workspace, signal });
  return { workspace, at, call };
}

/** The 16 pixels of the box, and the four in its middle that are protected. */
const box = [2, 2, 6, 6];
const polygon = [
  [2, 2],
  [5, 2],
  [5, 5],
  [2, 5],
];
const island = [3, 3, 5, 5];
const request = {
  image: 'art.png',
  regions: [box],
  protect: [island],
  output: 'gray.png',
  binaryOutput: 'allowed.png',
};

withWorker('image_mask', () => {
  test('writes both masks and says what they allow', async () => {
    const { at, call } = setup();
    const answer = await call(request);
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(text).toBe(
      [
        'Wrote gray.png: 10 × 8, gray weights.',
        'Wrote allowed.png: 255 where the weight is above 0, 0 elsewhere.',
        'Allowed: 12 pixels within [2, 2, 6, 6], 12 with full weight and 0 with a part of it.',
        '`protect` took 4 pixels out of the selection.',
        'The picture is 10 × 8, at full size.',
      ].join('\n'),
    );
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe('image/png');
    const picture = Buffer.from(images[0]!.data);
    expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([10, 8]);
    expect(values(grayOf(at('gray.png')), 255)).toBe(12);
    expect(values(grayOf(at('gray.png')), 0)).toBe(68);
    expect(grayOf(at('allowed.png'))).toEqual(grayOf(at('gray.png')));
  });

  test('a box and the polygon of the same pixels give the same files', async () => {
    const { at, call } = setup();
    await call(request);
    await call({ ...request, regions: [polygon], output: 'a.png', binaryOutput: 'b.png' });
    expect(readFileSync(at('a.png'))).toEqual(readFileSync(at('gray.png')));
    expect(readFileSync(at('b.png'))).toEqual(readFileSync(at('allowed.png')));
  });

  test('writes only the gray mask without binaryOutput, into new folders', async () => {
    const { at, call } = setup();
    const { binaryOutput: _second, protect: _protect, ...alone } = request;
    const answer = (await call({ ...alone, output: 'masks/new/gray.png' })) as ImageAnswer;
    expect(answer.text).not.toContain('allowed.png');
    expect(answer.text).not.toContain('protect');
    expect(values(grayOf(at('masks/new/gray.png')), 255)).toBe(16);
    expect(existsSync(at('allowed.png'))).toBe(false);
  });

  test('widens the selection by the distance between pixel centers', async () => {
    const { at, call } = setup();
    const { protect: _protect, ...open } = request;
    const answer = (await call({ ...open, expand: 1 })) as ImageAnswer;
    expect(answer.text).toContain('Allowed: 32 pixels within [1, 1, 7, 7]');
    const allowed = grayOf(at('allowed.png'));
    expect(values(allowed, 255)).toBe(32); // < The box, and four more on each side
    expect([allowed[1]![1], allowed[1]![2]]).toEqual([0, 255]);
  });

  test('guides an edit and checks it, with one outside change after a slip', async () => {
    const { at, call } = setup({
      'art.png': png(40, 30, [10, 20, 30]),
      'soft.png': png(40, 30, [200, 30, 40]),
      'dot.png': png(1, 1, [0, 255, 0]),
    });
    const drawn = (await call({
      image: 'art.png',
      regions: [
        [
          [4, 3],
          [35, 5],
          [30, 26],
          [6, 24],
        ],
      ],
      protect: [[12, 10, 20, 15]],
      feather: 4,
      output: 'gray.png',
      binaryOutput: 'allowed.png',
    })) as ImageAnswer;
    const gray = grayOf(at('gray.png'));
    const allowed = gray.flat().filter((value) => value > 0).length;
    expect(grayOf(at('allowed.png'))).toEqual(
      gray.map((row) => row.map((value) => (value > 0 ? 255 : 0))),
    );
    expect(drawn.text).toContain(`Allowed: ${allowed.toLocaleString('en-US')} pixels`);
    expect(drawn.text).toContain('half of it 2 pixels inside, all of it beyond 4.');
    expect(values(gray, 255)).toBeGreaterThan(0);
    expect(values(gray, 255)).toBeLessThan(allowed);

    const edit = createImageCompositeTool({ worker });
    const edited = (await call(
      {
        base: 'art.png',
        patch: 'soft.png',
        box: [0, 0, 40, 30],
        mask: 'gray.png',
        output: 'edited.png',
      },
      edit,
    )) as string;
    expect(edited).toContain('none outside the region');

    const diff = createImageDiffTool({ worker });
    const check = { before: 'art.png', after: 'edited.png', allowedMask: 'allowed.png' };
    const clean = (await call(check, diff)) as string;
    expect(clean).toContain(
      `(allowed.png): ${allowed.toLocaleString('en-US')} pixels changed. ` +
        'Outside it: nothing changed.',
    );
    // < One pixel of the protected label changes on purpose.
    await call(
      { base: 'edited.png', patch: 'dot.png', box: [14, 12, 15, 13], output: 'slip.png' },
      edit,
    );
    const slipped = (await call({ ...check, after: 'slip.png' }, diff)) as string;
    expect(slipped).toContain('Outside it: 1 pixel changed, within [14, 12, 15, 13].');
  });

  test('a mask fits no image of another size', async () => {
    const { at, call } = setup({
      'art.png': png(10, 8, [10, 20, 30]),
      'wide.png': png(16, 10, [10, 20, 30]),
    });
    await call(request);
    await expect(
      call(
        {
          base: 'wide.png',
          patch: 'wide.png',
          box: [0, 0, 16, 10],
          mask: 'gray.png',
          output: 'out.png',
        },
        createImageCompositeTool({ worker }),
      ),
    ).rejects.toThrow('The mask is 10 × 8 but the base is 16 × 10.');
    await expect(
      call(
        { before: 'wide.png', after: 'wide.png', allowedMask: 'allowed.png' },
        createImageDiffTool({ worker }),
      ),
    ).rejects.toThrow('The mask is 10 × 8 but the images are 16 × 10.');
    expect(existsSync(at('out.png'))).toBe(false);
  });

  test('takes the upright size of an image that is stored turned', async () => {
    // > Stored as 8 × 10, and turned by a quarter to 10 × 8.
    const { at, call } = setup({ 'art.png': png(8, 10, [10, 20, 30], 6) });
    const answer = (await call({ ...request, regions: [[8, 6, 10, 8]] })) as ImageAnswer;
    expect(answer.text).toContain('Wrote gray.png: 10 × 8, gray weights.');
    expect(answer.text).toContain('- art.png was turned upright by its EXIF orientation.');
    expect(grayOf(at('gray.png'))).toHaveLength(8);
    expect(grayOf(at('gray.png'))[7]![9]).toBe(255);
  });

  test('writes nothing for an empty selection', async () => {
    const { at, call } = setup();
    await expect(call({ ...request, protect: [box] })).rejects.toThrow(
      '`protect` covers all of the selected pixels (16)',
    );
    const outside = [
      [20, 20],
      [30, 20],
      [30, 30],
    ];
    await expect(call({ ...request, regions: [outside] })).rejects.toThrow(
      'The regions lie outside the image',
    );
    expect(existsSync(at('gray.png'))).toBe(false);
    expect(existsSync(at('allowed.png'))).toBe(false);
  });

  test('takes relative paths from checkout', async () => {
    const { workspace: checkout, at } = setup();
    const elsewhere = setup({});
    await elsewhere.call({ ...request, checkout });
    expect(existsSync(at('gray.png'))).toBe(true);
    expect(existsSync(at('allowed.png'))).toBe(true);
    expect(existsSync(elsewhere.at('gray.png'))).toBe(false);
  });

  /** A tool whose worker is real, and which does something before the files are written. */
  function meanwhile(act: () => void): Tool {
    const slow: Pick<ImageWorker, 'run'> = {
      async run<Result>(...args: Parameters<ImageWorker['run']>) {
        const answer = await worker.run<Result>(...args);
        act();
        return answer;
      },
    };
    return createImageMaskTool({ worker: slow });
  }

  test.each(['gray.png', 'allowed.png'])(
    'keeps a %s that appeared meanwhile, and writes no mask',
    async (name) => {
      const { at, call } = setup();
      const raced = meanwhile(() => writeFileSync(at(name), 'keep'));
      await expect(call(request, raced)).rejects.toThrow(
        `${name} exists. Choose another name. No mask was written.`,
      );
      expect(readFileSync(at(name), 'utf8')).toBe('keep');
      for (const other of ['gray.png', 'allowed.png'].filter((each) => each !== name))
        expect(existsSync(at(other))).toBe(false);
    },
  );

  test('removes the first mask when the second cannot be written', async () => {
    const { at, call } = setup();
    writeFileSync(at('blocker'), 'a file, not a folder');
    for (const binaryOutput of ['blocker/allowed.png', 'blocker/deeper/allowed.png']) {
      await expect(call({ ...request, binaryOutput })).rejects.toThrow(
        new RegExp(
          `^${binaryOutput} could not be written \\(E[A-Z]+\\)\\. No mask was written\\.$`,
        ),
      );
      expect(existsSync(at('gray.png'))).toBe(false);
    }
  });
});

describe('image_mask before the worker', () => {
  /** A worker that fails the test when a call reaches it. */
  const untouched: Pick<ImageWorker, 'run'> = {
    run: () => Promise.reject(new Error('The worker must not be called.')),
  };
  const guarded = createImageMaskTool({ worker: untouched });

  test('an existing output is refused, the first and the second', async () => {
    for (const name of ['gray.png', 'allowed.png']) {
      const { at, call } = setup({ 'art.png': png(10, 8, [0]), [name]: Buffer.from('keep') });
      await expect(call(request, guarded)).rejects.toThrow(`${name} exists. Choose another name.`);
      expect(readFileSync(at(name), 'utf8')).toBe('keep');
      for (const other of ['gray.png', 'allowed.png'].filter((each) => each !== name))
        expect(existsSync(at(other))).toBe(false);
    }
  });

  test('an output that is the input is refused, and so is a name without .png', async () => {
    const { at, call } = setup();
    symlinkSync(at('art.png'), at('alias.png'));
    for (const name of ['art.png', 'alias.png'])
      for (const field of ['output', 'binaryOutput'])
        await expect(call({ ...request, [field]: name }, guarded)).rejects.toThrow(
          `${name} is an input. Write the result to a new file.`,
        );
    for (const field of ['output', 'binaryOutput'])
      await expect(call({ ...request, [field]: 'mask.jpg' }, guarded)).rejects.toThrow(
        'mask.jpg must end in .png',
      );
  });

  test('a link that leads nowhere takes its name', async () => {
    const { at, call } = setup();
    // < The second name would lead to the first file once that one is written.
    symlinkSync(at('gray.png'), at('allowed.png'));
    await expect(call(request, guarded)).rejects.toThrow('allowed.png exists.');
    expect(existsSync(at('gray.png'))).toBe(false);
  });

  test('two outputs that are one file are refused, however they are spelled', async () => {
    const { at, call } = setup();
    mkdirSync(at('masks'));
    symlinkSync(at('masks'), at('same'), 'junction');
    for (const [output, binaryOutput] of [
      ['gray.png', 'gray.png'],
      ['gray.png', './masks/../gray.png'],
      ['gray.png', 'GRAY.png'],
      ['gray.png', at('gray.png')],
      ['masks/gray.png', 'same/gray.png'],
      ['masks/new/gray.png', 'same/new/gray.png'],
    ])
      await expect(call({ ...request, output, binaryOutput }, guarded)).rejects.toThrow(
        `\`binaryOutput\` ${binaryOutput} is the same file as \`output\`.`,
      );
    expect(existsSync(at('gray.png'))).toBe(false);
    expect(existsSync(at('masks/gray.png'))).toBe(false);
  });

  test('a missing image is named', async () => {
    const { call } = setup({});
    await expect(call(request, guarded)).rejects.toThrow('There is no file at art.png.');
  });

  test('inputs that do not fit the schema are refused', async () => {
    const { call } = setup({});
    const { regions: _regions, ...shapeless } = request;
    for (const bad of [
      {},
      shapeless,
      { ...request, regions: [] },
      { ...request, regions: Array.from({ length: 65 }, () => box) },
      { ...request, regions: [[0, 0, 1]] },
      { ...request, expand: 257 },
      { ...request, expand: 1.5 },
      { ...request, feather: -1 },
      { ...request, overwrite: true },
    ])
      // > The schema's refusal names a code. A missing file would not.
      await expect(call(bad, guarded)).rejects.toThrow('"code": ');
  });

  test('the description and the schema of the tool', () => {
    expect(tool.name).toBe('image_mask');
    expect(tool.description.length).toBeLessThan(1_800);
    expect(tool.description).toContain('both select 16 pixels');
    expect(tool.inputSchema).toMatchObject({ required: ['image', 'regions', 'output'] });
    expect(tool.readOnly).toBe(false);
    expect(tool.alwaysVisible).toBeUndefined();
  });
});
