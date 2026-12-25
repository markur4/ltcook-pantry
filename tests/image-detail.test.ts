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
import { crc32, deflateSync } from 'node:zlib';
import { createImageTransferDetailTool } from '../src/images/detail.js';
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

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-detail-')));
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

/** A flat gray image, and one with columns of 72 and 88 in turns. */
const flat = () => png(32, 16, () => 160);
const stripes = () => png(64, 16, (x) => (x % 2 === 0 ? 72 : 88));
/** A texture without a pattern, the same for the same size. */
const grain = () =>
  png(48, 48, (x, y) => {
    let hash = (Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263)) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 13), 1_274_126_177) >>> 0;
    return 80 + ((hash >>> 8) % 97);
  });

/** The size of a PNG, read from its header, after the signature and the length. */
function sizeOf(bytes: Uint8Array): [number, number] {
  const data = Buffer.from(bytes);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(data.subarray(0, 8)).toEqual(signature);
  expect(data.toString('ascii', 12, 16)).toBe('IHDR');
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const worker = createImageWorker({ environment: { interpreter: async () => python } });
const tool = createImageTransferDetailTool({ worker });
const signal = new AbortController().signal;

/** A worker that fails the test when a call reaches it. */
const untouched: Pick<ImageWorker, 'run'> = {
  run: () => Promise.reject(new Error('The worker must not be called.')),
};
const guarded = createImageTransferDetailTool({ worker: untouched });

/** Writes the files into a new folder and calls a tool with it as the workspace. */
function setup(files: Record<string, Buffer>) {
  const workspace = folder();
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(path.join(workspace, name), bytes);
  const call = (request: object, using = tool) => using.invoke(request, { workspace, signal });
  const at = (name: string) => path.join(workspace, name);
  const read = (name: string) => readFileSync(at(name));
  return { workspace, call, at, read };
}

/** The flat base and the striped source, and the request of the arithmetic case. */
const pair = () => setup({ 'base.png': flat(), 'weave.png': stripes() });
const request = {
  ...{ base: 'base.png', source: 'weave.png', offset: [16, 0] },
  ...{ mode: 'add', strength: 0.5, radius: 3, output: 'out/new.png' },
};

withWorker('a transfer', () => {
  test('writes the new PNG and says what moved and how the texture changed', async () => {
    const { call, read } = pair();
    const text = (await call(request)) as string;
    expect(sizeOf(read('out/new.png'))).toEqual([32, 16]);
    expect(Buffer.compare(read('base.png'), flat())).toBe(0);
    expect(text).toStartWith(
      [
        'Wrote out/new.png: 32 × 16, L.',
        'Moved detail finer than a blur radius of 3 px from weave.png (offset [16, 0]) into ' +
          'the whole image of base.png: mode add, channels luminance, strength 0.5.',
        'Texture in the region (standard deviation of the detail brightness): 0 → ',
      ].join('\n'),
    );
    expect(text).toContain('(source: 8). Broad shading changed by ');
    expect(text).toContain('Changed 512 pixels within [0, 0, 32, 16], none outside the region');
    expect(text).not.toContain('Notes:');
  });

  test('says when a fine radius leaves the finest grain behind', async () => {
    const { call } = pair();
    // > Stripes one pixel wide are the finest detail, which a fine radius of 1 holds back.
    const text = (await call({ ...request, fineRadius: 1 })) as string;
    expect(text).toMatch(
      /Detail finer than 1 px stayed behind: in the source its standard deviation is [\d.]+, against [\d.]+ in the band that moved\. Set fineRadius to 0 to bring the finest grain too\./,
    );
    expect((await call({ ...request, output: 'out/full.png' })) as string).not.toContain(
      'stayed behind',
    );
  });

  test('warns of a hard edge only where new texture ends inside the image', async () => {
    const { call } = pair();
    const note = '- The new texture ends at a hard edge, which can show as a border.';
    let run = 0;
    const answer = async (options: object) =>
      (await call({ ...request, output: `edge-${run++}.png`, ...options })) as string;
    const box = [8, 4, 24, 12];
    const polygon = [
      [8, 4],
      [24, 4],
      [16, 12],
    ];
    expect(await answer({ box })).toContain(note);
    expect(await answer({ polygon })).toContain(note);
    expect(await answer({ box, feather: 2 })).not.toContain(note);
    // < The whole image has no edge inside it, and no strength moves no texture.
    expect(await answer({ box: [0, 0, 32, 16] })).not.toContain(note);
    expect(await answer({ box, strength: 0 })).not.toContain(note);
  });

  test('names the limits of the region, and counts clipped samples in a note', async () => {
    const { call } = setup({ 'base.png': png(32, 16, () => 250), 'weave.png': stripes() });
    const text = (await call({
      ...{ base: 'base.png', source: 'weave.png', offset: [16, 0], output: 'new.png' },
      ...{ mode: 'add', strength: 4, radius: 3, fineRadius: 0.2, box: [8, 4, 24, 12] },
      polygon: [
        [0, 0],
        [31, 0],
        [31, 15],
        [0, 15],
      ],
    })) as string;
    expect(text).toContain('detail between the blur radii 0.2 and 3 px');
    expect(text).toContain('into box [8, 4, 24, 12] and the polygon of base.png');
    expect(text).toContain('- Channel samples clipped at 0 or 255: 64.');
  });

  test('reports a source that is one pixel off', async () => {
    const { call } = setup({ 'grain.png': grain() });
    const same = { base: 'grain.png', source: 'grain.png', box: [8, 8, 40, 40] };
    const off = (await call({ ...same, offset: [1, 0], output: 'off.png' })) as string;
    expect(off).toContain(
      '- Misaligned detail doubles edges; check the offset. The detail matches best at ' +
        'offset [0, 0] (correlation 1, at the given offset ',
    );
    const right = (await call({ ...same, output: 'right.png' })) as string;
    expect(right).not.toContain('Notes:');
    expect(right).toContain('Changed 0 pixels');
  });

  test('writes a record of the arguments and of each file', async () => {
    const { call, read } = pair();
    const text = (await call({ ...request, record: true })) as string;
    expect(text).toContain('Record: out/new.png.json');
    const record = JSON.parse(read('out/new.png.json').toString());
    expect(record.tool).toBe('image_transfer_detail');
    expect(record.arguments).toMatchObject({ ...request, record: true, channels: 'luminance' });
    expect(record.inputs).toEqual([
      { file: 'base.png', sha256: sha256(flat()) },
      { file: 'weave.png', sha256: sha256(stripes()) },
    ]);
    expect(record.output).toEqual({ file: 'out/new.png', sha256: sha256(read('out/new.png')) });
  });

  test('answers with a picture of the base and the result with `show`', async () => {
    const { call } = pair();
    const answer = await call({ ...request, show: true, box: [8, 4, 24, 12] });
    expect(answer).toBeInstanceOf(ImageAnswer);
    const { text, images } = answer as ImageAnswer;
    expect(images).toHaveLength(1);
    const [width, height] = sizeOf(images[0]!.data);
    // < The region of 16 × 8 with 8 pixels around it, twice, above the captions.
    expect(width).toBeGreaterThanOrEqual(64);
    expect(height).toBeGreaterThan(16);
    expect(text).toContain('The picture is ');
  });

  test('replaces an existing output only with `overwrite`, and repeats exactly', async () => {
    const { call, at, read } = pair();
    writeFileSync(at('new.png'), 'old');
    await expect(call({ ...request, output: 'new.png' }, guarded)).rejects.toThrow(
      'new.png exists. Choose another name, or pass overwrite: true.',
    );
    expect(read('new.png').toString()).toBe('old');
    await call({ ...request, output: 'new.png', overwrite: true });
    await call({ ...request, output: 'again.png' });
    expect(read('new.png')).toEqual(read('again.png'));
  });

  test('a mask is the third image, and a problem names its file', async () => {
    const { call } = setup({
      ...{ 'base.png': flat(), 'weave.png': stripes() },
      'mask.png': png(32, 16, (x) => (x < 8 ? 255 : 0)),
      'note.png': Buffer.from('salt'),
    });
    const text = (await call({ ...request, mask: 'mask.png' })) as string;
    expect(text).toContain('into mask mask.png of base.png');
    expect(text).toContain('(region: 128 pixels).');
    await expect(call({ ...request, output: 'x.png', mask: 'note.png' })).rejects.toThrow(
      'note.png: The file is not a readable image.',
    );
  });

  test('a source that does not cover the region is refused', async () => {
    const { call, at } = pair();
    await expect(call({ ...request, offset: [40, 0] })).rejects.toThrow(
      'it needs the source box [40, 0, 72, 16]',
    );
    expect(existsSync(at('out/new.png'))).toBe(false);
  });
});

describe('refusals before the worker', () => {
  test('an output that is an input is refused', async () => {
    const { call, read } = pair();
    for (const output of ['base.png', './weave.png'])
      await expect(call({ ...request, output, overwrite: true }, guarded)).rejects.toThrow(
        `${output} is an input. Write the result to a new file.`,
      );
    expect(Buffer.compare(read('base.png'), flat())).toBe(0);
  });

  test('a fine radius at or above the radius is refused', async () => {
    const { call } = pair();
    await expect(call({ ...request, fineRadius: 3 }, guarded)).rejects.toThrow(
      'fineRadius 3 must be below radius 3. Lower fineRadius or raise radius.',
    );
  });

  test('inputs that do not fit the schema are refused', async () => {
    const { call } = pair();
    for (const bad of [
      { radius: 0 },
      { radius: 65 },
      { fineRadius: -1 },
      { strength: 4.5 },
      { offset: [1] },
      { mode: 'multiply' },
      { channels: 'alpha' },
      { output: undefined },
      { blur: 2 },
    ])
      await expect(call({ ...request, ...bad }, guarded)).rejects.toThrow();
  });

  test('the tool edits, and its description is short enough', () => {
    expect(tool.name).toBe('image_transfer_detail');
    expect(tool.readOnly).toBe(false);
    expect(tool.description.length).toBeLessThan(1_800);
    expect(tool.inputSchema).toMatchObject({ required: ['base', 'source', 'output'] });
  });
});
