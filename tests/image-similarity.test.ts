import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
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
import type { BatchLimits, Refused } from '../src/images/batches.js';
import { createImageSimilarityTool, type Likeness } from '../src/images/similarity.js';
import { createImageWorker, type ImageWorker, type InputImage } from '../src/images/worker.js';
import { ImageAnswer, Refusal } from '../src/tools/tool.js';

// > The last tests run the real Python worker, with the environment of `just check-python`.
const root = path.join(import.meta.dir, '..');
const python =
  process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
const hasPython = existsSync(python);
if (!hasPython)
  console.warn(`Skipped: there is no Python environment at ${python}. Run \`just check-python\`.`);
const withWorker = describe.skipIf(!hasPython);
const onWindows = process.platform === 'win32';

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(files: Record<string, string | Buffer>): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-similarity-')));
  places.push(place);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), content);
  }
  return place;
}

const signal = new AbortController().signal;
const NO_ANSWER = 'The image worker gave no answer. It may have taken too much time or memory.';
const LIMITS: BatchLimits = { file: 1_000, call: 10_000, images: 2_000, total: 1_000_000 };

/**
 * What the stub says about an image, by its content, such as `0.25`, `0.25 mirrored` or `broken`:
 * the number is the distance.
 */
function entryOf({ bytes }: InputImage): Likeness | Refused {
  const text = bytes.toString();
  if (text === 'broken') return { problem: 'The file is not a readable image.', broken: true };
  if (text === 'deep') return { problem: 'It has 16 bits per channel.', broken: false };
  const distance = Number.parseFloat(text) || 0;
  return {
    ...{ format: 'PNG', mode: 'RGB', frames: text.includes('moving') ? 3 : 1 },
    oriented: text.includes('turned'),
    size: text.includes('wide') ? [1_200, 300] : [600, 400],
    distance,
    local: distance / 2,
    place: [30, 20, 60, 40],
    mirrored: text.includes('mirrored'),
  };
}

/**
 * A worker that answers from the bytes it gets.
 * @param most How many images of a batch it answers. @param refuses Which batches it refuses.
 * @param draws Refuses to draw when it returns a sentence. It runs once the images are read.
 */
function stub({
  most = Infinity,
  refuses = () => undefined,
  draws = () => undefined,
}: {
  most?: number;
  refuses?: (images: InputImage[]) => string | undefined;
  draws?: () => string | undefined;
} = {}) {
  const batches: string[][] = [];
  const asked: object[] = [];
  /** What was drawn: the names of the images, and the rows of the sheet. */
  const sheets: { names: string[]; rows: object[] }[] = [];
  const worker: Pick<ImageWorker, 'run'> = {
    run: async (operation, options, read) => {
      if (operation === 'compare') {
        const names = (await read()).map(({ name }) => name);
        // > The rows are known only after the read, as the real worker takes them.
        sheets.push({ names, rows: (options as { rows: object[] }).rows });
        const refusal = draws();
        if (refusal !== undefined) throw new Refusal(refusal);
        return { images: [{ bytes: Buffer.from('sheet') }], result: {} } as never;
      }
      expect(operation).toBe('similarity');
      asked.push(options);
      const images = await read();
      batches.push(images.map(({ name }) => name));
      const refusal = refuses(images);
      if (refusal !== undefined) throw new Refusal(refusal);
      const [reference, ...candidates] = images;
      expect(candidates.length).toBeGreaterThan(0);
      const result = {
        reference: { ...entryOf(reference!), size: [1_200, 800] },
        images: candidates.slice(0, most).map(entryOf),
      };
      // > A worker's answer of the right shape; the generic `Result` cannot be named here.
      return { images: [], result } as never;
    },
  };
  return { worker, batches, asked, sheets };
}

interface Setting {
  worker?: Pick<ImageWorker, 'run'>;
  limits?: Partial<BatchLimits>;
  entries?: number;
}

/** Calls the tool with a folder as its workspace. */
async function answered(
  workspace: string,
  request: object,
  { worker = stub().worker, limits = {}, entries }: Setting = {},
): Promise<string | ImageAnswer> {
  const tool = createImageSimilarityTool({
    worker,
    limits: { ...LIMITS, ...limits },
    ...(entries !== undefined && { entries }),
  });
  return (await tool.invoke(request, { workspace, signal })) as string | ImageAnswer;
}

/** The text of an answer without the line about its picture, which has tests of its own. */
async function similar(...call: Parameters<typeof answered>): Promise<string> {
  const answer = await answered(...call);
  if (typeof answer === 'string') return answer;
  expect(answer.images).toHaveLength(1);
  const lines = answer.text.split('\n');
  expect(lines.pop()).toStartWith('The picture shows ');
  return lines.join('\n');
}

const refusal = (call: Promise<unknown>) =>
  call.then(
    () => Promise.reject(new Error('The call was not refused.')),
    (error: unknown) => {
      expect(error).toBeInstanceOf(Refusal);
      return (error as Refusal).message;
    },
  );

/** The ranked rows of an answer. */
const rowsOf = (answer: string) => answer.split('\n').filter((line) => /^\d+\. /.test(line));
const request = { file: 'sign.png', folder: 'assets' };

describe('the ranking', () => {
  test('puts the closest first and says where the largest difference lies', async () => {
    const place = folder({
      'sign.png': 'reference',
      'assets/far.png': '0.8',
      'assets/near.png': '0.01',
      'assets/sub/middle.webp': '0.2 wide',
    });
    expect(await similar(place, request)).toBe(
      [
        'Compared sign.png, 1,200 × 800, with 3 of 3 images in assets.',
        'The same bytes, by SHA-256: 0.',
        'The closest 3 of the other 3. distance (method 1, shapes at 32 × 32 and colors at 8 × 8) ' +
          'grows from 0 as shapes and colors differ, and a small one proves nothing. local is the largest ' +
          'difference within one small field, with that field in pixels of sign.png:',
        '1. assets/near.png: distance 0.0100, local 0.5 % at [30, 20, 60, 40], 600 × 400',
        '2. assets/sub/middle.webp: distance 0.2000, local 10.0 % at [30, 20, 60, 40], ' +
          '1,200 × 300, other proportions',
        '3. assets/far.png: distance 0.8000, local 40.0 % at [30, 20, 60, 40], 600 × 400',
        'Mirrored versions were not looked for. `mirror: true` finds them.',
      ].join('\n'),
    );
  });

  test('orders equal distances by name, so that each call agrees', async () => {
    const place = folder({
      ...{ 'sign.png': 'reference', 'assets/c.png': '0.1', 'assets/a.png': '0.1 ' },
      ...{ 'assets/b.png': '0.1  ', 'assets/B.webp': '0.1   ' },
    });
    const names = rowsOf(await similar(place, request)).map((row) => row.split(/[ :]+/)[1]!);
    expect(names).toEqual(['assets/B.webp', 'assets/a.png', 'assets/b.png', 'assets/c.png']);
  });

  test('shows as many as `top` asks for, and counts the others', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`assets/${index}.png`, `0.${index + 10}`]),
    );
    const place = folder({ 'sign.png': 'reference', ...files });
    expect(rowsOf(await similar(place, request))).toHaveLength(10);
    const answer = await similar(place, { ...request, top: 2 });
    expect(answer).toContain('The closest 2 of the other 30.');
    expect(rowsOf(answer).map((row) => row.split(':')[0])).toEqual([
      '1. assets/0.png',
      '2. assets/1.png',
    ]);
    for (const top of [0, 51, 1.5])
      await expect(similar(place, { ...request, top })).rejects.toThrow();
  });

  test('says what else differs about an image', async () => {
    const place = folder({
      ...{ 'sign.png': 'reference', 'assets/a.png': '0.1 mirrored', 'assets/b.jpg': '0.2 turned' },
      'assets/c.gif': '0.3 moving',
    });
    const { worker, asked } = stub();
    const answer = await similar(place, { ...request, mirror: true }, { worker });
    expect(asked).toEqual([{ mirror: true }]);
    expect(answer).toContain('3 images in assets, each also mirrored.\n');
    expect(answer).not.toContain('were not looked for');
    expect(rowsOf(answer).map((row) => row.split('600 × 400')[1])).toEqual([
      ', mirrored',
      ', turned upright',
      ', first of 3 frames',
    ]);
  });

  test('says what else there is about the reference', async () => {
    const place = folder({ 'sign.png': 'moving turned', 'assets/a.png': '0.1' });
    expect(await similar(place, request)).toStartWith(
      'Compared sign.png, 1,200 × 800, turned upright, first of 3 frames, with 1 of 1 image in ',
    );
  });

  test('names files with the same bytes apart from the ranking', async () => {
    const place = folder({
      ...{
        'sign.png': 'reference',
        'assets/copy.png': 'reference',
        'assets/x/twin.webp': 'reference',
      },
      'assets/other.png': '0.4',
    });
    const answer = await similar(place, request);
    expect(answer).toContain(
      'The same bytes, by SHA-256: 2 (assets/copy.png, assets/x/twin.webp).',
    );
    expect(rowsOf(answer)).toHaveLength(1);
    expect(rowsOf(answer)[0]).toStartWith('1. assets/other.png');
  });

  test('has no list when every other image is a copy', async () => {
    const place = folder({ 'sign.png': 'reference', 'assets/copy.png': 'reference' });
    expect(await similar(place, { ...request, mirror: true })).toBe(
      'Compared sign.png, 1,200 × 800, with 1 of 1 image in assets, each also mirrored.\n' +
        'The same bytes, by SHA-256: 1 (assets/copy.png).',
    );
  });

  test('names files so that no name can forge a row', async () => {
    if (onWindows) return; // < Windows has no such names.
    const files = { 'sign\n1. c.png': 'reference', 'assets/a\n1. b.png': '0.3' };
    const answer = await similar(folder(files), { ...request, file: 'sign\n1. c.png' });
    expect(rowsOf(answer)).toHaveLength(1);
    expect(answer).toStartWith('Compared sign\\u000a1. c.png, ');
    expect(answer).toContain('1. assets/a\\u000a1. b.png: distance');
  });
});

describe('the images', () => {
  test('leave the reference itself out, but not another file of its name', async () => {
    const place = folder({
      'assets/sign.png': 'reference',
      'assets/old/sign.png': '0.2',
      'assets/other.png': '0.3',
    });
    const { worker, batches } = stub();
    const answer = await similar(
      place,
      { file: './assets/../assets/sign.png', folder: 'assets/' },
      { worker },
    );
    expect(batches).toEqual([
      ['./assets/../assets/sign.png', 'assets/old/sign.png', 'assets/other.png'],
    ]);
    expect(answer).toContain('with 2 of 2 images in assets.');
  });

  test('leave the reference out behind a link too', async () => {
    if (onWindows) return; // < Links need rights there.
    const place = folder({ 'assets/sign.png': 'reference', 'assets/other.png': '0.3' });
    symlinkSync(path.join(place, 'assets'), path.join(place, 'linked'));
    const answer = await similar(place, { file: 'linked/sign.png', folder: 'assets' });
    expect(answer).toContain('with 1 of 1 image in assets.');
    expect(answer).toContain('The same bytes, by SHA-256: 0.');
  });

  test('leave the reference out behind a link of another name', async () => {
    if (onWindows) return; // < Links need rights there.
    const place = folder({ 'assets/sign.png': 'reference', 'assets/other.png': '0.3' });
    symlinkSync(path.join(place, 'assets/sign.png'), path.join(place, 'latest.png'));
    for (const asked of [
      { file: 'latest.png', folder: 'assets' },
      { file: 'assets/sign.png', files: ['latest.png', 'assets/other.png'] },
    ]) {
      const answer = await similar(place, asked);
      expect(answer).toContain('with 1 of 1 image in ');
      expect(answer).toContain('The same bytes, by SHA-256: 0.');
    }
  });

  test('of a kind that the tool does not read are counted', async () => {
    const place = folder({ 'sign.png': 'reference', 'assets/a.png': '0.1', 'assets/b.heic': '0' });
    expect(await similar(place, request)).toContain('\nOther files: 1 (1 .heic).\n');
    rmSync(path.join(place, 'assets/b.heic'));
    expect(await similar(place, request)).not.toContain('Other files');
  });

  test('may be missing from a folder that cannot be read, which the answer names', async () => {
    if (onWindows || process.getuid?.() === 0) return; // < Nothing is closed to them.
    const place = folder({
      ...{ 'sign.png': 'reference', 'assets/a.png': '0.1', 'assets/shut/b.png': '0.2' },
    });
    const shut = path.join(place, 'assets/shut');
    chmodSync(shut, 0o000);
    const answer = await similar(place, request).finally(() => chmodSync(shut, 0o700));
    expect(answer).toStartWith('Partial result: 1 folder could not be read. Compared sign.png, ');
    expect(answer).toContain('\nNot read: 1 folder (shut: EACCES).\n');
  });

  test('have paths that go into the next call as they stand', async () => {
    const place = folder({ 'sign.png': 'reference', 'assets/a.png': '0.1' });
    const inside = place.replaceAll('\\', '/');
    // > Two slashes at the start are a network share on Windows, and the same folder elsewhere.
    const share = onWindows ? inside : `/${inside}`;
    for (const [named, shown] of [
      ['.', 'assets/a.png'],
      ['./assets/', './assets/a.png'],
      [`${share}/assets`, `${share}/assets/a.png`],
    ] as const)
      expect(rowsOf(await similar(place, { ...request, folder: named }))[0]).toStartWith(
        `1. ${shown}: `,
      );
  });

  test('come from a list too, under the names that the agent gave', async () => {
    const place = folder({ 'sign.png': 'reference', 'a.png': '0.3', 'b/c.png': '0.1' });
    const answer = await similar(place, {
      file: 'sign.png',
      files: ['a.png', './b/c.png', path.join(place, 'sign.png'), 'missing.png'],
    });
    expect(answer).toStartWith(
      'Compared sign.png, 1,200 × 800, with 2 of 3 images in the list.\n' +
        'Not compared: 1 (missing.png: It cannot be read (ENOENT).)\nThe same bytes, by SHA-256: 0.\n',
    );
    expect(rowsOf(answer).map((row) => row.split(':')[0])).toEqual(['1. ./b/c.png', '2. a.png']);
  });

  test('skip excluded folders, subfolders and links, and the answer names them', async () => {
    const place = folder({
      ...{ 'sign.png': 'reference', 'assets/a.png': '0.1', 'assets/old/b.png': '0.2' },
      ...{ 'assets/drafts/c.png': '0.3', 'private/d.png': '0.4' },
    });
    if (!onWindows) symlinkSync(path.join(place, 'private'), path.join(place, 'assets/linked'));
    const answer = await similar(place, { ...request, exclude: ['drafts'], recursive: false });
    expect(answer).toContain('with 1 of 1 image in assets.');
    expect(answer).toContain('Left out: 1 folder (drafts).');
    expect(answer).toContain('Not searched: 1 subfolder (old).');
    if (!onWindows) expect(answer).toContain('Not followed: 1 link (linked).');
    expect(answer).not.toContain('d.png');
  });

  test('that fail are counted with their reasons', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`assets/broken-${index + 10}.png`, 'broken']),
    );
    const place = folder({ 'sign.png': 'reference', 'assets/a.png': '0.1', ...files });
    const answer = await similar(place, request);
    expect(answer).toStartWith('Compared sign.png, 1,200 × 800, with 1 of 13 images in assets.\n');
    expect(answer).toContain(
      'Not compared: 12 (assets/broken-10.png: The file is not a readable image. ',
    );
    expect(answer).toContain('broken-19.png');
    expect(answer).not.toContain('broken-20.png');
    expect(answer).toContain(' and more)');
  });

  test('that all fail make the call fail with a reason', async () => {
    const place = folder({
      'sign.png': 'reference',
      'assets/a.png': 'deep',
      'assets/b.png': 'deep',
    });
    expect(await refusal(similar(place, request))).toBe(
      'None of the 2 images could be compared. assets/a.png: It has 16 bits per channel.',
    );
  });

  test('may be none, which is an answer and no error', async () => {
    const place = folder({ 'assets/sign.png': 'reference', 'assets/drafts/a.png': '0.1' });
    const { worker, batches } = stub();
    const alone = { file: 'assets/sign.png', folder: 'assets', exclude: ['drafts'] };
    expect(await similar(place, alone, { worker })).toBe(
      'There is no other image in assets.\nLeft out: 1 folder (drafts).',
    );
    expect(batches).toEqual([]);
  });
});

describe('the batches', () => {
  const many = (count: number) => ({
    'sign.png': 'reference',
    ...Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`assets/${index + 10}.png`, `0.${index + 10}`]),
    ),
  });

  test('each begin with the reference, and leave no image out', async () => {
    const place = folder(many(7));
    const { worker, batches } = stub({ most: 3 });
    const answer = await similar(place, request, { worker });
    expect(batches.every(([first]) => first === 'sign.png')).toBe(true);
    expect(batches.map((names) => names.length)).toEqual([8, 4, 2]);
    expect(rowsOf(answer)).toHaveLength(7);
  });

  test('count the reference into their size', async () => {
    const place = folder(many(6));
    const { worker, batches } = stub();
    // > The reference has 9 bytes and each image 4, so two images fit beside it.
    await similar(place, request, { worker, limits: { call: 18 } });
    expect(batches.map((names) => names.length)).toEqual([3, 3, 3]);
  });

  test('grow smaller around an image that breaks the worker, and name only that one', async () => {
    const place = folder({ ...many(6), 'assets/12.png': '0.9 bomb' });
    const { worker } = stub({
      refuses: (images) =>
        images.some(({ bytes }) => bytes.includes('bomb')) ? NO_ANSWER : undefined,
    });
    const answer = await similar(place, request, { worker });
    expect(answer).toContain('with 5 of 6 images in assets.');
    expect(answer).toContain(`Not compared: 1 (assets/12.png: ${NO_ANSWER})`);
  });

  test('stop at once when the reference itself is refused', async () => {
    const place = folder(many(6));
    const { worker, batches } = stub({ refuses: () => 'sign.png: It is not a readable image.' });
    expect(await refusal(similar(place, request, { worker }))).toBe(
      'sign.png: It is not a readable image.',
    );
    expect(batches).toHaveLength(1);
  });

  test('end at the limits of one call, and the first line says so', async () => {
    const place = folder(many(6));
    expect(await similar(place, request, { limits: { images: 4 } })).toStartWith(
      'Partial result: 2 images are not examined, from assets/14.png on. Compared sign.png, ' +
        '1,200 × 800, with 4 of 6 images in assets.\n',
    );
    expect(await similar(place, request, { limits: { total: 9 } })).toStartWith(
      'Partial result: 4 images are not examined, from assets/12.png on. ',
    );
    const deeper = folder({ ...many(3), 'assets/sub/a.png': '0.5' });
    const answer = await similar(deeper, request, { entries: 3 });
    expect(answer).toStartWith('Partial result: the walk reached its limit of entries');
    expect(answer).toContain('with 3 of 3 images in assets.');
  });
});

describe('the picture', () => {
  const many = (count: number) => ({
    'sign.png': 'reference',
    ...Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`assets/${index + 10}.png`, `0.${index + 10}`]),
    ),
  });

  test('shows the reference and then the closest images, two in a row', async () => {
    const place = folder({ ...many(2), 'assets/10.png': '0.1 mirrored' });
    const { worker, sheets } = stub();
    const answer = (await answered(place, { ...request, mirror: true }, { worker })) as ImageAnswer;
    expect(sheets).toEqual([
      {
        names: ['sign.png', 'assets/10.png', 'assets/11.png'],
        rows: [
          { label: 'reference | 1 (mirrored)', left: 0, right: 1 },
          { label: '2', left: 2, right: 'no image' },
        ],
      },
    ]);
    expect(answer.images).toEqual([{ data: Buffer.from('sheet'), mimeType: 'image/png' }]);
    expect(answer.text).toEndWith(
      '\nThe picture shows sign.png first and then 1 to 2, each fitted into a place of the same size. ' +
        'The mirrored ones are shown as they are stored.',
    );
  });

  test('holds eleven images at most, and as many as fit into one batch', async () => {
    const place = folder(many(20));
    const { worker, sheets } = stub();
    await answered(place, { ...request, top: 50 }, { worker });
    await answered(place, request, { worker, limits: { call: 18 } });
    expect(sheets.map(({ names, rows }) => [names.length, rows.length])).toEqual([
      [12, 6],
      [3, 2],
    ]);
  });

  test('is left out on request, and when there is nothing to show', async () => {
    const place = folder({ ...many(2), 'copies/a.png': 'reference' });
    const { worker, sheets } = stub();
    for (const asked of [
      { ...request, picture: false },
      { file: 'sign.png', folder: 'copies' },
    ])
      expect(await answered(place, asked, { worker })).toBeString();
    expect(sheets).toEqual([]);
  });

  test('may fail without the ranking being lost', async () => {
    const place = folder(many(2));
    const { worker } = stub({ draws: () => NO_ANSWER });
    const answer = await answered(place, request, { worker });
    expect(answer).toEndWith(`\nThere is no picture: ${NO_ANSWER}`);
    expect(rowsOf(answer as string)).toHaveLength(2);
  });

  test('is left out when the worker could not draw one of its images', async () => {
    const { worker } = stub();
    const short = {
      run: async (...call: Parameters<ImageWorker['run']>) => {
        const answer = await worker.run(...call);
        const problems = [{ image: 2, problem: 'It needs too much memory.' }];
        return call[0] === 'compare' ? { ...answer, result: { problems } } : answer;
      },
    } as unknown as ImageWorker;
    const answer = await answered(folder(many(2)), request, { worker: short });
    expect(answer).toEndWith('\nThere is no picture: assets/11.png: It needs too much memory.');
    expect(rowsOf(answer as string)).toHaveLength(2);
  });

  test('never shows another state than the one that was compared', async () => {
    const place = folder(many(2));
    const { worker } = stub();
    const slow = {
      run: (...call: Parameters<ImageWorker['run']>) => {
        if (call[0] === 'compare') writeFileSync(path.join(place, 'assets/11.png'), '0.99');
        return worker.run(...call);
      },
    } as unknown as ImageWorker;
    expect(await answered(place, request, { worker: slow })).toEndWith(
      '\nThere is no picture: assets/11.png has changed since it was compared.',
    );
  });
});

describe('a call is refused', () => {
  const place = folder({
    'sign.png': 'reference',
    'assets/a.png': '0.1',
    'big.png': 'x'.repeat(2_000),
  });

  test('without exactly one of folder and files, or with fields that do not fit', async () => {
    const wrong = [
      { file: 'sign.png' },
      { ...request, files: ['assets/a.png'] },
      { file: 'sign.png', files: ['assets/a.png'], recursive: true },
      { file: 'sign.png', files: ['assets/a.png'], exclude: ['old'] },
      { ...request, exclude: ['old/drafts'] },
    ];
    for (const each of wrong) expect(await refusal(similar(place, each))).not.toBe('');
    for (const each of [{ folder: 'assets' }, { ...request, threshold: 1 }])
      await expect(similar(place, each)).rejects.toThrow();
  });

  test('for a reference that is missing, no file or too large, before the walk', async () => {
    const { worker, batches } = stub();
    const ask = (file: string) => refusal(similar(place, { ...request, file }, { worker }));
    expect(await ask('none.png')).toContain('none.png');
    expect(await ask('assets')).toContain('assets');
    expect(await ask('big.png')).toContain('big.png has 2,000 bytes');
    expect(batches).toEqual([]);
  });

  test('for a folder that is missing', async () => {
    expect(await refusal(similar(place, { ...request, folder: 'none' }))).toContain('none');
  });
});

/** A PNG of 8 bits per channel, drawn by a function of the place. */
function png(
  [width, height]: [number, number],
  colorAt: (x: number, y: number) => [number, number, number],
): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const lines = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: width }, (_, x) => colorAt(x, y)).flat()]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(lines))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

withWorker('with the real worker', () => {
  /** A red corner, a blue bar and a sand ground, at any size, with u and v from 0 to 1. */
  const sign = (u: number, v: number): [number, number, number] =>
    u < 0.25 && v < 0.25 ? [200, 30, 30] : v > 0.7 && u > 0.3 ? [30, 40, 160] : [230, 220, 190];
  const drawn = (width: number, height: number, color = sign) =>
    png([width, height], (x, y) => color((x + 0.5) / width, (y + 0.5) / height));

  test('it ranks versions before a lookalike and an unrelated image, and changes nothing', async () => {
    const files = {
      'sign.png': drawn(256, 128),
      'assets/copy.png': drawn(256, 128),
      'assets/half.png': drawn(128, 64),
      'assets/mirrored.png': drawn(256, 128, (u, v) => sign(1 - u, v)),
      'assets/patched.png': drawn(256, 128, (u, v) =>
        u > 0.5 && u < 0.5625 && v > 0.25 && v < 0.375 ? [20, 160, 60] : sign(u, v),
      ),
      'assets/other.png': drawn(
        256,
        128,
        (u, v) => [255 * u, 255 * v, 90].map(Math.round) as never,
      ),
      'assets/broken.png': drawn(256, 128).subarray(0, 60),
    };
    const place = folder(files);
    const worker = createImageWorker({ environment: { interpreter: async () => python } });
    const limits = { file: 1_000_000, call: 10_000_000, total: 10_000_000 };
    const answer = await similar(place, { ...request, mirror: true }, { worker, limits });
    expect(answer).toStartWith(
      'Compared sign.png, 256 × 128, with 5 of 6 images in assets, each also mirrored.\n' +
        'Not compared: 1 (assets/broken.png: ',
    );
    expect(answer).toContain('The same bytes, by SHA-256: 1 (assets/copy.png).');
    const rows = rowsOf(answer);
    expect(rows.map((row) => row.split(/[ :]+/)[1])).toEqual([
      'assets/mirrored.png',
      'assets/half.png',
      'assets/patched.png',
      'assets/other.png',
    ]);
    expect(rows[0]).toContain(': distance 0.0000, local 0.0 %, 256 × 128, mirrored');
    expect(rows[2]).toContain(' at [128, 32, 144, 40]');
    for (const [name, content] of Object.entries(files))
      expect(readFileSync(path.join(place, name)).equals(content)).toBe(true);
    expect(readdirSync(place, { recursive: true })).toHaveLength(Object.keys(files).length + 1);
  });
});
