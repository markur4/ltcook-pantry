import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { createImageDiffTool } from '../src/images/diff.js';
import { createImageDiffSetTool } from '../src/images/diff-set.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import { Refusal, type Tool } from '../src/tools/tool.js';

// > The first tests run the real Python worker, with the environment of `just check-python`.
const root = path.join(import.meta.dir, '..');
const onWindows = process.platform === 'win32';
const python = path.join(
  root,
  '.venv',
  ...(onWindows ? ['Scripts', 'python.exe'] : ['bin', 'python']),
);
const hasPython = existsSync(python);
if (!hasPython)
  console.warn(`Skipped: there is no Python environment at ${python}. Run \`just check-python\`.`);
const withWorker = describe.skipIf(!hasPython);

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

type Contents = Record<string, string | Buffer>;

/** A workspace with the files. Node resolves links, and macOS reaches its temp folder through one. */
function workspaceWith(files: Contents): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-diff-set-')));
  places.push(place);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), content);
  }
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

/** The color type of a PNG by the number of its values per pixel: gray, RGB or RGBA. */
const COLOR_TYPES: Record<number, number> = { 1: 0, 3: 2, 4: 6 };

function png(width: number, height: number, pixel: Pixel, ...extra: Buffer[]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = COLOR_TYPES[pixel(0, 0).length]!;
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

const card: Pixel = (x, y) => [x * 20, y * 20, 90, 200];
/** The card with one channel one level higher at some places. */
const changedAt =
  (spots: [number, number][], channel = 0): Pixel =>
  (x, y) =>
    card(x, y).map((value, at) =>
      at === channel && spots.some(([a, b]) => a === x && b === y) ? value + 1 : value,
    );
const corner =
  (elsewhere = 0): Pixel =>
  (x, y) => [x === 0 && y === 0 ? 255 : elsewhere];

const CARD = png(8, 8, card);
const BOX = [2, 2, 6, 6];
/** The four cards of the issue. The after image of D is missing. */
const DECK: Contents = {
  ...{ 'old/a.png': CARD, 'old/b.png': CARD, 'old/c.png': CARD, 'old/d.png': CARD },
  'new/a.png': png(8, 8, changedAt([[5, 5]])),
  'new/b.png': png(8, 8, changedAt([[6, 5]], 3)),
  'new/c.png': png(
    ...[8, 8],
    changedAt([
      [0, 0],
      [7, 7],
    ]),
  ),
  'masks/c.png': png(8, 8, corner()),
};
const FOLDERS = { beforeFolder: 'old', afterFolder: 'new', maskFolder: 'masks' };
const PAIRS = [
  { key: 'a.png', allowedBox: BOX },
  { key: 'b.png', allowedBox: BOX },
  { key: 'c.png', allowedMask: 'c.png' },
  { key: 'd.png', allowedBox: BOX },
];

const real = createImageWorker({ environment: { interpreter: async () => python } });
const signal = new AbortController().signal;

function setup(
  files: Contents,
  options: Partial<Parameters<typeof createImageDiffSetTool>[0]> = {},
) {
  const workspace = workspaceWith(files);
  const tool = createImageDiffSetTool({ worker: real, ...options });
  const at = (...parts: string[]) => path.join(workspace, ...parts);
  const call = async (args: object, using: Tool = tool, abort = signal) =>
    String(await using.invoke(args, { workspace, signal: abort }));
  return { workspace, at, call };
}

async function refusal(answer: Promise<string>): Promise<string> {
  const error = await answer.then(
    (text) => new Error(`Not refused: ${text}`),
    (reason: Error) => reason,
  );
  expect(error).toBeInstanceOf(Refusal);
  return error.message;
}

/** Every file below a folder with its bytes and the time of its last change. */
const stateOf = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[]).sort().map((name) => {
    const file = path.join(folder, name);
    const { mtimeMs } = statSync(file);
    return [name, mtimeMs, statSync(file).isFile() ? readFileSync(file).toString('hex') : ''];
  });

/** The line of one pair in an answer. */
const lineOf = (text: string, key: string) =>
  text.split('\n').find((line) => line.startsWith(`- ${key}: `));

withWorker('a deck of cards', () => {
  test('accounts for every pair, and names the changes outside and the unchecked ones', async () => {
    const { workspace, call } = setup(DECK);
    const before = stateOf(workspace);
    expect(await call({ pairs: PAIRS, ...FOLDERS })).toBe(
      [
        '4 pairs requested, 3 checked, 2 with changes outside the allowed region, 1 unchecked.',
        'Without a change outside: 1 changed only inside the allowed region, and 0 did not change at all.',
        'Changed outside the allowed region (2):',
        '- b.png: 1 pixel outside, within [6, 5, 7, 6]. 0 inside the box [2, 2, 6, 6].',
        '- c.png: 1 pixel outside, within [7, 7, 8, 8]. 1 inside the mask masks/c.png.',
        'Unchecked (1):',
        '- d.png: after (new/d.png): There is no file at this path.',
        'Images that no pair names: 0 in old, 0 in new, 0 in masks.',
      ].join('\n'),
    );
    expect(stateOf(workspace)).toEqual(before);
  });

  test('gives the same answer with whole paths in place of folders', async () => {
    const { call } = setup(DECK);
    const pairs = PAIRS.map(({ key, allowedMask, ...pair }) => ({
      ...{ key, before: `old/${key}`, after: `./new/${key}`, ...pair },
      ...(allowedMask && { allowedMask: `masks/${allowedMask}` }),
    }));
    const lines = (await call({ pairs })).split('\n');
    const expected = (await call({ pairs: PAIRS, ...FOLDERS })).split('\n');
    expect(lines).toEqual(expected.slice(0, -1).map((line) => line.replace('(new/d', '(./new/d')));
  });

  test('says plainly that everything was checked and nothing changed outside', async () => {
    // > The same pixels, with a text that only one of the files has.
    const note = chunk('tEXt', Buffer.from('Title\0A card'));
    const { call } = setup({ ...DECK, 'new/d.png': png(8, 8, card, note) });
    const answer = await call({
      pairs: [{ key: 'a.png', allowedBox: BOX }, { key: 'd.png' }],
      ...{ beforeFolder: 'old', afterFolder: 'new' },
    });
    expect(answer.split('\n')).toEqual([
      '2 pairs requested, 2 checked, 0 with changes outside the allowed region, 0 unchecked. ' +
        'All pairs were checked, and none changed outside its allowed region.',
      'Without a change outside: 1 changed only inside the allowed region, and 1 did not change at all.',
      'Images that no pair names: 2 in old (b.png, c.png), 2 in new (b.png, c.png).',
    ]);
  });

  test('allows no change in a pair without a region', async () => {
    const { call } = setup(DECK);
    const answer = await call({ pairs: [{ key: 'c.png' }], ...FOLDERS });
    expect(lineOf(answer, 'c.png')).toBe(
      '- c.png: 2 pixels changed, within [0, 0, 8, 8]. No change was allowed.',
    );
  });

  test('keeps every finding beside bad pairs, in any order, as the single diff reports it', async () => {
    const files: Contents = {
      ...DECK,
      'masks/wide.png': png(9, 8, corner()),
      'masks/gray.png': png(8, 8, corner(128)),
      'new/cut.png': CARD.subarray(0, CARD.length - 30),
      'new/end.png': CARD.subarray(0, CARD.length - 12),
      'new/small.png': png(8, 7, card),
      'new/text.png': 'no image',
    };
    const { workspace, call } = setup(files);
    const bad = [
      { key: 'wide', before: 'a.png', after: 'c.png', allowedMask: 'wide.png' },
      { key: 'gray', before: 'a.png', after: 'c.png', allowedMask: 'gray.png' },
      { key: 'no mask', before: 'a.png', after: 'c.png', allowedMask: 'none.png' },
      { key: 'cut', before: 'a.png', after: 'cut.png' },
      { key: 'end', before: 'a.png', after: 'end.png' },
      { key: 'small', before: 'a.png', after: 'small.png' },
      { key: 'text', before: 'a.png', after: 'text.png' },
      { key: 'box', before: 'a.png', after: 'a.png', allowedBox: [2, 2, 9, 6] },
      { key: 'minus', before: 'a.png', after: 'a.png', allowedBox: [-1, 2, 6, 6] },
      { key: 'folder', before: 'a.png', after: '.' },
    ];
    const good = PAIRS.slice(0, 3);
    const single = createImageDiffTool({ worker: real });
    const reports = await Promise.all(
      good.map(({ key, allowedMask, ...pair }) =>
        single.invoke(
          {
            ...{ before: `old/${key}`, after: `new/${key}`, ...pair },
            ...(allowedMask && { allowedMask: `masks/${allowedMask}` }),
          },
          { workspace, signal },
        ),
      ),
    );
    const orders = [
      [...good, ...bad],
      [...bad, ...good].reverse(),
      [...bad.slice(0, 5), ...good, ...bad.slice(5)],
    ];
    for (const pairs of orders) {
      const answer = await call({ pairs, ...FOLDERS });
      expect(answer).toStartWith(
        '13 pairs requested, 3 checked, 2 with changes outside the allowed region, 10 unchecked.',
      );
      for (const [index, { key }] of good.entries()) {
        const found = /Outside it: (\d+) pixels? changed, within (\[.+\])\./.exec(
          String(reports[index]),
        );
        const line = lineOf(answer, key);
        if (found) expect(line).toContain(`${found[1]} pixel outside, within ${found[2]}. `);
        else expect(line).toBeUndefined();
      }
      const listed = answer.split('\n').filter((line) => line.startsWith('- '));
      const wanted = ['b.png', 'c.png'].concat(bad.map(({ key }) => key));
      const order = pairs.map(({ key }) => key).filter((key) => wanted.includes(key));
      const isStray = (key: string) => key.endsWith('.png');
      expect(listed.map((line) => line.slice(2, line.indexOf(': ')))).toEqual([
        ...order.filter(isStray),
        ...order.filter((key) => !isStray(key)),
      ]);
      for (const [key, reason] of Object.entries({
        wide: 'mask (masks/wide.png): The mask is 9 × 8 but the images are 8 × 8.',
        gray: 'Allowed mask must contain only 0 and 255.',
        'no mask': 'mask (masks/none.png): There is no file at this path.',
        cut: 'after (new/cut.png): The file is not a readable image.',
        end:
          'after (new/end.png): A checksum in the file is wrong or its end is missing, ' +
          'although it opens.',
        small: 'The images differ in size: 8 × 8 and 8 × 7.',
        text: 'after (new/text.png): The file is not a readable image.',
        box: 'The box [2, 2, 9, 6] is empty or leaves the image, which is 8 × 8.',
        minus: 'The box [-1, 2, 6, 6] is empty or leaves the image, which is 8 × 8.',
        folder: 'after (new/.): It is not a regular file.',
      }))
        expect(lineOf(answer, key)).toBe(`- ${key}: ${reason}`);
    }
  });

  test('says which pairs were compared in another mode', async () => {
    const rgb: Pixel = (x, y) => card(x, y).slice(0, 3);
    const { call } = setup({
      ...{ 'a.png': png(8, 8, rgb), 'b.png': png(8, 8, (x, y) => [...rgb(x, y), 255]) },
      'mask.png': png(8, 8, () => [255, 255, 255]),
    });
    const pairs = [{ key: 'one', before: 'a.png', after: 'b.png', allowedMask: 'mask.png' }];
    expect(await call({ pairs })).toEndWith(
      '\nCompared in another mode in 1 pair: one (before RGB as RGBA, mask RGB as L).',
    );
  });
});

interface SentRow {
  before: number;
  after: number;
  mask: number | null;
  allowedBox: number[] | null;
}

/**
 * A worker that decodes nothing: two files with other bytes differ in one pixel. It records the
 * files of each batch.
 */
function recorder({
  most = Infinity,
  fails = () => false,
  before = () => {},
}: {
  most?: number;
  fails?: (names: string[]) => boolean;
  before?: (call: number) => void;
} = {}) {
  const batches: string[][] = [];
  let calls = 0;
  const worker = {
    async run(
      operation: string,
      options: { rows: SentRow[] },
      read: () => Promise<{ name: string; bytes: Buffer }[]>,
    ) {
      expect(operation).toBe('diff_set');
      before(++calls);
      const images = await read();
      const names = images.map(({ name }) => name);
      batches.push(names);
      if (fails(names)) throw new Refusal('The image worker gave no answer.');
      const facts = { format: 'PNG', mode: 'L', frames: 1, oriented: false };
      const rows = options.rows.slice(0, most).map((row) => {
        const pixels = images[row.before]!.bytes.equals(images[row.after]!.bytes) ? 0 : 1;
        const isAllowed = row.mask !== null || row.allowedBox !== null;
        const bounds = pixels > 0 ? [0, 0, 1, 1] : null;
        return {
          summary: {
            ...{ size: [1, 1], mode: 'L', changed_pixels: pixels, changed_bounds: bounds },
            inside_changed_pixels: isAllowed ? 0 : null,
            outside_changed_pixels: isAllowed ? pixels : null,
            outside_changed_bounds: isAllowed ? bounds : null,
          },
          inputs: [facts, facts, ...(row.mask === null ? [] : [facts])],
        };
      });
      return { result: { rows }, images: [] };
    },
  } as unknown as ImageWorker;
  return { worker, batches };
}

const keysOf = (length: number) =>
  Array.from({ length }, (_, index) => `${String(index + 1).padStart(3, '0')}.png`);
/** Cards of four bytes on both sides. Those of `leaks` differ. */
const cards = (keys: string[], leaks: string[] = keys): Contents =>
  Object.fromEntries(
    keys.flatMap((key) => [
      [`old/${key}`, 'same'],
      [`new/${key}`, leaks.includes(key) ? 'else' : 'same'],
    ]),
  );
const SIDES = { beforeFolder: 'old', afterFolder: 'new' };
const rowsOf = (keys: string[]) => keys.map((key) => ({ key }));
const listedKeys = (text: string) => [...text.matchAll(/^- (.+?): /gm)].map(([, key]) => key!);
const cursorOf = (text: string) => /`cursor: "([^"]+)"`/.exec(text)?.[1];

describe('the batches', () => {
  test('hold the files of a pair together and a shared file once', async () => {
    const { worker, batches } = recorder();
    const keys = keysOf(3);
    const { call } = setup(
      { ...cards(keys, [keys[2]!]), 'mask.png': 'mask' },
      { worker, limits: { file: 100, call: 20, total: 1_000 } },
    );
    const pairs = keys.map((key) => ({ key, allowedMask: 'mask.png' }));
    const answer = await call({ pairs, ...SIDES });
    expect(answer).toStartWith('3 pairs requested, 3 checked, 1 with');
    expect(batches).toEqual([
      ['old/001.png', 'new/001.png', 'mask.png', 'old/002.png', 'new/002.png'],
      ['old/003.png', 'new/003.png', 'mask.png'],
    ]);
  });

  test('go on where the worker stopped', async () => {
    const { worker, batches } = recorder({ most: 2 });
    const keys = keysOf(5);
    const { call } = setup(cards(keys), { worker });
    const answer = await call({ pairs: rowsOf(keys), ...SIDES });
    expect(listedKeys(answer)).toEqual(keys);
    expect(batches.map(({ length }) => length / 2)).toEqual([5, 2, 1]);
  });

  test('leave only the pair unchecked that takes the worker down', async () => {
    const { worker } = recorder({ fails: (names) => names.includes('old/003.png') });
    const keys = keysOf(7);
    const { call } = setup(cards(keys), { worker });
    const answer = await call({ pairs: rowsOf(keys), ...SIDES });
    expect(answer).toStartWith(
      '7 pairs requested, 6 checked, 6 with changes outside the allowed region, 1 unchecked.',
    );
    expect(lineOf(answer, '003.png')).toBe('- 003.png: The image worker gave no answer.');
  });

  test('end when the worker fails for the first pairs, and count all as unchecked', async () => {
    const { worker, batches } = recorder({ fails: () => true });
    const keys = keysOf(40);
    const { call } = setup(cards(keys), { worker });
    const answer = await call({ pairs: rowsOf(keys), ...SIDES });
    expect(answer).toStartWith('40 pairs requested, 0 checked, 0 with');
    expect(answer.split('\n')[0]).toEndWith('40 unchecked.');
    expect(answer).toContain(
      '35 pairs were not reached, because the image worker failed for the first 5 pairs. ' +
        'The image worker gave no answer.\nCall again with only the pairs that were not reached.',
    );
    expect(batches.length).toBeLessThan(12);
  });

  test('keep the findings when the worker is not free again', async () => {
    const before = (call: number) => {
      if (call > 1) throw new Refusal('The image tools are busy.');
    };
    const keys = keysOf(3);
    const { call } = setup(cards(keys), { worker: recorder({ most: 1, before }).worker });
    const answer = await call({ pairs: rowsOf(keys), ...SIDES });
    expect(answer).toStartWith('3 pairs requested, 1 checked, 1 with');
    expect(lineOf(answer, '002.png')).toEndWith('could not start again. The image tools are busy.');

    const busy = recorder({ before: () => before(2) });
    const refused = createImageDiffSetTool({ worker: busy.worker });
    expect(await refusal(call({ pairs: rowsOf(keys), ...SIDES }, refused))).toBe(
      'The image tools are busy.',
    );
  });

  test('stop at the limits, and say so', async () => {
    const keys = keysOf(4);
    const files = { ...cards(keys), 'new/002.png': 'x'.repeat(30) };
    const limits = { file: 20, call: 20, total: 16 };
    const { call } = setup(files, { worker: recorder().worker, limits });
    const pairs = rowsOf([...keys, '001.png'].slice(0, 4));
    const answer = await call({ pairs, ...SIDES });
    expect(answer).toStartWith('4 pairs requested, 2 checked, 2 with');
    expect(lineOf(answer, '002.png')).toStartWith(
      '- 002.png: after (new/002.png): It has 30 bytes',
    );
    expect(lineOf(answer, '004.png')).toStartWith('- 004.png: Not reached, because one call reads');
    expect(answer).toContain('\n1 pair was not reached, because one call reads up to ');

    const hurried = createImageDiffSetTool({ worker: recorder({ most: 1 }).worker, seconds: 0 });
    const late = await call({ pairs, ...SIDES }, hurried);
    expect(late).toStartWith('4 pairs requested, 1 checked, 1 with');
    expect(lineOf(late, '002.png')).toStartWith('- 002.png: Not reached, because one call takes');
  });

  test('leave out a file that changed after its size was taken', async () => {
    let grow = () => {};
    const { worker } = recorder({ before: () => grow() });
    const { at, call } = setup(cards(keysOf(2)), { worker });
    grow = () => writeFileSync(at('new/001.png'), 'longer');
    const answer = await call({ pairs: rowsOf(keysOf(2)), ...SIDES });
    expect(lineOf(answer, '001.png')).toBe(
      '- 001.png: after (new/001.png): It changed while it was read.',
    );
    expect(answer).toStartWith('2 pairs requested, 1 checked, 1 with');
  });

  test('end with the call', async () => {
    const { call } = setup(cards(keysOf(1)), { worker: recorder().worker });
    const pairs = rowsOf(keysOf(1));
    const aborted = AbortSignal.abort(new Error('stopped'));
    await expect(call({ pairs, ...SIDES }, undefined, aborted)).rejects.toThrow('stopped');
  });
});

describe('a long answer', () => {
  test('names every exception once, over several parts', async () => {
    const keys = keysOf(30);
    const files = cards(keys);
    for (const key of keys.slice(0, 10)) delete files[`new/${key}`];
    const { at, call } = setup(files, { worker: recorder().worker, characters: 500 });
    const args = { pairs: rowsOf(keys), ...SIDES };
    const parts = [await call(args)];
    const first = cursorOf(parts[0]!)!;
    for (let cursor: string | undefined = first; cursor; cursor = cursorOf(parts.at(-1)!))
      parts.push(await call({ ...args, cursor }));
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.flatMap(listedKeys)).toEqual([...keys.slice(10), ...keys.slice(0, 10)]);
    for (const part of parts) {
      expect(part).toStartWith('30 pairs requested, 20 checked, 20 with');
      expect(part.length).toBeLessThan(1_300);
    }

    writeFileSync(at('new/030.png'), 'also');
    const changed = 'The images, the inputs or the result have changed';
    expect(await refusal(call({ ...args, cursor: first }))).toStartWith(changed);
    writeFileSync(at('new/030.png'), 'else');
    expect(await call({ ...args, cursor: first })).toBe(parts[1]!);
    const fewer = { ...args, pairs: args.pairs.slice(1), cursor: first };
    expect(await refusal(call(fewer))).toStartWith(changed);
  });
});

describe('the inputs', () => {
  const { worker, batches } = recorder();
  const { at, call } = setup({ ...cards(keysOf(2)), 'old/sub/x.png': 'x' }, { worker });

  test('are refused before anything is read', async () => {
    const refused = async (pairs: object[], folders: object = SIDES) =>
      refusal(call({ pairs, ...folders }));
    expect(await refused([{ key: '001.png' }, { key: '001.png' }])).toBe(
      'Two pairs have the key 001.png. Give each pair a key of its own.',
    );
    expect(await refused([{ key: 'caf\u00e9' }, { key: 'cafe\u0301' }])).toStartWith('Two pairs');
    expect(await refused([{ key: 'a', allowedBox: BOX, allowedMask: 'm.png' }])).toBe(
      'a has an allowedBox and an allowedMask. Give at most one of them.',
    );
    expect(await refused([{ key: 'a' }], { beforeFolder: 'old' })).toBe(
      'a names no after image. Give `after` or `afterFolder`.',
    );
    await expect(call({ pairs: [] })).rejects.toThrow();
    await expect(call({ pairs: [{ key: 'a', threshold: 3 }], ...SIDES })).rejects.toThrow();
    expect(batches).toEqual([]);
  });

  test('never let a file pass as its own other version', async () => {
    const answer = await call({
      pairs: [{ key: 'x', before: 'old/001.png', after: './old/001.png' }],
    });
    expect(lineOf(answer, 'x')).toBe('- x: before and after are the same file, old/001.png.');
  });

  test('take a whole path beside a folder', async () => {
    const pairs = [{ key: '001.png', after: at('old/001.png'), before: '002.png' }];
    expect(await call({ pairs, ...SIDES })).toStartWith('1 pair requested, 1 checked, 0 with');
  });

  test('may lack a folder, which leaves its pairs unchecked', async () => {
    const answer = await call({
      pairs: rowsOf(keysOf(2)),
      beforeFolder: 'old',
      afterFolder: 'gone',
    });
    expect(answer).toStartWith('2 pairs requested, 0 checked, 0 with');
    expect(answer).toEndWith(
      'Images that no pair names: 1 in old (sub/x.png).\n' +
        'The images in gone were not counted. There is no folder at gone.',
    );
  });

  test('count a folder inside another one apart', async () => {
    const nested = setup(
      { 'set/a.png': 'same', 'set/b.png': 'b', 'set/new/a.png': 'same' },
      { worker },
    );
    const answer = await nested.call({
      pairs: [{ key: 'a.png' }],
      ...{ beforeFolder: 'set', afterFolder: 'set/new' },
    });
    expect(answer).toEndWith('Images that no pair names: 1 in set (b.png), 0 in set/new.');
  });

  test.skipIf(onWindows)('name the links that were not counted', async () => {
    const linked = setup(cards(keysOf(1)), { worker });
    symlinkSync(linked.at('old/001.png'), linked.at('new/link.png'));
    expect(await linked.call({ pairs: rowsOf(keysOf(1)), ...SIDES })).toEndWith(
      'The count for new may be too low: 1 link in it was not followed.',
    );
  });

  test('cannot forge a line of the answer', async () => {
    const pairs = [{ key: 'x\n- y: fine', before: 'old/001.png', after: 'new/001.png' }];
    const lines = (await call({ pairs })).split('\n');
    expect(lines.at(-1)).toStartWith('- x\\u000a- y: fine: 1 pixel changed');
  });
});
