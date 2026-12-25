import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { createImageWarpTool } from '../src/images/warp.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import { ImageAnswer } from '../src/tools/tool.js';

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

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

/** An 8-bit gray PNG with real checksums. */
function png(width: number, height: number, pixel: (x: number, y: number) => number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: width }, (_, x) => pixel(x, y))]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The samples of an 8-bit gray PNG, one row after the other. */
function samplesOf(file: Buffer): { width: number; at: (x: number, y: number) => number } {
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  expect(file[25]).toBe(0);
  const data: Buffer[] = [];
  for (let start = 8; start < file.length; start += file.readUInt32BE(start) + 12)
    if (file.toString('ascii', start + 4, start + 8) === 'IDAT')
      data.push(file.subarray(start + 8, start + 8 + file.readUInt32BE(start)));
  const packed = inflateSync(Buffer.concat(data));
  const out = Buffer.alloc(width * height);
  // -- Undo the filter of each row, which the encoder chooses (PNG specification, filters).
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (width + 1)]!;
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? out[y * width + x - 1]! : 0;
      const up = y > 0 ? out[(y - 1) * width + x]! : 0;
      const corner = x > 0 && y > 0 ? out[(y - 1) * width + x - 1]! : 0;
      const guess = left + up - corner;
      const [a, b, c] = [left, up, corner].map((value) => Math.abs(guess - value));
      const paeth = a! <= b! && a! <= c! ? left : b! <= c! ? up : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!;
      out[y * width + x] = (packed[y * (width + 1) + x + 1]! + predicted) & 255;
    }
  }
  return { width, at: (x, y) => out[y * width + x]! };
}

/** A value of its own for every pixel of the 17 × 9 grid. */
const value = (x: number, y: number) => y * 17 + x;
const move = { from: [8, 4], to: [8, 6] };
const corners = [
  [0, 0],
  [16, 0],
  [0, 8],
  [16, 8],
];

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageWarpTool({ worker });
const signal = new AbortController().signal;

/** A new folder with `grid.png`, and calls of the tool with it as the workspace. */
function setup() {
  const workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-warp-')));
  places.push(workspace);
  writeFileSync(path.join(workspace, 'grid.png'), png(17, 9, value));
  const file = (name: string) => path.join(workspace, name);
  const call = (request: object, using = tool) =>
    using.invoke(
      { file: 'grid.png', moves: [move], output: 'out.png', ...request },
      { workspace, signal },
    );
  return { workspace, file, call };
}

withWorker('image_warp', () => {
  test('writes the warped PNG, and says what moved and what stayed', async () => {
    const { file, call } = setup();
    const answer = await call({ anchors: corners, interpolation: 'nearest' });
    expect(typeof answer).toBe('string');
    const text = answer as string;
    expect(text).toContain('Wrote out.png: 17 × 9, L.');
    expect(text).toContain('Moved 1 point: [8, 4] → [8, 6].');
    expect(text).toContain('Method smooth, nearest sampling');
    expect(text).toContain('4 anchors. The edge of the box [0, 0, 17, 9] stays fixed.');
    expect(text).toContain('Largest move 2 px, to [8, 6]. Landmark error below 0.001 px.');
    expect(text).toContain('none outside the region');
    const written = samplesOf(readFileSync(file('out.png')));
    expect(written.at(8, 6)).toBe(value(8, 4));
    expect(written.at(8, 4)).not.toBe(value(8, 4));
    for (const [x, y] of corners) expect(written.at(x!, y!)).toBe(value(x!, y!));
  });

  test('writes a record with the arguments and the hashes', async () => {
    const { file, call } = setup();
    const answer = await call({ record: true, method: 'mesh' });
    expect(answer as string).toContain('Record: out.png.json');
    const record = JSON.parse(readFileSync(file('out.png.json'), 'utf8'));
    const sha256 = (name: string) =>
      createHash('sha256')
        .update(readFileSync(file(name)))
        .digest('hex');
    expect(record.tool).toBe('image_warp');
    expect(record.arguments).toMatchObject({ moves: [move], method: 'mesh' });
    expect(record.inputs).toEqual([{ file: 'grid.png', sha256: sha256('grid.png') }]);
    expect(record.output).toEqual({ file: 'out.png', sha256: sha256('out.png') });
  });

  test('returns a picture with `show`', async () => {
    const { call } = setup();
    const answer = await call({ show: true });
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(images).toHaveLength(1);
    expect(images[0]!.mimeType).toBe('image/png');
    expect(text).toContain('The picture shows the box before and after');
  });

  test('refuses to write over its input', async () => {
    const { file, call } = setup();
    await expect(call({ output: './grid.png', overwrite: true })).rejects.toThrow('is an input');
    expect(Buffer.compare(readFileSync(file('grid.png')), png(17, 9, value))).toBe(0);
  });

  test('replaces an existing file only with `overwrite`', async () => {
    const { file, call } = setup();
    writeFileSync(file('out.png'), 'old');
    await expect(call({})).rejects.toThrow('out.png exists');
    expect(readFileSync(file('out.png'), 'utf8')).toBe('old');
    await call({ overwrite: true });
    expect(samplesOf(readFileSync(file('out.png'))).width).toBe(17);
  });

  test("passes on the worker's refusal, and writes nothing", async () => {
    const { file, call } = setup();
    await expect(call({ box: [0, 0, 6, 6] })).rejects.toThrow('leaves the box [0, 0, 6, 6]');
    expect(existsSync(file('out.png'))).toBe(false);
  });
});

describe('image_warp before the worker', () => {
  const unused: Pick<ImageWorker, 'run'> = {
    run: () => {
      throw new Error('The worker must not run.');
    },
  };
  const idle = createImageWarpTool({ worker: unused });

  test('refuses an output that is no PNG before anything is read', async () => {
    const { call } = setup();
    await expect(call({ output: 'out.jpg' }, idle)).rejects.toThrow('must end in .png');
  });

  test('refuses inputs that do not fit the schema', async () => {
    const { call } = setup();
    const many = Array.from({ length: 65 }, () => move);
    for (const request of [
      { moves: [] },
      { moves: many },
      { moves: [{ from: [1, 2] }] },
      { method: 'affine' },
      { feather: 2 },
    ])
      await expect(call(request, idle)).rejects.toThrow();
  });

  test('notes what the agent should check about the warp and its input', async () => {
    const { file, workspace } = setup();
    const facts = { method: 'smooth', interpolation: 'cubic', control_points: 9, moves: 1 };
    const stub: Pick<ImageWorker, 'run'> = {
      run: async () =>
        ({
          result: {
            ...{ size: [17, 9], mode: 'RGB' },
            change: {
              ...{ changed_pixels: 4, changed_bounds: [1, 1, 3, 3], outside_changed_pixels: 0 },
              ...{ allowed_pixels: 153, protected_pixels: 0 },
            },
            warp: {
              ...facts,
              largest_move: { length: 2, to: [8, 6] },
              ...{ landmark_error: 0.75, out_of_image_samples: 3 },
            },
            inputs: [{ format: 'PNG', mode: 'P', frames: 2, oriented: false }],
          },
          images: [{ mimeType: 'image/png', bytes: Buffer.from('new') }],
        }) as never,
    };
    const answer = await createImageWarpTool({ worker: stub }).invoke(
      { file: 'grid.png', moves: [move], output: 'noted.png' },
      { workspace, signal },
    );
    expect(answer as string).toContain('Landmark error 0.750 px.');
    expect((answer as string).split('Notes:\n')[1]).toBe(
      [
        '- grid.png has the mode P and was converted to an 8-bit image.',
        '- grid.png used its first of 2 frames.',
        '- 3 pixels took the color of the image border, from beyond it.',
        '- The points are not met exactly. A smaller `box` around them is more exact.',
      ].join('\n'),
    );
    expect(readFileSync(file('noted.png'), 'utf8')).toBe('new');
  });

  test('describes itself as a tool that writes, within what a harness keeps', () => {
    expect(idle.name).toBe('image_warp');
    expect(idle.readOnly).toBe(false);
    expect(idle.description.length).toBeLessThan(1_800);
    expect(idle.inputSchema).toMatchObject({ required: ['file', 'moves', 'output'] });
  });
});
