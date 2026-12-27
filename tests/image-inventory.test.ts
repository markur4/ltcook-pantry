import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  chmodSync,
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
import { createImageInventoryTool } from '../src/images/inventory.js';
import type { BatchLimits, Refused } from '../src/images/batches.js';
import type { InventoryFacts } from '../src/images/inventory-examine.js';
import { createImageWorker, type ImageWorker, type InputImage } from '../src/images/worker.js';
import { Refusal } from '../src/tools/tool.js';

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

// > Links need rights on Windows. A file without read permission is still read by root.
const onWindows = process.platform === 'win32';
const readsAll = onWindows || process.getuid?.() === 0;
// > Windows and macOS cannot hold two names that differ only in case.
const ignoresCase = onWindows || process.platform === 'darwin';

const places: string[] = [];
const locked: string[] = [];
afterAll(() => {
  locked.forEach((file) => chmodSync(file, 0o700));
  places.forEach((place) => rmSync(place, { recursive: true, force: true }));
});

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(files: Record<string, string | Buffer> = {}): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-inventory-')));
  places.push(place);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), content);
  }
  return place;
}

/** Takes every permission from a file or folder until the tests end. */
function lock(file: string): void {
  chmodSync(file, 0o000);
  locked.push(file);
}

const hashOf = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');
const signal = new AbortController().signal;
const NO_ANSWER = 'The image worker gave no answer. It may have taken too much time or memory.';
const HINT = '`rows: 50` lists each image with format, size, mode, frames, bytes and SHA-256.';
const ALIKE = 'Formats: all PNG. Sizes as a viewer shows them: all 12 × 8. Modes: all RGB.';
const CHECKED =
  'Checked: every image decoded completely, the checksums of PNG files, the end of JPEG and WebP ' +
  'files, and the upright pixels for copies.';
const HEADER = 'file,format,width,height,mode,frames,bytes,sha256,companion,problem';

const SUFFIX_FORMATS: Record<string, string> = { '.jpg': 'JPEG', '.webp': 'WEBP', '.gif': 'GIF' };

/**
 * What the stub says about an image, by its content. It takes the format from the suffix unless the
 * content begins with `as webp`, and sees the same pixels where only what follows a `+` differs.
 */
function entryOf({ name, bytes }: InputImage): InventoryFacts | Refused {
  const text = bytes.toString();
  if (text.startsWith('broken'))
    return { problem: 'The file is not a readable image.', broken: true };
  if (text.startsWith('deep')) return { problem: 'Not "8-bit", sorry.', broken: false };
  const format = text.startsWith('as webp')
    ? 'WEBP'
    : (SUFFIX_FORMATS[path.extname(name).toLowerCase()] ?? 'PNG');
  if (text.startsWith('moving'))
    return { format, mode: 'RGB', frames: 3, oriented: false, size: [12, 8], pixels: null };
  const size: [number, number] = text.startsWith('wide') ? [24, 8] : [12, 8];
  const pixels = format === 'GIF' ? null : hashOf(text.split('+')[0]!);
  return { format, mode: 'RGB', frames: 1, oriented: text.startsWith('turned'), size, pixels };
}

/**
 * A worker that answers from the bytes it gets.
 * @param most How many images of a batch it answers. @param refuses Which batches it refuses.
 * @param after Runs behind each answered batch.
 */
function stub({
  most = Infinity,
  refuses = () => false,
  after = () => {},
}: {
  most?: number;
  refuses?: (images: InputImage[]) => boolean;
  after?: () => void;
} = {}) {
  /** The names of each batch, in the order of the calls. */
  const batches: string[][] = [];
  const worker: Pick<ImageWorker, 'run'> = {
    run: async (operation, options, read) => {
      expect(operation).toBe('inventory');
      expect(options).toEqual({});
      const images = await read();
      expect(images.length).toBeGreaterThan(0);
      batches.push(images.map(({ name }) => name));
      if (refuses(images)) throw new Refusal(NO_ANSWER);
      after();
      // > A worker's answer of the right shape; the generic `Result` cannot be named here.
      return { images: [], result: { images: images.slice(0, most).map(entryOf) } } as never;
    },
  };
  return { worker, batches };
}

const LIMITS: BatchLimits = {
  file: 1_000,
  call: 10_000,
  images: 2_000,
  total: 1_000_000,
};

interface Setting {
  worker?: Pick<ImageWorker, 'run'>;
  limits?: Partial<BatchLimits>;
  entries?: number;
}

/** Calls the tool with a folder as its workspace. */
async function inventory(
  workspace: string,
  request: object,
  { worker = stub().worker, limits = {}, entries }: Setting = {},
): Promise<string> {
  const tool = createImageInventoryTool({
    worker,
    limits: { ...LIMITS, ...limits },
    ...(entries !== undefined && { entries }),
  });
  return (await tool.invoke(request, { workspace, signal })) as string;
}

/** The rows of an answer, without the header and the line about the next page. */
function rowsOf(answer: string): string[] {
  const lines = answer.split('\n');
  return lines.slice(lines.indexOf(HEADER) + 1).filter((line) => !/more rows?\. /.test(line));
}

/** The exact `after` that a page names, or nothing on the last page. */
function nextOf(answer: string): string | undefined {
  const quoted = /with `after: (".*")`\.$/.exec(answer)?.[1];
  return quoted === undefined ? undefined : (JSON.parse(quoted) as string);
}

/** Every file below a folder with its content and time of change. */
function state(place: string): string[] {
  return readdirSync(place, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      return `${file} ${statSync(file).mtimeMs} ${hashOf(readFileSync(file))}`;
    })
    .sort();
}

/** A small set of cards with one finding of each usual kind. */
const cards = () =>
  folder({
    'cards/north/elm.png': 'elm',
    'cards/north/elm.txt': 'SECRET',
    'cards/north/larch.jpg': 'larch photo',
    'cards/north/larch.png': 'larch',
    'cards/north/larch.txt': 'SECRET',
    'cards/south/elm.png': 'elm',
    'cards/east/pine.png': 'pine',
    'cards/coast/reed.jpg': 'broken reed',
    'cards/coast/reed.txt': 'SECRET',
    'cards/coast/yew.txt': 'SECRET',
    'cards/Drafts/nettle.png': 'nettle',
    'cards/east/drafts/rush.txt': 'SECRET',
    'cards/east/a.heic': '',
    'cards/east/b.HEIC': '',
    'cards/east/layers.psd': '',
  });

const request = { folder: 'cards', exclude: ['drafts'], companions: ['.txt'] };

describe('a folder', () => {
  test('is answered with a count that adds up and one group for each finding', async () => {
    expect(await inventory(cards(), request)).toBe(
      [
        'cards: 6 images in 4 folders, all examined. 5 readable, 1 not.',
        CHECKED,
        'By folder: coast 1 (0 readable), east 1, north 3, south 1.',
        'Formats: PNG (4), JPEG (1: north/larch.jpg). Sizes as a viewer shows them: all 12 × 8. Modes: all RGB.',
        'Left out: 2 folders (Drafts, east/drafts). Other files: 3 (2 .heic, 1 .psd).',
        'Without .txt (2):',
        '- east/pine.png',
        '- south/elm.png',
        '.txt without an image (1):',
        '- coast/yew.txt',
        'Several images for one .txt (1):',
        '- north/larch.txt: north/larch.jpg, north/larch.png',
        'Damaged or unreadable (1):',
        '- coast/reed.jpg: The file is not a readable image.',
        'Byte-identical (1 group, 2 images):',
        '- north/elm.png, south/elm.png',
        HINT,
      ].join('\n'),
    );
  });

  test('keeps the drafts without `exclude`, and leaves them out in any case of letters', async () => {
    const place = cards();
    expect(await inventory(place, { folder: 'cards' })).toStartWith(
      'cards: 7 images in 5 folders, all examined.',
    );
    expect(await inventory(place, { folder: 'cards', exclude: ['DRAFTS'] })).toContain(
      'Left out: 2 folders (Drafts, east/drafts).',
    );
  });

  test('never pairs equal names of two folders', async () => {
    const place = folder({ 'a/elm.png': 'a', 'b/elm.txt': '' });
    const answer = await inventory(place, { folder: '.', companions: ['.txt'] });
    expect(answer).toContain(
      'Without .txt (1):\n- a/elm.png\n.txt without an image (1):\n- b/elm.txt',
    );
  });

  test('stays in the folder itself with `recursive: false`, and names what it skipped', async () => {
    const place = folder({ 'a.png': 'a', 'below/b.png': 'b', 'drafts/c.png': 'c' });
    const request = { folder: '.', recursive: false, exclude: ['drafts'] };
    expect(await inventory(place, request)).toStartWith(
      `.: 1 image in 1 folder, all examined. 1 readable, 0 not.\n${CHECKED}\n${ALIKE}\n` +
        'Left out: 1 folder (drafts). Not searched: 1 subfolder (below). Other files: 0.\n',
    );
  });

  test('never opens a companion, and never answers with its text', async () => {
    const place = cards();
    if (!readsAll) lock(path.join(place, 'cards/north/elm.txt'));
    const { worker, batches } = stub();
    const answer = await inventory(place, { ...request, rows: 50 }, { worker });
    expect(answer).not.toContain('SECRET');
    expect(answer).not.toContain('cannot be read');
    expect(batches.flat().filter((name) => name.endsWith('.txt'))).toEqual([]);
  });

  test('is left unchanged', async () => {
    const place = cards();
    const before = state(place);
    await inventory(place, { ...request, rows: 200 });
    expect(state(place)).toEqual(before);
  });

  test('is clean in one sentence', async () => {
    const place = folder({ 'a.png': 'a', 'a.txt': 'x', 'a.json': 'x', 'b.JPG': 'b', 'b.TXT': 'x' });
    expect(await inventory(place, { folder: '.', companions: ['.txt'] })).toContain(
      '\nOther files: 1 (1 .json).\nNo damaged, identical or wrongly named image, and every image has its .txt.\n',
    );
    writeFileSync(path.join(place, 'b.json'), 'x');
    expect(await inventory(place, { folder: '.', companions: ['.txt', '.json'] })).toContain(
      'No damaged, identical or wrongly named image, and every image has its .txt and .json.',
    );
    const plain = folder({ 'a.png': 'a' });
    expect(await inventory(plain, { folder: '.' })).toBe(
      [
        '.: 1 image in 1 folder, all examined. 1 readable, 0 not.',
        CHECKED,
        ALIKE,
        'Other files: 0.',
        'No damaged, identical or wrongly named image.',
        HINT,
      ].join('\n'),
    );
  });

  test('claims no check that it did not make', async () => {
    const deep = folder({ 'a.png': 'a', 'b.png': 'deep b' });
    expect(await inventory(deep, { folder: '.' })).toContain(
      '\nChecked: each readable image decoded completely, the checksums',
    );
    const moving = folder({ 'a.gif': 'moving a', 'b.gif': 'moving b' });
    expect(await inventory(moving, { folder: '.' })).toContain(
      '\nChecked: every image decoded completely, of several pictures in one file only the first, ' +
        'the checksums of PNG files, the end of JPEG and WebP files, and the upright pixels for ' +
        'copies, but not of files with several pictures.\n',
    );
    const parts = folder({ 'a/a.png': 'a', 'b/b.png': 'b', 'b/c.png': 'c' });
    const answer = await inventory(parts, { folder: '.' }, { limits: { images: 2 } });
    expect(answer).toContain('\nChecked: each readable image decoded completely, ');
    expect(answer).toContain('\nBy folder, only as far as examined: a 1, b 1.\n');
  });

  test('names a copy that was saved again, and files that are no copy beside identical ones', async () => {
    const place = folder({
      'a/elm.png': 'elm',
      'b/elm.png': 'elm+other metadata',
      'b/elm2.png': 'elm',
      'c/oak.png': 'oak',
      'c/oak2.png': 'oak',
      // > Of an animation only one frame was decoded, so its pixels say nothing.
      'd/one.gif': 'one',
      'd/two.gif': 'one+more frames',
    });
    const answer = await inventory(place, { folder: '.' });
    expect(answer).toContain(
      'Byte-identical (2 groups, 4 images):\n- a/elm.png, b/elm2.png\n- c/oak.png, c/oak2.png\n' +
        'Same pixels in files that differ (1 group, 3 images):\n- a/elm.png, b/elm.png, b/elm2.png\n',
    );
  });

  test('names a file whose suffix names another format, and the sizes that few images have', async () => {
    const usual = Array.from({ length: 5 }, (_, index) => [`${index}.png`, `plain ${index}`]);
    const place = folder({
      ...Object.fromEntries(usual),
      'odd.jpg': 'as webp',
      'wide.JPG': 'wide',
    });
    const answer = await inventory(place, { folder: '.' });
    expect(answer).toContain('The suffix names another format (1):\n- odd.jpg: WEBP\n');
    expect(answer).toContain(
      '\nFormats: PNG (5), JPEG (1: wide.JPG), WEBP (1: odd.jpg). ' +
        'Sizes as a viewer shows them: 12 × 8 (6), 24 × 8 (1: wide.JPG).',
    );
  });

  test('says which images are stored turned, by name while they are few', async () => {
    const names = ['a.jpg', 'b.jpg', 'c.jpg'];
    const place = folder(Object.fromEntries(names.map((name) => [name, `turned ${name}`])));
    expect(await inventory(place, { folder: '.' })).toContain(
      ' Stored turned: 3 (a.jpg, b.jpg, c.jpg). ',
    );
    writeFileSync(path.join(place, 'd.jpg'), 'turned d');
    expect(await inventory(place, { folder: '.' })).toContain(' Stored turned: 4. ');
  });

  test('tells an empty companion from a missing one, but only one that an image has', async () => {
    const place = folder({
      ...{ 'elm.png': 'a', 'elm.txt': '', 'oak.png': 'b', 'oak.txt': 'x', 'yew.txt': '' },
    });
    const answer = await inventory(place, { folder: '.', companions: ['.txt'], rows: 5 });
    expect(answer).toContain(
      '.txt without an image (1):\n- yew.txt\nEmpty .txt, 0 bytes (1):\n- elm.txt\n',
    );
    expect(rowsOf(answer).map((row) => row.split(',')[8])).toEqual(['empty', 'ok']);
  });

  test('without an image says so, with the number of other files', async () => {
    expect(await inventory(folder(), { folder: '.' })).toBe(
      '.: there is no image.\nOther files: 0.',
    );
    const { worker, batches } = stub();
    const place = folder({ 'cards/a.heic': 'a', 'cards/yew.txt': 'x' });
    expect(await inventory(place, { folder: 'cards/', companions: ['.txt'] }, { worker })).toBe(
      [
        'cards: there is no image.',
        'Other files: 1 (1 .heic).',
        '.txt without an image (1):',
        '- yew.txt',
      ].join('\n'),
    );
    expect(batches).toEqual([]);
  });

  test('is refused when it is missing or a file', async () => {
    const place = folder({ 'a.png': 'a' });
    await expect(inventory(place, { folder: 'gone' })).rejects.toThrow(
      'There is no folder at gone.',
    );
    await expect(inventory(place, { folder: 'a.png' })).rejects.toThrow('a.png is not a folder.');
  });

  test('cuts a long group and names how to get the rest', async () => {
    const names = Array.from({ length: 60 }, (_, index) => `${index + 100}.png`);
    const place = folder(Object.fromEntries(names.map((name) => [name, name])));
    const answer = await inventory(place, { folder: '.', companions: ['.txt'] });
    expect(answer).toContain('Without .txt (60):\n- 100.png');
    expect(answer).toContain(
      '- 149.png\n- and 10 more (`rows` lists every image, or give a subfolder as `folder`)',
    );
    expect(answer).not.toContain('150.png');
  });

  test('says that the walk stopped at its limit of entries', async () => {
    const place = folder({ 'a.png': 'a', 'b/b.png': 'b', 'c/c.png': 'c' });
    const answer = await inventory(place, { folder: '.' }, { entries: 4 });
    expect(answer.split('\n')[0]).toBe(
      'Partial result: the walk reached its limit of entries, so folders are missing; give a ' +
        'subfolder as `folder`. .: 2 images in 2 folders, all examined. 2 readable, 0 not.',
    );
    expect(answer).toContain('No damaged, identical or wrongly named image among those examined.');
  });

  test.skipIf(readsAll)('names a folder that cannot be read and goes on', async () => {
    const place = folder({ 'a.png': 'a', 'shut/b.png': 'b' });
    lock(path.join(place, 'shut'));
    const answer = await inventory(place, { folder: '.' });
    expect(answer).toStartWith(
      'Partial result: 1 folder could not be read. .: 1 image in 1 folder, all examined. 1 readable, 0 not.\n' +
        'Checked: each readable image decoded completely, ',
    );
    expect(answer).toContain('Folders not read (1):\n- shut: EACCES');
    await expect(inventory(place, { folder: 'shut' })).rejects.toThrow(
      'shut cannot be read (EACCES).',
    );
  });

  test.skipIf(onWindows)('follows no link below it, and names each one', async () => {
    const outside = folder({ 'far.png': 'far', 'far.txt': '' });
    const place = folder({ 'cards/north/a.png': 'a', 'cards/b.png': 'b' });
    const cardsAt = path.join(place, 'cards');
    symlinkSync(outside, path.join(cardsAt, 'away'));
    symlinkSync(cardsAt, path.join(cardsAt, 'north/back'));
    symlinkSync(path.join(cardsAt, 'b.png'), path.join(cardsAt, 'north/copy.png'));
    symlinkSync(path.join(outside, 'far.txt'), path.join(cardsAt, 'b.txt'));
    const { worker, batches } = stub();
    const answer = await inventory(place, { folder: 'cards', companions: ['.txt'] }, { worker });
    expect(answer).toContain(
      'Not followed: 4 links (away, b.txt, north/back, north/copy.png). Other files: 0.\nWithout .txt (2):',
    );
    expect(batches).toEqual([['b.png', 'north/a.png']]);
    // > A named file may be a link too. Beside it, only a linked companion is named.
    expect(
      await inventory(cardsAt, { files: ['north/copy.png', 'b.png'], companions: ['.txt'] }),
    ).toContain('Not followed: 1 link (b.txt).');
    // > The named folder itself may be a link.
    symlinkSync(cardsAt, path.join(place, 'linked'));
    expect(await inventory(place, { folder: 'linked' })).toStartWith('linked: 2 images');
  });
});

describe('pairing', () => {
  test('takes the whole stem, and the longest suffix that fits, in any case of letters', async () => {
    const place = folder({
      'elm.v2.png': 'a',
      'elm.v2.Caption.TXT': 'x',
      'yew.png': 'b',
      'yew.txt': 'x',
      'yew.json': '',
    });
    const answer = await inventory(place, {
      folder: '.',
      companions: ['.txt', '.caption.txt', '.json'],
      rows: 5,
    });
    expect(answer).toContain('Without .txt (1):\n- elm.v2.png');
    expect(answer).toContain('Without .caption.txt (1):\n- yew.png');
    expect(answer).not.toContain('without an image');
    expect(rowsOf(answer).map((row) => row.split(',')[8])).toEqual([
      '.txt=missing .caption.txt=ok .json=missing',
      '.txt=ok .caption.txt=missing .json=empty',
    ]);
  });

  test('counts stems that differ only in case apart from missing and orphan', async () => {
    const place = folder({ 'north/Birch.png': 'a', 'north/birch.txt': '' });
    const answer = await inventory(place, { folder: '.', companions: ['.txt'], rows: 1 });
    expect(answer).toContain(
      'Only the case differs between image and .txt (1):\n- north/Birch.png, north/birch.txt',
    );
    expect(answer).not.toContain('Without');
    expect(answer).not.toContain('without an image');
    expect(rowsOf(answer)[0]).toContain(',case,');
  });

  test.skipIf(ignoresCase)('names companions and images that only case tells apart', async () => {
    const place = folder({ 'Elm.png': 'a', 'elm.png': 'b', 'yew.png': 'c', 'yew.txt': '' });
    writeFileSync(path.join(place, 'yew.TXT'), '');
    const answer = await inventory(place, { folder: '.', companions: ['.txt', '.TXT'] });
    expect(answer).toContain('Several .txt for one image (1):\n- yew.png: yew.TXT, yew.txt');
    expect(answer).toContain('Image names that differ only in case (1):\n- Elm.png, elm.png');
    // > Suffixes that differ only in case are one suffix.
    expect(answer.match(/^Without /gm)).toHaveLength(1);
  });
});

describe('files', () => {
  const place = () =>
    folder({
      'north/larch.jpg': 'larch photo',
      'north/larch.png': 'larch',
      'north/larch.txt': 'x',
      'north/yew.txt': '',
      'south/elm.png': 'elm',
      'south/oak.png': 'oak',
      'south/oak.txt': 'x',
    });

  test('are paired beside them, named as given, and without orphans', async () => {
    const files = ['south/oak.png', 'south/elm.png', 'north/larch.jpg', './south/oak.png'];
    const answer = await inventory(place(), { files, companions: ['.txt'] });
    expect(answer).toBe(
      [
        '3 images in 2 folders, all examined. 3 readable, 0 not.',
        CHECKED,
        'Formats: PNG (2), JPEG (1: north/larch.jpg). Sizes as a viewer shows them: all 12 × 8. Modes: all RGB.',
        'With `files`, no .txt without an image is looked for.',
        'Without .txt (1):',
        '- south/elm.png',
        'Several images for one .txt (1):',
        '- north/larch.txt: north/larch.jpg, north/larch.png',
        HINT,
      ].join('\n'),
    );
  });

  test('without a suffix pair by their whole name', async () => {
    const at = folder({ elm: 'a', oak: 'b', 'elm.txt': 'x' });
    const answer = await inventory(at, { files: ['elm', 'oak'], companions: ['.txt'], rows: 2 });
    expect(answer).toContain('Without .txt (1):\n- oak\n');
    expect(rowsOf(answer).map((row) => row.split(',')[8])).toEqual(['ok', 'missing']);
  });

  test('that are missing are unreadable, and do not stop the call', async () => {
    const answer = await inventory(place(), {
      files: ['south/oak.png', 'gone/a.png', 'south/b.png', 'south'],
      companions: ['.txt'],
    });
    expect(answer).toContain('4 images in 3 folders, all examined. 1 readable, 3 not.');
    expect(answer).toContain(
      'Damaged or unreadable (3):\n- gone/a.png: It cannot be read (ENOENT).\n' +
        '- south: It is not a regular file.\n- south/b.png: It cannot be read (ENOENT).',
    );
    expect(answer).not.toContain('Folders not read');
    expect(answer).not.toContain('Without');
  });

  test('are one file in two spellings of a path, also in case where the system ignores it', async () => {
    const at = folder({ 'Elm.png': 'a', 'oak.png': 'b' });
    const answer = await inventory(at, { files: ['./Elm.png', 'oak.png', 'Elm.png', 'elm.png'] });
    expect(answer).toStartWith(
      ignoresCase
        ? '2 images in 1 folder, all examined. 2 readable, 0 not.'
        : '3 images in 1 folder, all examined. 2 readable, 1 not.',
    );
    expect(answer).not.toContain('Byte-identical');
  });

  test('take no companion, and no option of a folder', async () => {
    const at = place();
    await expect(inventory(at, { files: ['south/oak.txt'], companions: ['.txt'] })).rejects.toThrow(
      'south/oak.txt has a companion suffix.',
    );
    for (const bad of [{ recursive: true }, { exclude: ['a'] }])
      await expect(inventory(at, { files: ['south/oak.png'], ...bad })).rejects.toThrow(
        'Give recursive and exclude only together with folder.',
      );
  });
});

describe('the rows', () => {
  const place = () =>
    folder({
      'a.png': 'a',
      'b, or so.png': 'broken b',
      'c.png': 'deep c',
      'd/e.png': 'e',
      'd/e.txt': 'x',
    });
  const first = {
    'a.png': `a.png,PNG,12,8,RGB,1,1,${hashOf('a')},missing,`,
    'b, or so.png': `"b, or so.png",,,,,,8,${hashOf('broken b')},missing,The file is not a readable image.`,
    'c.png': `c.png,,,,,,6,${hashOf('deep c')},missing,"Not decoded: Not ""8-bit"", sorry."`,
    'd/e.png': `d/e.png,PNG,12,8,RGB,1,1,${hashOf('e')},ok,`,
  };
  const all = Object.values(first);

  test('come with the findings on the first page, which names the next one', async () => {
    const answer = await inventory(place(), { folder: '.', companions: ['.txt'], rows: 2 });
    expect(answer).toStartWith(
      '.: 4 images in 2 folders, all examined. 2 readable, 1 not, 1 not decoded.',
    );
    expect(answer).toContain('Not decoded (1):\n- c.png: Not "8-bit", sorry.');
    expect(answer).toEndWith(
      [
        HEADER,
        all[0],
        all[1],
        '2 more rows. For the next page, call again with `after: "b, or so.png"`.',
      ].join('\n'),
    );
    expect(answer).not.toContain('rows: 50');
  });

  test('of all pages give every image once, and a later page reads only its own', async () => {
    const at = place();
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const { worker, batches } = stub();
      const page = await inventory(
        at,
        { folder: '.', companions: ['.txt'], rows: 1, after },
        { worker },
      );
      if (after !== undefined) {
        expect(page).toStartWith(`${HEADER}\n`);
        expect(batches.flat()).toHaveLength(1);
      }
      seen.push(...rowsOf(page));
      after = nextOf(page);
    } while (after !== undefined);
    expect(seen).toEqual(all);
  });

  test('follow an `after` that is no image by its order', async () => {
    const at = place();
    const page = await inventory(at, { folder: '.', rows: 9, after: 'bb.png' });
    expect(rowsOf(page).map((row) => row.split(',')[0])).toEqual(['c.png', 'd/e.png']);
    expect(await inventory(at, { folder: '.', rows: 9, after: 'z' })).toBe(HEADER);
  });

  test('are ordered by code units', async () => {
    const at = folder({
      'b.png': '1',
      'B.png': '2',
      'a-b/x.png': '3',
      'a/x.png': '4',
      'ä.png': '5',
    });
    const page = await inventory(at, { folder: '.', rows: 9 });
    expect(rowsOf(page).map((row) => row.split(',')[0])).toEqual([
      ...(ignoresCase
        ? ['a-b/x.png', 'a/x.png', 'b.png']
        : ['B.png', 'a-b/x.png', 'a/x.png', 'b.png']),
      'ä.png',
    ]);
  });

  test('are refused behind `after` without `rows`', async () => {
    await expect(inventory(place(), { folder: '.', after: 'a.png' })).rejects.toThrow(
      'Give after only together with rows above 0.',
    );
  });
});

describe('the batches', () => {
  const names = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png', 'h.png'];
  const place = () => folder(Object.fromEntries(names.map((name) => [name, `picture ${name}`])));

  test('send again what a shorter answer left out', async () => {
    const { worker, batches } = stub({ most: 2 });
    const answer = await inventory(place(), { folder: '.', rows: 8 }, { worker });
    expect(answer).toContain('8 images in 1 folder, all examined. 8 readable, 0 not.');
    expect(batches[0]).toEqual(names);
    expect(batches[1]).toEqual(['c.png', 'd.png']);
    expect(batches.length).toBeLessThan(7);
    expect(rowsOf(answer).map((row) => row.split(',')[7])).toEqual(
      names.map((name) => hashOf(`picture ${name}`)),
    );
  });

  test('stay within the bytes of one request and 500 images', async () => {
    const small = stub();
    await inventory(place(), { folder: '.' }, { worker: small.worker, limits: { call: 40 } });
    expect(small.batches.map((batch) => batch.length)).toEqual([3, 3, 2]);
    const many = Array.from({ length: 501 }, (_, index) => [`${index}.png`, `${index}`]);
    const { worker, batches } = stub();
    await inventory(folder(Object.fromEntries(many)), { folder: '.' }, { worker });
    expect(batches.map((batch) => batch.length)).toEqual([500, 1]);
  });

  test('are halved when refused, down to the image that fails alone', async () => {
    const { worker, batches } = stub({
      refuses: (images) => images.some(({ name }) => name === 'e.png'),
    });
    const answer = await inventory(place(), { folder: '.', rows: 8 }, { worker });
    expect(answer).toContain(
      '8 images in 1 folder, 7 examined. 7 readable, 0 not, 1 not examined.',
    );
    expect(answer).toContain(`Not examined (1):\n- e.png: ${NO_ANSWER}`);
    expect(batches.map((batch) => batch.length).slice(0, 3)).toEqual([8, 4, 4]);
    expect(batches).toContainEqual(['e.png']);
    expect(rowsOf(answer)[4]).toBe(
      `e.png,,,,,,13,${hashOf('picture e.png')},,Not examined: ${NO_ANSWER}`,
    );
    expect(rowsOf(answer)[7]).toStartWith('h.png,PNG,');
  });

  test('pass the refusal on when no image ever gets an answer', async () => {
    const { worker, batches } = stub({ refuses: () => true });
    await expect(inventory(place(), { folder: '.' }, { worker })).rejects.toThrow(NO_ANSWER);
    expect(batches.length).toBeLessThan(10);
  });

  test('pass on a refusal that comes before the images are read', async () => {
    let calls = 0;
    const busy: Pick<ImageWorker, 'run'> = {
      run: async () => {
        calls++;
        throw new Refusal('The image tools are busy with other images. Try again.');
      },
    };
    await expect(inventory(place(), { folder: '.' }, { worker: busy })).rejects.toThrow('busy');
    expect(calls).toBe(1);
  });

  test('pass on an abort', async () => {
    const stop = new AbortController();
    let calls = 0;
    const worker: Pick<ImageWorker, 'run'> = {
      run: async (_operation, _options, read) => {
        calls++;
        await read();
        stop.abort(new Error('Stopped by the user.'));
        throw new Refusal(NO_ANSWER);
      },
    };
    const tool = createImageInventoryTool({ worker });
    await expect(
      tool.invoke({ folder: '.' }, { workspace: place(), signal: stop.signal }),
    ).rejects.toThrow(NO_ANSWER);
    expect(calls).toBe(1);
  });

  test.each([
    ['images', { images: 5 }],
    ['bytes', { total: 70 }],
  ])('end a call at its limit of %s, and say so first', async (_name, limits) => {
    const at = place();
    const { worker, batches } = stub();
    const answer = await inventory(at, { folder: '.', companions: ['.txt'] }, { worker, limits });
    expect(answer.split('\n')[0]).toBe(
      'Partial result: 3 images are not examined, from f.png on. ' +
        '.: 8 images in 1 folder, 5 examined. 5 readable, 0 not.',
    );
    expect(batches.flat()).toEqual(names.slice(0, 5));
    // > The names are all paired, and the rows go on behind the limit.
    expect(answer).toContain('Without .txt (8):');
    const page = await inventory(at, { folder: '.', rows: 8 }, { limits });
    expect(nextOf(page)).toBe('e.png');
    const rest = await inventory(at, { folder: '.', rows: 8, after: 'e.png' }, { limits });
    expect(rowsOf(rest).map((row) => row.split(',')[0])).toEqual(names.slice(5));
  });

  test('leave out a file above the limit per file', async () => {
    const at = folder({ 'a.png': 'a', 'big.png': 'x'.repeat(1_001) });
    const { worker, batches } = stub();
    const answer = await inventory(at, { folder: '.' }, { worker });
    expect(answer).toContain(
      '2 images in 1 folder, 1 examined. 1 readable, 0 not, 1 not examined.',
    );
    expect(answer).toContain('- big.png: It has 1,001 bytes, above ');
    expect(batches).toEqual([['a.png']]);
  });

  test('report a file that vanishes on the way', async () => {
    const at = place();
    const { worker } = stub({ after: () => rmSync(path.join(at, 'h.png'), { force: true }) });
    const answer = await inventory(at, { folder: '.' }, { worker, limits: { call: 1 } });
    expect(answer).toContain('8 images in 1 folder, all examined. 7 readable, 1 not.');
    expect(answer).toContain('- h.png: It cannot be read (ENOENT).');
  });

  test.skipIf(readsAll)('report a file without permission, also as the only one', async () => {
    const at = folder({ 'a.png': 'a' });
    lock(path.join(at, 'a.png'));
    const { worker, batches } = stub();
    const answer = await inventory(at, { folder: '.' }, { worker });
    expect(answer).toContain('0 readable, 1 not.');
    expect(answer).toContain('- a.png: It cannot be read (EACCES).');
    expect(batches).toEqual([]);
  });
});

test('refuses inputs that do not fit', async () => {
  const at = folder();
  for (const [bad, message] of [
    [{}, 'Give exactly one of folder and files.'],
    [{ folder: '.', files: ['a.png'] }, 'Give exactly one of folder and files.'],
    [{ folder: '.', exclude: ['a/b'] }, 'no path: a/b'],
    [{ folder: '.', exclude: ['a\\b'] }, 'no path'],
  ] as const)
    await expect(inventory(at, bad)).rejects.toThrow(message);
  for (const bad of [
    { files: [] },
    { files: Array.from({ length: 501 }, () => 'a.png') },
    { folder: '.', companions: ['txt'] },
    { folder: '.', companions: ['.a/b'] },
    { folder: '.', rows: 201 },
    { folder: '.', size: 3 },
  ])
    await expect(inventory(at, bad)).rejects.toThrow();
});

test('the description stays below what Claude Code keeps', () => {
  const tool = createImageInventoryTool({ worker: stub().worker });
  expect(tool.name).toBe('image_inventory');
  expect(tool.description.length).toBeLessThan(2_048);
  expect(tool.description).toContain('decodes every image completely');
  expect(tool.readOnly).toBe(true);
});

/** A gray PNG with real checksums, of 8 or 16 bits. */
function png(width: number, height: number, bits: 8 | 16 = 8): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = bits;
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: (width * bits) / 8 }, (_, x) => (7 * x + y) % 256)]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

withWorker('the real worker', () => {
  test('finds cut, foreign, deep and copied images', async () => {
    const whole = png(40, 30);
    const at = folder({
      'cards/a.png': whole,
      'cards/copy.png': whole,
      'cards/cut.png': whole.subarray(0, Math.floor(whole.length * 0.6)),
      'cards/deep.png': png(6, 4, 16),
      'cards/page.png': '<!doctype html><title>404</title>',
    });
    const worker = createImageWorker({ environment: { interpreter: async () => python } });
    const tool = createImageInventoryTool({ worker });
    const answer = (await tool.invoke(
      { folder: 'cards', rows: 1 },
      { workspace: at, signal },
    )) as string;
    expect(answer).toStartWith(
      'cards: 5 images in 1 folder, all examined. 2 readable, 2 not, 1 not decoded.',
    );
    expect(answer).toContain(
      'Damaged or unreadable (2):\n- cut.png: The file is not a readable image.\n' +
        '- page.png: The file is not a readable image.',
    );
    expect(answer).toContain('Not decoded (1):\n- deep.png: 16-bit');
    expect(answer).toContain('Byte-identical (1 group, 2 images):\n- a.png, copy.png');
    expect(rowsOf(answer)[0]).toBe(`a.png,PNG,40,30,L,1,${whole.length},${hashOf(whole)},,`);
  });
});
