import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { createImageCompareSetTool } from '../src/images/compare.js';
import { createImageWorker, type ImageWorker } from '../src/images/worker.js';
import { ImageAnswer, Refusal, type Tool } from '../src/tools/tool.js';

// > The last tests run the real Python worker, with the environment of `just check-python`.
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
// > Windows and macOS cannot hold two names that differ only in case.
const ignoresCase = onWindows || process.platform === 'darwin';

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

type Contents = Record<string, string | Buffer>;

/** A workspace with the files. Node resolves links, and macOS reaches its temp folder through one. */
function workspaceWith(files: Contents): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-compare-set-')));
  places.push(place);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), content);
  }
  return place;
}

/** Files whose content is their own path, so that a test sees which one was sent. */
const named = (...names: string[]): Contents =>
  Object.fromEntries(names.map((name) => [name, name]));

type Cell = number | string;
interface Sent {
  label: string;
  left: string;
  right: string;
}

/** A worker that draws nothing and records what stands in each cell: a file or a placeholder. */
function recorder(problems: Record<string, string> = {}) {
  const pages: Sent[][] = [];
  const worker = {
    async run(operation: string, options: object, read: () => Promise<{ bytes: Buffer }[]>) {
      expect(operation).toBe('compare');
      const images = (await read()).map(({ bytes }) => bytes.toString());
      const { rows } = options as { rows: { label: string; left: Cell; right: Cell }[] };
      const say = (cell: Cell) => (typeof cell === 'number' ? images[cell]! : `(${cell})`);
      pages.push(
        rows.map(({ label, left, right }) => ({ label, left: say(left), right: say(right) })),
      );
      const bad = images.flatMap((name, image) =>
        problems[name] ? [{ image, problem: problems[name] }] : [],
      );
      const facts = { format: 'PNG', mode: 'RGB', frames: 1, oriented: false, size: [40, 30] };
      const inputs = images.map((name) => (problems[name] ? null : facts));
      const place = (cell: Cell) => ({
        box: [0, 0, 20, 15],
        shown: typeof cell === 'number' && inputs[cell] ? [0, 0, 20, 15] : null,
      });
      const drawn = rows.map(({ left, right }) => ({ left: place(left), right: place(right) }));
      const result = { size: [10, 10], columns: 1, rows: drawn, inputs, problems: bad };
      return { result, images: [{ mimeType: 'image/png', bytes: Buffer.from('sheet') }] };
    },
  } as unknown as ImageWorker;
  return { worker, pages };
}

const signal = new AbortController().signal;

function setup(
  files: Contents,
  options: Partial<Parameters<typeof createImageCompareSetTool>[0]> = {},
) {
  const workspace = workspaceWith(files);
  const { worker, pages } = recorder();
  const tool = createImageCompareSetTool({ worker, ...options });
  const at = (...parts: string[]) => path.join(workspace, ...parts);
  const call = async (args: object = {}, using: Tool = tool, abort = signal): Promise<string> => {
    const input = 'list' in args ? { pairs: args.list } : { left: 'old', right: 'new', ...args };
    const answer = await using.invoke(input, { workspace, signal: abort });
    return answer instanceof ImageAnswer ? answer.text : String(answer);
  };
  return { workspace, at, call, pages };
}

async function refusal(answer: Promise<string>): Promise<string> {
  const error = await answer.then(
    (text) => new Error(`Not refused: ${text}`),
    (reason: Error) => reason,
  );
  expect(error).toBeInstanceOf(Refusal);
  return error.message;
}

const cursorsOf = (text: string) => text.match(/\b\d+-\d+-[0-9a-f]{12}\b/g) ?? [];
const number = (value: number) => String(value).padStart(2, '0');
/** 26 numbered cards on both sides, without the left 17 and the right 04. */
const cards = (content: (name: string) => string | Buffer): Contents =>
  Object.fromEntries(
    Array.from({ length: 26 }, (_, index) => number(index + 1)).flatMap((card) => [
      ...(card === '17' ? [] : [[`old/${card}.png`, content(`old/${card}.png`)]]),
      ...(card === '04' ? [] : [[`new/${card}.png`, content(`new/${card}.png`)]]),
    ]),
  );

describe('the pages', () => {
  test('hold every card once, each beside its own other version', async () => {
    const { call, pages } = setup(cards((name) => name));
    const first = await call();
    expect(first.split('\n').slice(0, 3)).toEqual([
      '26 rows, one for each name. Matched: 24. Only in old: 1 (04.png). Only in new: 1 (17.png).',
      'This page shows rows 1 to 8 of 26, old at the left and new at the right of each pair:',
      '1. 01.png: 40 × 30',
    ]);
    expect(first).toContain('\n4. 04.png: 40 × 30 | missing\n5. 05.png: 40 × 30\n');
    const cursors = cursorsOf(first);
    expect(cursors.map((cursor) => cursor.split('-')[0])).toEqual(['9', '17', '25']);
    const later = await Promise.all(cursors.map((cursor) => call({ cursor })));
    expect(later[1]).toStartWith('This page shows rows 17 to 24 of 26,');
    expect(later[1]).toContain('\n17. 17.png: missing | 40 × 30\n');
    expect(later[2]).toEndWith('This is the last page.');

    const rows = [...pages]
      .flat()
      .sort((a, b) => Number.parseInt(a.label) - Number.parseInt(b.label));
    expect(pages.map((page) => page.length).sort()).toEqual([2, 8, 8, 8]);
    expect(rows).toEqual(
      Array.from({ length: 26 }, (_, index) => {
        const card = `${number(index + 1)}.png`;
        return {
          label: `${index + 1}. ${card}`,
          left: card === '17.png' ? '(missing)' : `old/${card}`,
          right: card === '04.png' ? '(missing)' : `new/${card}`,
        };
      }),
    );
  });

  test('keep the size of the first one, so that no row is skipped', async () => {
    const { call, pages } = setup(cards((name) => name));
    const [cursor] = cursorsOf(await call({ pageSize: 3 }));
    for (const pageSize of [undefined, 12]) {
      const next = await call({ pageSize, cursor });
      expect(next).toContain('rows 4 to 6 of 26');
      expect(next).toMatch(/Next cursor: 7-3-[0-9a-f]{12}$/);
    }
    expect(await refusal(call({ cursor: cursor!.replace('-3-', '-13-') }))).toContain('changed');
    expect(pages[1]!.map(({ left }) => left).slice(0, 2)).toEqual(['old/04.png', 'old/05.png']);
  });

  test('refuse a cursor after any image, name or input has changed', async () => {
    const { at, call } = setup(cards((name) => name));
    const stale = async (args: object = {}) => refusal(call({ cursor, ...args }));
    let [cursor] = cursorsOf(await call());
    expect(await call({ cursor })).toContain('rows 9 to 16');
    utimesSync(at('new/26.png'), new Date(), new Date(Date.now() + 60_000));
    expect(await stale()).toContain('have changed since the answer with this cursor');
    [cursor] = cursorsOf(await call());
    writeFileSync(at('new/00.png'), 'one more');
    expect(await stale()).toContain('Call again without `cursor`');
    [cursor] = cursorsOf(await call());
    expect(await stale({ pairs: [{ left: '01.png', right: '02.png' }] })).toContain('changed');
    expect(await stale({ cursor: cursor!.replace(/^\d+/, '900') })).toContain('changed');
  });

  test('are refused when an image changes while the call waits for its turn', async () => {
    const { at, call } = setup(named('old/a.png', 'new/a.png'));
    const { worker } = recorder();
    const slow = {
      run: (...args: Parameters<ImageWorker['run']>) => {
        writeFileSync(at('new/a.png'), 'another picture');
        return worker.run(...args);
      },
    } as unknown as ImageWorker;
    expect(await refusal(call({}, createImageCompareSetTool({ worker: slow })))).toContain(
      'changed before it was read',
    );
  });

  test('keep the end of a very long name in the picture', async () => {
    const { call, pages } = setup(named('a.png'));
    await call({ list: [{ left: `${'./'.repeat(200)}a.png` }] });
    const { label } = pages[0]![0]!;
    expect(label.length).toBeLessThanOrEqual(300);
    expect(label).toEndWith('/a.png');
  });

  test('say on one page that no other follows', async () => {
    const { call } = setup(named('old/a.png', 'new/a.png'));
    expect(await call()).toBe(
      [
        '1 row, one for each name. Matched: 1. Only in old: 0. Only in new: 0.',
        'This page shows the only row, old at the left and new at the right of each pair:',
        '1. a.png: 40 × 30',
        'Drawn at 50 % of the original size.',
        'This is the last page.',
      ].join('\n'),
    );
  });
});

describe('the pairs', () => {
  const rowsOf = async (files: Contents, args: object = {}) => {
    const { call, pages } = setup(files);
    const text = await call(args);
    return { text, rows: pages.flat().map(({ label, left, right }) => [label, left, right]) };
  };

  test('need the same path, not only the same file name', async () => {
    const { rows } = await rowsOf(
      named('old/sea/a.png', 'old/a.png', 'new/sea/a.png', 'new/sun/a.png'),
    );
    expect(rows).toEqual([
      ['1. a.png', 'old/a.png', '(missing)'],
      ['2. sea/a.png', 'old/sea/a.png', 'new/sea/a.png'],
      ['3. sun/a.png', '(missing)', 'new/sun/a.png'],
    ]);
  });

  test('may differ in suffix and case, once the equal paths are paired', async () => {
    const files = named('old/a.png', 'old/B.png', 'old/c.png', 'new/a.webp', 'new/b.PNG');
    const { rows } = await rowsOf({ ...files, ...named('new/c.png', 'new/c.jpg') });
    expect(rows).toEqual([
      ['1. B.png | b.PNG', 'old/B.png', 'new/b.PNG'],
      ['2. a.png | a.webp', 'old/a.png', 'new/a.webp'],
      ['3. c.jpg', '(missing)', 'new/c.jpg'],
      ['4. c.png', 'old/c.png', 'new/c.png'],
    ]);
  });

  test('stay open where several files share a name', async () => {
    const { rows, text } = await rowsOf(named('old/a.png', 'new/a.jpg', 'new/a.webp'));
    expect(rows).toEqual([['1. a.png | a.jpg', 'old/a.png', '(2 files)']]);
    expect(text).toContain('Matched: 0.');
    expect(text).toContain('Unclear, several files of one name: 1 (a.png | a.jpg).');
    expect(text).toContain('1. a.png | a.jpg: 40 × 30 | unclear, a.jpg or a.webp');
  });

  test('join the two ways to store an accented name', async () => {
    const { rows } = await rowsOf(named('old/f\u00eate.png', 'new/fe\u0302te.png'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.slice(1)).toEqual(['old/f\u00eate.png', 'new/fe\u0302te.png']);
  });

  test('can be named for images with other names, and then take part in no other row', async () => {
    const files = named('old/a.png', 'old/b.png', 'new/b.png', 'new/z.png');
    const pairs = [{ left: 'a.png', right: './z.png' }];
    expect((await rowsOf(files, { pairs })).rows).toEqual([
      ['1. a.png | z.png', 'old/a.png', 'new/z.png'],
      ['2. b.png', 'old/b.png', 'new/b.png'],
    ]);
    const keyed = [{ left: 'a.png', right: 'b.png', key: 'the <best> & "last"' }];
    expect((await rowsOf(files, { pairs: keyed })).rows).toEqual([
      ['1. b.png', 'old/b.png', '(missing)'],
      ['2. the <best> & "last"', 'old/a.png', 'new/b.png'],
      ['3. z.png', '(missing)', 'new/z.png'],
    ]);
  });

  test('can be a list without folders, in its own order', async () => {
    const pairs = [
      { left: 'x/b.png', right: 'y/a.png', key: 'second' },
      { right: 'y/a.png', key: 'only right' },
    ];
    const { rows, text } = await rowsOf(named('x/b.png', 'y/a.png', 'y/other.png'), {
      list: pairs,
    });
    expect(rows).toEqual([
      ['1. second', 'x/b.png', 'y/a.png'],
      ['2. only right', '(missing)', 'y/a.png'],
    ]);
    expect(text).toStartWith(
      '2 rows, one for each name. Matched: 1. Only in left: 0. Only in right: 1',
    );
  });

  test('refuse a name of two rows, a file in two pairs, and a file outside the folders', async () => {
    const files = named('old/a.png', 'old/b.png', 'new/a.png', 'new/b.png', 'secret.png');
    const { call } = setup(files);
    const refused = (...pairs: object[]) => refusal(call({ pairs }));
    const [a, b] = [
      { left: 'a.png', right: 'b.png' },
      { left: 'b.png', right: 'a.png' },
    ];
    expect(await refused({ ...a, key: 'x' }, { ...b, key: 'x' })).toContain(
      'Two rows would be named x.',
    );
    expect(await refused({ left: 'a.png', key: 'b.png' })).toContain(
      'Two rows would be named b.png.',
    );
    expect(await refused(a, { left: 'a.png', right: 'a.png' })).toBe(
      'a.png is in two pairs. Name each image of a side once.',
    );
    for (const left of ['../secret.png', 'missing.png', path.resolve('/secret.png')])
      expect(await refused({ left })).toContain(`The left folder has no image ${left}.`);
    expect(await refusal(call({ pairs: [{ left: 'gone.png' }] }))).toContain('has no image');
  });
});

describe('the folders', () => {
  test('may hold a name with a line break, which cannot pass for another pair', async () => {
    if (onWindows) return; // < Its file names have no line breaks.
    const { call } = setup(named('old/a\n9. b.png', 'new/c.png'));
    const text = await call();
    expect(text).toContain('Only in old: 1 (a\\u000a9. b.png).');
    expect(text).toContain(
      '\n1. a\\u000a9. b.png: 40 × 30 | missing\n2. c.png: missing | 40 × 30\n',
    );
  });

  test('are walked without following a link, and other files do not count', async () => {
    const { at, call, pages } = setup(
      named('old/a.png', 'old/a.txt', 'new/a.png', 'private/b.png'),
    );
    if (onWindows) return; // < Links need rights there.
    symlinkSync(at('private'), at('old/linked'));
    symlinkSync(at('private/b.png'), at('new/b.png'));
    const text = await call();
    expect(text).toContain(
      'Links in old, not followed: linked.\nLinks in new, not followed: b.png.',
    );
    expect(pages.flat()).toHaveLength(1);
  });

  test('may lie inside each other, and then no image counts twice', async () => {
    const { call, pages } = setup(named('set/a.png', 'set/v2/a.png', 'set/v2/b.png'));
    const text = await call({ left: 'set', right: 'set/v2' });
    expect(text).toContain('set/v2 lies in set and is left out there.');
    expect(pages.flat().map(({ left, right }) => [left, right])).toEqual([
      ['set/a.png', 'set/v2/a.png'],
      ['(missing)', 'set/v2/b.png'],
    ]);
  });

  test('are recognized behind a link, so that no image is its own partner', async () => {
    const { at, call, pages } = setup(named('set/a.png', 'set/v2/a.png', 'set/v2/b.png'));
    if (onWindows) return; // < Links need rights there.
    symlinkSync(at('set'), at('same'));
    symlinkSync(at('set/v2'), at('second'));
    expect(await refusal(call({ left: 'set', right: 'same' }))).toContain('are the same folder');
    expect(await call({ left: 'set', right: 'second' })).toContain('second lies in set');
    expect(pages.flat().map(({ left, right }) => [left, right])).toEqual([
      ['set/a.png', 'set/v2/a.png'],
      ['(missing)', 'set/v2/b.png'],
    ]);
  });

  test('without an image still say what was not followed', async () => {
    const { at, call } = setup(named('old/a.txt', 'new/a.txt', 'private/b.png'));
    if (onWindows) return; // < Links need rights there.
    symlinkSync(at('private'), at('old/linked'));
    expect(await call()).toBe(
      'There are no images in old and new.\nLinks in old, not followed: linked.',
    );
  });

  test('must be two, must exist and must hold images', async () => {
    const { call } = setup({ ...named('old/a.png', 'new/a.txt'), 'empty/a.txt': '' });
    expect(await refusal(call({ right: './old/' }))).toContain('are the same folder');
    expect(await refusal(call({ right: 'gone' }))).toBe('There is no folder at gone.');
    expect(await refusal(call({ right: undefined }))).toBe('Give both folders, left and right.');
    expect(await refusal(call({ left: undefined, right: undefined }))).toContain(
      'or pairs of images',
    );
    expect(await call({ left: 'empty' })).toBe('There are no images in empty and new.');
    expect(await call()).toContain('Only in old: 1 (a.png).');
  });

  test('are refused above the limits, never cut short', async () => {
    const files = named('old/a.png', 'old/b.png', 'new/a.png', 'new/c.png');
    expect(await refusal(setup(files, { most: 2 }).call())).toContain(
      '3 rows, above the limit of 2.',
    );
    const deep = { ...files, ...named('old/deep/a.png') };
    expect(await refusal(setup(deep, { entries: 2 }).call())).toContain(
      'old has more than 2 entries.',
    );
  });
});

describe('an image that cannot be shown', () => {
  test('keeps its place, and the text says why', async () => {
    const files = named('old/a.png', 'old/b.png', 'new/a.png', 'new/b.png');
    const { worker } = recorder({ 'old/b.png': 'The file is not a readable image.' });
    const { call } = setup(files, { worker });
    expect(await call()).toContain(
      '\n2. b.png: not shown. The file is not a readable image. | 40 × 30\nNot shown on this page: 1 image.\n',
    );
  });

  test('is not sent when it is too large, and a page that is too large names a smaller one', async () => {
    const files = {
      'old/a.png': 'x'.repeat(30),
      'new/a.png': 'y',
      'old/b.png': 'z',
      'new/b.png': 'z',
    };
    const { call, pages } = setup(files, { limits: { file: 20, call: 100 } });
    expect(await call()).toContain('1. a.png: not shown. It has 30 bytes, above');
    expect(pages[0]![0]).toEqual({ label: '1. a.png', left: '(too large)', right: 'y' });
    const small = setup(files, { limits: { file: 40, call: 32 } });
    expect(await refusal(small.call())).toContain('Call again with `pageSize: 1`.');
    expect(await small.call({ pageSize: 1 })).toContain('rows 1 to 1 of 2');
  });

  test('on a later page that is too large names a cursor for fewer rows', async () => {
    const large = 'x'.repeat(20);
    const { call } = setup(
      { 'old/a.png': 'a', 'old/b.png': 'b', 'old/c.png': large, 'new/d.png': large },
      { limits: { file: 40, call: 32 } },
    );
    const [cursor] = cursorsOf(await call({ pageSize: 2 }));
    const message = await refusal(call({ cursor }));
    const [fewer] = cursorsOf(message);
    expect(message).toContain(`Call again with \`cursor: ${fewer}\`.`);
    expect(fewer).toStartWith('3-1-');
    expect(await call({ cursor: fewer })).toContain('rows 3 to 3 of 4');
  });

  test('is named when both files of a pair are the same', async () => {
    const { call } = setup({ 'old/a.png': 'same', 'new/a.png': 'same' });
    expect(await call()).toContain('1. a.png: 40 × 30, the same file on both sides');
  });
});

test('A call can be stopped, and a missing file of a list is refused', async () => {
  const { call } = setup(named('a.png'));
  const pairs = [{ left: 'a.png', right: 'gone.png' }];
  expect(await refusal(call({ list: pairs }))).toBe('There is no file at gone.png.');
  const stopped = AbortSignal.abort(new Error('stopped'));
  await expect(call({ list: [{ left: 'a.png' }] }, undefined, stopped)).rejects.toThrow('stopped');
});

function png(width: number, height: number, [red, green, blue]: number[]): Buffer {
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
  header.set([8, 2], 8);
  const row = Buffer.from([
    0,
    ...Array.from({ length: width }, () => [red!, green!, blue!]).flat(),
  ]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

withWorker('the real worker', () => {
  const tool = createImageCompareSetTool({
    worker: createImageWorker({ environment: { interpreter: async () => python } }),
  });

  test('draws every page as one PNG within the size that an answer may have', async () => {
    const color = (name: string) => [name.startsWith('old') ? 200 : 40, name.charCodeAt(5) * 3, 90];
    const { call, workspace } = setup(cards((name) => png(64, 48, color(name))));
    const first = await call({}, tool);
    const args = { left: 'old', right: 'new' };
    for (const cursor of [undefined, ...cursorsOf(first)]) {
      const answer = await tool.invoke({ ...args, cursor }, { workspace, signal });
      expect(answer).toBeInstanceOf(ImageAnswer);
      const { images } = answer as ImageAnswer;
      expect(images).toHaveLength(1);
      const data = Buffer.from(images[0]!.data);
      expect(data.toString('latin1', 1, 4)).toBe('PNG');
      expect(Math.max(data.readUInt32BE(16), data.readUInt32BE(20))).toBeLessThanOrEqual(1_568);
    }
  });

  test('keeps the row of a damaged image, and shows different sizes and odd names', async () => {
    const names = ignoresCase ? ['a.png', 'b.png'] : ['<b>&amp;.png', 'b.png'];
    const { call } = setup({
      [`old/${names[0]}`]: png(40, 90, [9, 9, 9]),
      [`new/${names[0]}`]: png(90, 40, [9, 9, 9]),
      'old/b.png': 'no image',
      'new/b.png': png(5, 5, [1, 2, 3]),
    });
    const text = await call({}, tool);
    expect(text).toContain(`1. ${names[0]}: 40 × 90 | 90 × 40`);
    expect(text).toContain('2. b.png: not shown. The file is not a readable image. | 5 × 5');
    // > A small image is enlarged to four times its size at most.
    expect(text).toMatch(/\nDrawn at 400 % of the original size\./);
  });
});
