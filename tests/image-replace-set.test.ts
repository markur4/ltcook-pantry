import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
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
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { writeNewFolder, type NewFile } from '../src/images/new-folder.js';
import { createImageReplaceSetTool } from '../src/images/replace-set.js';
import { Refusal, type Tool } from '../src/tools/tool.js';

const places: string[] = [];
afterAll(() => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A folder for one test. Node resolves links, and macOS reaches its temp folder through one. */
function folder(): string {
  const place = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-image-replace-set-')));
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

/** A real RGB PNG of one color. A note is text metadata, which changes no pixel. */
function png(shade: number, note?: string) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const row = [0, shade, shade, shade, shade, shade, shade];
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(note === undefined ? [] : [chunk('tEXt', Buffer.from(`Comment\0${note}`, 'latin1'))]),
    chunk('IDAT', deflateSync(Buffer.from([...row, ...row]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const signal = new AbortController().signal;
const tool = createImageReplaceSetTool();

const DECK = {
  'north/a.png': png(10),
  'south/a.png': png(20),
  'b.png': png(30),
  'c.png': png(40),
};
const PROOFS = { 'green.png': png(50), 'blue.png': png(60) };

const rowsOf = (files: Record<string, Buffer | string>) =>
  Object.entries(files).map(([name, bytes]) => ({ name, sha256: sha256(bytes) }));

const green = {
  name: 'south/a.png',
  file: 'proofs/green.png',
  sha256: sha256(PROOFS['green.png']),
};

/** Writes the base folder and the proofs into a new workspace. */
function setup(
  deck: Record<string, Buffer | string> = DECK,
  proofs: Record<string, Buffer | string> = PROOFS,
) {
  const workspace = folder();
  const at = (...parts: string[]) => path.join(workspace, ...parts);
  for (const [root, files] of Object.entries({ deck, proofs }))
    for (const [name, bytes] of Object.entries(files)) {
      mkdirSync(path.dirname(at(root, name)), { recursive: true });
      writeFileSync(at(root, name), bytes);
    }
  const args = {
    base: 'deck',
    expected: rowsOf(deck) as object[] | string,
    replacements: [green],
    output: 'out/deck',
  };
  const call = (more: object = {}, using: Tool = tool, abort = signal) =>
    using.invoke({ ...args, ...more }, { workspace, signal: abort }) as Promise<string>;
  /** Every entry of the workspace, and the content of each file. */
  const state = () =>
    Object.fromEntries(
      (readdirSync(workspace, { recursive: true }) as string[])
        .sort()
        .map((name) => [
          name.replaceAll('\\', '/'),
          statSync(at(name), { throwIfNoEntry: false })?.isFile()
            ? sha256(readFileSync(at(name)))
            : '',
        ]),
    );
  const manifest = (output = 'out/deck') =>
    JSON.parse(readFileSync(at(output, 'manifest.json'), 'utf8'));
  return { workspace, at, call, state, manifest };
}

/** What a refused call tells the agent. */
async function refusal(answer: Promise<unknown>): Promise<string> {
  const error = await answer.then(
    (text) => new Error(`Not refused: ${text}`),
    (reason: Error) => reason,
  );
  expect(error).toBeInstanceOf(Refusal);
  return error.message;
}

const problems = (...lines: string[]) =>
  ['Nothing was written. Correct these and call again:', ...lines.map((line) => `- ${line}`)].join(
    '\n',
  );

/** The names of the files below a folder. */
const filesBelow = (root: string) =>
  (readdirSync(root, { recursive: true }) as string[])
    .filter((name) => statSync(path.join(root, name)).isFile())
    .map((name) => name.replaceAll('\\', '/'))
    .sort();

/** The sentence about the formats, whose names the answer and the description give. */
const FORMATS =
  'Each replacement had its SHA-256, and each one for a name with a PNG, JPEG, GIF, WebP, BMP or TIFF ' +
  'suffix begins as that format does.';
const CHECKED =
  'Checked: all 4 files of the set were in base with the SHA-256 that `expected` gives, also ' +
  `those that are replaced. ${FORMATS}`;

describe('a new revision of a set', () => {
  test('has every file of the set, one replacement, and the other files byte for byte', async () => {
    const { at, call, state, manifest } = setup();
    const before = state();
    expect(await call()).toBe(
      [
        'Wrote 4 files and manifest.json to the new folder out/deck: 1 replaced, 3 kept. base and ' +
          'the replacements were only read.',
        CHECKED,
        'Read back after writing: each of the 4 files of the set has the SHA-256 in ' +
          'manifest.json, so nothing needs to be verified again.',
        'Each entry of `files` in manifest.json has `file`, `sha256` and `decision` (kept or ' +
          'replaced), and a replaced one also `base_sha256` and `source`.',
        'Replaced:',
        '- south/a.png from proofs/green.png',
        'base has no other files.',
      ].join('\n'),
    );
    expect(filesBelow(at('out/deck'))).toEqual([
      ...['b.png', 'c.png', 'manifest.json', 'north/a.png', 'south/a.png'],
    ]);
    for (const name of ['north/a.png', 'b.png', 'c.png'] as const)
      expect(readFileSync(at('out/deck', name))).toEqual(DECK[name]);
    expect(readFileSync(at('out/deck/south/a.png'))).toEqual(PROOFS['green.png']);
    const kept = (file: keyof typeof DECK) => ({
      ...{ file, sha256: sha256(DECK[file]), decision: 'kept' },
    });
    expect(manifest()).toEqual({
      version: 1,
      tool: 'image_replace_set',
      files: [
        kept('b.png'),
        kept('c.png'),
        kept('north/a.png'),
        {
          ...{ file: 'south/a.png', sha256: green.sha256, decision: 'replaced' },
          ...{ base_sha256: sha256(DECK['south/a.png']), source: '../../proofs/green.png' },
        },
      ],
    });
    expect(state()).toMatchObject(before);
    expect(Object.keys(state()).filter((name) => name.includes('.tmp'))).toEqual([]);

    // > The same call into another folder gives the same files and the same manifest.
    await call({ output: 'again/deck' });
    for (const name of filesBelow(at('out/deck')))
      expect(readFileSync(at('again/deck', name))).toEqual(readFileSync(at('out/deck', name)));
  });

  test('gives the same answer with preview, and writes nothing', async () => {
    const { call, state } = setup();
    const before = state();
    expect(await call({ preview: true })).toBe(
      [
        'Preview: a set of 4 files can be written to out/deck: 1 replaced, 3 kept. Nothing was ' +
          'written.',
        CHECKED,
        'Replaced:',
        '- south/a.png from proofs/green.png',
        'base has no other files.',
      ].join('\n'),
    );
    expect(state()).toEqual(before);
  });

  test('can be the base of the next revision, by its manifest', async () => {
    const { at, call, manifest } = setup();
    await call();
    const next = { name: 'c.png', file: 'proofs/blue.png', sha256: sha256(PROOFS['blue.png']) };
    const answer = await call({
      base: 'out/deck',
      expected: 'out/deck/manifest.json',
      replacements: [next],
      output: 'out/next',
    });
    expect(answer).toContain(
      'Wrote 4 files and manifest.json to the new folder out/next: 1 replaced',
    );
    expect(answer).toContain('The manifest.json of base is not part of the set.');
    expect(answer).toContain('base has no other files besides its manifest.json.');
    expect(readFileSync(at('out/next/south/a.png'))).toEqual(PROOFS['green.png']);
    expect(readFileSync(at('out/next/c.png'))).toEqual(PROOFS['blue.png']);
    const rows = manifest('out/next').files;
    expect(rows.map(({ file, decision }: Record<string, string>) => `${file} ${decision}`)).toEqual(
      [...['b.png kept', 'c.png replaced', 'north/a.png kept', 'south/a.png kept']],
    );
  });

  test('takes the files of a crop set by its manifest, and not the images behind them', async () => {
    const { at, call } = setup();
    const crops = rowsOf(DECK).map(({ name, sha256 }) => ({
      ...{ file: name, source: '../sheet.png', source_sha256: 'a'.repeat(64) },
      ...{ box: [0, 0, 2, 2], width: 2, height: 2, sha256 },
    }));
    const sources = [{ file: '../sheet.png', sha256: 'a'.repeat(64) }];
    const manifest = { version: 1, tool: 'image_crop_set', sources, crops };
    writeFileSync(at('deck/manifest.json'), JSON.stringify(manifest));
    expect(await call({ expected: 'deck/manifest.json' })).toContain('Wrote 4 files');
    expect(filesBelow(at('out/deck'))).toHaveLength(5);
  });

  test('takes a list as sha256sum writes it', async () => {
    const { at, call } = setup({ ...DECK, 'north/a.txt': 'A card.\n' });
    const [first, ...others] = rowsOf({ ...DECK, 'north/a.txt': 'A card.\n' });
    // > `find` writes `./`, the binary mode writes `*`, and Windows ends lines with `\r\n`.
    const lines = [
      `${first!.sha256.toUpperCase()}  ./${first!.name}`,
      ...others.map(({ name, sha256 }) => `${sha256} *${name}`),
      `${'0'.repeat(64)}  ./manifest.json`,
    ];
    writeFileSync(at('list.sha256'), `\uFEFF${lines.join('\r\n')}\r\n`);
    const answer = await call({ expected: 'list.sha256' });
    expect(answer).toContain('Wrote 5 files');
    expect(answer).toContain('all 5 files of the set were in base');
    expect(answer).toEndWith(
      'base has no other files.\n' +
        'The manifest.json that `expected` lists was not checked and is not part of the set.',
    );
    expect(readFileSync(at('out/deck/north/a.txt'), 'utf8')).toBe('A card.\n');
  });

  test('replaces text and other companions as well', async () => {
    const { at, call } = setup({ ...DECK, 'b.txt': 'old\n' }, { 'b.txt': 'new\n' });
    const row = { name: 'b.txt', file: 'proofs/b.txt', sha256: sha256('new\n').toUpperCase() };
    await call({ replacements: [row] });
    expect(readFileSync(at('out/deck/b.txt'), 'utf8')).toBe('new\n');
  });

  test('says that a replacement is the approved file itself', async () => {
    const { call, manifest } = setup(DECK, { 'same.png': DECK['b.png'] });
    const row = { name: 'b.png', file: 'proofs/same.png', sha256: sha256(DECK['b.png']) };
    expect(await call({ replacements: [row] })).toContain(
      '- b.png from proofs/same.png, the same bytes as the approved file',
    );
    expect(manifest().files[0]).toMatchObject({
      decision: 'replaced',
      sha256: row.sha256,
      base_sha256: row.sha256,
    });
  });

  test('leaves the other files of base behind, and names the first of them', async () => {
    const { at, call } = setup();
    for (const name of ['7.png', '1.txt', '2.png', '3.png', '4.png', '5.png'])
      writeFileSync(at('deck', name), 'draft');
    mkdirSync(at('deck/drafts'));
    writeFileSync(at('deck/drafts/6.png'), 'draft');
    writeFileSync(at('deck/manifest.json'), 'no JSON, and of no interest');
    const answer = await call({ expected: rowsOf(DECK) });
    expect(answer).toContain(
      'Not copied, because `expected` does not list them: 7 files of base ' +
        '(1.txt, 2.png, 3.png, 4.png, 5.png and 2 more).',
    );
    expect(answer).toEndWith('\nThe manifest.json of base is not part of the set.');
    expect(filesBelow(at('out/deck'))).toHaveLength(5);
  });

  test('says that a listed manifest.json was not checked, also when it is in base', async () => {
    const { at, call, state } = setup();
    writeFileSync(at('deck/manifest.json'), 'changed since');
    const expected = [...rowsOf(DECK), { name: 'manifest.json', sha256: 'a'.repeat(64) }];
    const before = state();
    const note =
      'The manifest.json that `expected` lists was not checked and is not part of the set.';
    const preview = await call({ expected, preview: true });
    expect(preview).toContain(CHECKED);
    expect(preview).toContain('base has no other files besides its manifest.json.');
    expect(preview).toEndWith(note);
    expect(state()).toEqual(before);
    expect(await call({ expected })).toEndWith(note);
  });

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'does not say that base has no other files when a folder could not be read',
    async () => {
      const { at, call } = setup();
      mkdirSync(at('deck/locked'));
      chmodSync(at('deck/locked'), 0o000);
      try {
        const answer = await call();
        expect(answer).toContain('Could not be read, so base may hold more files: locked.');
        expect(answer).not.toContain('no other files');
      } finally {
        chmodSync(at('deck/locked'), 0o755);
      }
    },
  );

  test.skipIf(process.platform === 'win32')('does not call a link a file', async () => {
    const { at, call } = setup();
    symlinkSync(at('proofs'), at('deck/way'));
    expect(await call({ preview: true })).toContain(
      'Not copied, because `expected` does not list it: 1 link of base (way).',
    );
    writeFileSync(at('deck/draft.txt'), 'draft');
    symlinkSync(at('proofs/blue.png'), at('deck/link.png'));
    expect(await call({ preview: true })).toContain(
      'does not list them: 1 file and 2 links of base (draft.txt, link.png, way).',
    );
  });

  test('speaks of a set of one file in the singular', async () => {
    const { call } = setup({ 'b.png': DECK['b.png'] });
    const answer = await call({ replacements: [{ ...green, name: 'b.png' }] });
    expect(answer).toStartWith('Wrote 1 file and manifest.json');
    expect(answer).toContain(
      'Checked: the one file of the set, which is replaced, was in base with the SHA-256 that ' +
        `\`expected\` gives. ${FORMATS}`,
    );
    expect(answer).toContain(
      'Read back after writing: the file of the set has the SHA-256 in manifest.json',
    );
  });

  test('writes new files, and never links them to the sources', async () => {
    const { at, call } = setup();
    await call();
    for (const [copy, source] of [
      ['out/deck/b.png', 'deck/b.png'],
      ['out/deck/south/a.png', 'proofs/green.png'],
    ] as const) {
      const made = statSync(at(copy), { bigint: true });
      expect(made.ino).not.toBe(statSync(at(source), { bigint: true }).ino);
      expect(made.nlink).toBe(1n);
      expect(statSync(at(source)).nlink).toBe(1);
    }
  });

  test('copies a file that is larger than the parts it is read in', async () => {
    const large = Buffer.alloc(3 * 1024 * 1024 + 7);
    for (let index = 0; index < large.length; index += 4) large.writeUInt8(index % 251, index);
    const { at, call } = setup({ ...DECK, 'large.bin': large }, { ...PROOFS, 'new.bin': large });
    await call();
    expect(readFileSync(at('out/deck/large.bin')).equals(large)).toBe(true);
    const row = { name: 'large.bin', file: 'proofs/new.bin', sha256: sha256(large) };
    await call({ replacements: [row], output: 'out/again' });
    expect(readFileSync(at('out/again/large.bin')).equals(large)).toBe(true);
  });

  test('takes a list in UTF-16, as Windows PowerShell writes it', async () => {
    const { at, call } = setup();
    const lines = rowsOf(DECK).map(({ name, sha256 }) => `${sha256}  ${name}\r\n`);
    writeFileSync(at('list'), Buffer.from(`\uFEFF${lines.join('')}`, 'utf16le'));
    expect(await call({ expected: 'list' })).toContain('Wrote 4 files');
  });

  test('names a file outside the workspace only by its file name', async () => {
    const elsewhere = setup();
    const { at, call, manifest } = setup();
    const file = elsewhere.at('proofs/green.png');
    await call({ replacements: [{ ...green, file }] });
    expect(manifest().files[3].source).toBe('green.png');
    expect(readFileSync(at('out/deck/manifest.json'), 'utf8')).not.toContain(
      path.basename(elsewhere.workspace),
    );
  });

  test('names up to 24 replacements, and counts the rest', async () => {
    const deck = Object.fromEntries(
      Array.from({ length: 26 }, (_, index) => [`${index + 10}.txt`, `old ${index}`]),
    );
    const { call } = setup(deck, { 'new.txt': 'new' });
    const replacements = Object.keys(deck).map((name) => ({
      ...{ name, file: 'proofs/new.txt', sha256: sha256('new') },
    }));
    const answer = await call({ replacements });
    expect(answer).toContain('- 33.txt from proofs/new.txt\nand 2 more.\n');
    expect(answer).not.toContain('34.txt');
  });
});

describe('a refused revision', () => {
  test('notices a change of metadata alone in a file of base, and names the file', async () => {
    const { at, call, state } = setup();
    await call({ preview: true });
    const noted = png(10, 'retouched');
    // > The pixels are the same, and only a text chunk is new.
    const pixelData = (bytes: Buffer) => bytes.subarray(bytes.indexOf('IDAT'));
    expect(pixelData(noted)).toEqual(pixelData(DECK['north/a.png']));
    writeFileSync(at('deck/north/a.png'), noted);
    const before = state();
    expect(await refusal(call())).toBe(
      problems(
        `north/a.png in base has the SHA-256 ${sha256(noted)}, not ${sha256(DECK['north/a.png'])}.`,
      ),
    );
    expect(state()).toEqual(before);
  });

  test('checks the files of base that are replaced as well', async () => {
    const { at, call } = setup();
    writeFileSync(at('deck/south/a.png'), png(21));
    expect(await refusal(call())).toContain('- south/a.png in base has the SHA-256 ');
    expect(existsSync(at('out'))).toBe(false);
  });

  test('names every missing and every changed file at once', async () => {
    const { at, call, state } = setup();
    rmSync(at('deck/b.png'));
    rmSync(at('deck/north'), { recursive: true });
    const replacements = [
      { ...green, sha256: sha256(PROOFS['blue.png']) },
      { ...green, name: 'c.png', file: 'proofs/none.png' },
      { ...green, name: 'b.png', file: 'proofs' },
    ];
    const before = state();
    expect(await refusal(call({ replacements }))).toBe(
      problems(
        'north/a.png is missing in base.',
        'b.png is missing in base.',
        'There is no file at proofs/none.png.',
        'proofs is not a file.',
        `proofs/green.png, the replacement of south/a.png, has the SHA-256 ${green.sha256}, ` +
          `not ${sha256(PROOFS['blue.png'])}.`,
      ),
    );
    expect(state()).toEqual(before);
  });

  test.each([
    [
      'a case collision',
      { expected: [...rowsOf(DECK), { name: 'B.png', sha256: sha256(DECK['b.png']) }] },
      [
        'expected: B.png and b.png would be the same file.',
        'B.png is missing in base, which has b.png. No spelling is corrected.',
      ],
    ],
    [
      'a file that expected lists twice',
      { expected: [...rowsOf(DECK), rowsOf(DECK)[2]!] },
      ['expected lists b.png twice.'],
    ],
    [
      'two rows for one destination',
      { replacements: [green, green] },
      ['Two rows of replacements name south/a.png.'],
    ],
    [
      'a name that leaves the folder',
      {
        expected: [...rowsOf(DECK), { name: '../proofs/blue.png', sha256: 'a'.repeat(64) }],
        replacements: [{ ...green, name: '../south/a.png' }],
      },
      [
        '"../proofs/blue.png" is no path inside a folder that Linux, macOS and Windows can all write.',
        '"../south/a.png" is no path inside a folder that Linux, macOS and Windows can all write.',
      ],
    ],
    [
      'a file that would also be a folder',
      { expected: [...rowsOf(DECK), { name: 'b.png/x.png', sha256: 'a'.repeat(64) }] },
      [
        'expected: b.png would be both a file and the folder of b.png/x.png.',
        'b.png/x.png is missing in base.',
      ],
    ],
    [
      'a name that is new or spelled differently',
      {
        replacements: [
          { ...green, name: 'd.png' },
          { ...green, name: 'South/a.png' },
          { ...green, name: 'manifest.json' },
        ],
      },
      [
        'd.png is not in expected. This tool replaces files, and adds and removes none.',
        'South/a.png is not in expected. This tool replaces files, and adds and removes none. ' +
          'expected has south/a.png, and no spelling is corrected.',
        'manifest.json is the manifest of this tool and cannot be replaced.',
      ],
    ],
  ])('takes no list with %s', async (_, args, lines) => {
    const { call, state } = setup();
    const before = state();
    expect(await refusal(call(args))).toBe(problems(...lines));
    expect(state()).toEqual(before);
  });

  test.each([
    ['a.png', png(1), undefined],
    ['a.PNG', png(1), undefined],
    ['a.jpg', Buffer.from('ffd8ffe000104a464946', 'hex'), undefined],
    ['a.jpeg', Buffer.from('ffd8ffdb', 'hex'), undefined],
    ['a.gif', Buffer.from('GIF89a..'), undefined],
    ['a.webp', Buffer.from('RIFF\x10\0\0\0WEBPVP8 ', 'latin1'), undefined],
    ['a.bmp', Buffer.from('BM......'), undefined],
    ['a.tif', Buffer.from('49492a0008000000', 'hex'), undefined],
    ['a.tiff', Buffer.from('4d4d002a00000008', 'hex'), undefined],
    ['a.psd', png(1), undefined],
    ['a.jpg', png(1), 'holds a PNG, but the name ends in .jpg.'],
    ['a.png', Buffer.from('ffd8ffe0', 'hex'), 'holds a JPEG, but the name ends in .png.'],
    ['a.webp', Buffer.from('RIFF\x10\0\0\0WAVEfmt ', 'latin1'), 'does not begin as a WebP does'],
    ['a.png', Buffer.alloc(0), 'does not begin as a PNG does, but the name ends in .png.'],
  ])('compares the content of %s with its suffix (%#)', async (name, bytes, reason) => {
    const { call } = setup({ [name]: png(2) }, { new: bytes });
    const answer = call({ replacements: [{ name, file: 'proofs/new', sha256: sha256(bytes) }] });
    if (reason === undefined) expect(await answer).toContain('1 replaced');
    else
      expect(await refusal(answer)).toContain(`proofs/new, the replacement of ${name}, ${reason}`);
  });

  test('names the formats that it compares, in its description too', () => {
    expect(tool.description).toContain('a PNG, JPEG, GIF, WebP, BMP or TIFF suffix');
    expect(tool.description.length).toBeLessThanOrEqual(1_339);
  });

  test('names at most 20 problems, and counts the rest', async () => {
    const { call } = setup();
    const gone = Array.from({ length: 25 }, (_, index) => ({
      ...{ name: `gone${index}.png`, sha256: 'a'.repeat(64) },
    }));
    const answer = await refusal(call({ expected: [...rowsOf(DECK), ...gone] }));
    expect(answer).toContain('- gone19.png is missing in base.\nand 5 more.');
    expect(answer).not.toContain('gone20');
  });

  test('takes no two folders that differ only in case or in how a letter is composed', async () => {
    const [composed, decomposed] = ['caf\u00e9', 'cafe\u0301'];
    // > Rows alone, because Windows and macOS cannot hold such folders side by side.
    const odd = rowsOf({
      ...{ 'North/x/1.png': png(1), 'north/x/2.png': png(2), 'north/3.png': png(3) },
      ...{ [`${composed}/4.png`]: png(4), [`${decomposed}/5.png`]: png(5) },
    });
    const { call, state } = setup();
    const before = state();
    const answer = await refusal(call({ expected: [...rowsOf(DECK), ...odd] }));
    const clash = (one: string, other: string) =>
      `- expected: the folders ${one} and ${other} differ only in case or in how a letter is ` +
      'composed, so Windows and macOS would make one folder of them.';
    expect(answer).toContain(clash('north', 'North'));
    expect(answer).toContain(clash(composed, decomposed));
    expect(answer.match(/the folders/g)).toHaveLength(2);
    expect(state()).toEqual(before);
  });

  test('takes no two names that differ only in how a letter is composed', async () => {
    const [composed, decomposed] = ['\u00e9.txt', 'e\u0301.txt'];
    const { call } = setup({ ...DECK, [composed]: 'e' });
    const expected = [...rowsOf(DECK), ...rowsOf({ [composed]: 'e', [decomposed]: 'e' })];
    const answer = await refusal(call({ expected }));
    expect(answer).toContain(`- expected: ${decomposed} and ${composed} would be the same file.`);
  });

  test('takes no list of more than 8 MiB', async () => {
    const { at, call } = setup();
    writeFileSync(at('list'), '');
    truncateSync(at('list'), 8 * 1024 * 1024 + 1);
    expect(await refusal(call({ expected: 'list' }))).toStartWith(
      'Nothing was written. list is larger than 8 MiB.',
    );
  });

  test('counts the files of base and the files of the new set against the byte limit', async () => {
    const small = Buffer.alloc(10);
    const big = Buffer.alloc(1_000);
    const limited = createImageReplaceSetTool({ limits: { files: 10, bytes: 500 } });
    for (const [approved, replacement] of [
      [big, small],
      [small, big],
    ] as const) {
      const { call, state } = setup({ 'a.bin': approved }, { 'n.bin': replacement });
      const row = { name: 'a.bin', file: 'proofs/n.bin', sha256: sha256(replacement) };
      const before = state();
      expect(await refusal(call({ replacements: [row] }, limited))).toStartWith(
        'Nothing was written. The set has 1,000 bytes.',
      );
      expect(state()).toEqual(before);
    }
  });

  test('counts each replacement file once, also one that the set does not take', async () => {
    const { at, call } = setup();
    // > A sparse file, which takes no room. Reading it would end in the list of problems.
    writeFileSync(at('proofs/huge'), '');
    truncateSync(at('proofs/huge'), 3 * 1024 ** 3);
    const row = { name: 'none.png', file: 'proofs/huge', sha256: 'a'.repeat(64) };
    expect(await refusal(call({ replacements: [row] }))).toBe(
      'Nothing was written. The replacement files have 3,221,225,472 bytes. ' +
        'image_replace_set takes up to 2 GiB together.',
    );
  });

  test('counts a replacement file that several rows name only once', async () => {
    const { call } = setup({ 'a.bin': 'a' }, { 'n.bin': Buffer.alloc(300) });
    const limited = createImageReplaceSetTool({ limits: { files: 10, bytes: 500 } });
    const replacements = ['x.bin', 'y.bin'].map((name) => ({
      ...{ name, file: 'proofs/n.bin', sha256: sha256(Buffer.alloc(300)) },
    }));
    // > Counted twice, the file would exceed the limit, and the names would not be reported.
    expect(await refusal(call({ replacements }, limited))).toStartWith(
      'Nothing was written. Correct these and call again:\n- x.bin is not in expected.',
    );
  });

  test('takes no more files and no more bytes than its limits', async () => {
    const { call, state } = setup();
    const before = state();
    const few = createImageReplaceSetTool({ limits: { files: 3, bytes: 1_000_000 } });
    expect(await refusal(call({}, few))).toBe(
      'Nothing was written. expected lists 4 files. image_replace_set takes up to 3.',
    );
    const size = Object.values(DECK).reduce((sum, bytes) => sum + bytes.length, 0);
    const small = createImageReplaceSetTool({ limits: { files: 4, bytes: size - 1 } });
    expect(await refusal(call({}, small))).toContain(
      `Nothing was written. The set has ${size} bytes.`,
    );
    expect(state()).toEqual(before);
    const exact = createImageReplaceSetTool({ limits: { files: 4, bytes: size } });
    expect(await call({}, exact)).toContain('Wrote 4 files');
  });

  test.each([
    ['SHA256 (b.png) = 00\n', 'has in line 1 no SHA-256 and name.'],
    [`${'a'.repeat(64)}  b.png\nb.png\n`, 'has in line 2 no SHA-256 and name.'],
    [`\\${'a'.repeat(64)}  b\\\\n.png\n`, 'has in line 1 no SHA-256 and name.'],
    ['[{"file": "b.png"}]', 'is JSON, but neither of the two manifests.'],
    ['{"version": 1, "tool": "other", "files": []}', 'is JSON, but neither of the two manifests.'],
    ['{"version": 1,', 'is not valid JSON.'],
  ])('takes no expected file of another form: %j', async (text, reason) => {
    const { at, call } = setup();
    writeFileSync(at('list'), text);
    const answer = await refusal(call({ expected: 'list' }));
    expect(answer).toStartWith(`Nothing was written. list ${reason}`);
    expect(answer).toContain('a list as sha256sum writes it');
  });

  test('says that the expected file or the base folder is missing', async () => {
    const { call } = setup();
    expect(await refusal(call({ expected: 'list' }))).toBe('There is no file at list.');
    expect(await refusal(call({ base: 'none' }))).toBe(
      'There is no folder at none. Nothing was written.',
    );
    expect(await refusal(call({ base: 'deck/b.png' }))).toBe(
      'deck/b.png is not a folder. Nothing was written.',
    );
  });

  test('leaves an existing destination as it is', async () => {
    const { at, call, state } = setup();
    mkdirSync(at('out/deck'), { recursive: true });
    writeFileSync(at('out/deck/b.png'), 'an earlier delivery');
    const before = state();
    for (const preview of [false, true])
      expect(await refusal(call({ preview }))).toBe(
        'out/deck exists. Give the path of a new folder. Nothing was written.',
      );
    expect(await refusal(call({ output: 'deck' }))).toStartWith('deck exists.');
    expect(state()).toEqual(before);
  });

  test('leaves a destination that appears during the call as it is', async () => {
    const { at, call } = setup();
    const using = createImageReplaceSetTool({
      checked: () => {
        mkdirSync(at('out/deck'), { recursive: true });
        writeFileSync(at('out/deck/mine.txt'), 'mine');
      },
    });
    expect(await refusal(call({}, using))).toContain('out/deck exists.');
    expect(filesBelow(at('out'))).toEqual(['deck/mine.txt']);
    expect(readdirSync(at('out'))).toEqual(['deck']);
  });

  test('writes no new folder into base, also not through a link', async () => {
    const { at, call, state } = setup();
    const isLinked = process.platform !== 'win32'; // < Windows needs a permission for links.
    if (isLinked) symlinkSync(at('deck/north'), at('way'));
    const before = state();
    const linked = isLinked ? ['way/new', 'way/several/missing/folders'] : [];
    for (const output of ['deck/new', 'deck/north/x/y', ...linked])
      expect(await refusal(call({ output }))).toBe(
        `${output} lies inside deck, which must stay as it is. Give a folder outside of it. ` +
          'Nothing was written.',
      );
    expect(state()).toEqual(before);
  });

  test.skipIf(process.platform === 'win32')('may name base itself by a link', async () => {
    const { at, call } = setup();
    symlinkSync(at('deck'), at('current'));
    expect(await call({ base: 'current' })).toContain('1 replaced, 3 kept');
    expect(readFileSync(at('out/deck/b.png'))).toEqual(DECK['b.png']);
  });

  test.skipIf(process.platform === 'win32')('takes no file through a link', async () => {
    const { at, call } = setup();
    rmSync(at('deck/b.png'));
    writeFileSync(at('elsewhere.png'), DECK['b.png']);
    symlinkSync(at('elsewhere.png'), at('deck/b.png'));
    rmSync(at('deck/north'), { recursive: true });
    mkdirSync(at('other'));
    writeFileSync(at('other/a.png'), DECK['north/a.png']);
    symlinkSync(at('other'), at('deck/north'));
    symlinkSync(at('proofs/green.png'), at('proofs/link.png'));
    expect(await refusal(call({ replacements: [{ ...green, file: 'proofs/link.png' }] }))).toBe(
      problems(
        'north/a.png in base lies behind the link north. Links are not followed.',
        'b.png in base is a link. Links are not followed.',
        'proofs/link.png is a link. Give the file itself.',
      ),
    );
    expect(existsSync(at('out'))).toBe(false);
  });
});

describe('a write that fails', () => {
  /** A tool that runs `change` after its checks and before it writes. */
  const changing = (change: () => void) => createImageReplaceSetTool({ checked: change });

  test('leaves nothing when a file of base changes between the check and the copy', async () => {
    const { at, call, state } = setup();
    const using = changing(() => appendFileSync(at('deck/c.png'), 'x'));
    expect(await refusal(call({}, using))).toBe(
      'c.png in base changed after it was checked, so out/deck was not made.',
    );
    expect(Object.keys(state()).filter((name) => name.startsWith('out'))).toEqual([]);
  });

  test('leaves nothing when a replacement changes between the check and the copy', async () => {
    const { at, call } = setup();
    const using = changing(() => writeFileSync(at('proofs/green.png'), PROOFS['blue.png']));
    expect(await refusal(call({}, using))).toBe(
      'proofs/green.png changed after it was checked, so out/deck was not made.',
    );
    expect(existsSync(at('out'))).toBe(false);
  });

  test('leaves nothing when a file cannot be read after other copies', async () => {
    const { at, call } = setup();
    mkdirSync(at('out'));
    // > `b.png` and `c.png` are copied before this one.
    const using = changing(() => rmSync(at('deck/north/a.png')));
    expect(await refusal(call({}, using))).toBe(
      'north/a.png in base could not be read (ENOENT), so out/deck was not made.',
    );
    expect(readdirSync(at('out'))).toEqual([]);
  });

  test('leaves nothing when the call is cancelled after its checks', async () => {
    const { at, call } = setup();
    const cancel = new AbortController();
    const using = changing(() => cancel.abort());
    await expect(call({}, using, cancel.signal)).rejects.toThrow('abort');
    expect(existsSync(at('out'))).toBe(false);
  });

  test('leaves nothing when the call is cancelled while a file is copied', async () => {
    const { at } = setup({ 'large.bin': Buffer.alloc(3 * 1024 * 1024) });
    mkdirSync(at('out'));
    const cancel = new AbortController();
    let asked = 0;
    let written: number | undefined;
    // > The signal is asked before the file and before each of its parts, so the third time
    // > comes when the first part is written.
    const midway = {
      throwIfAborted: () => {
        if (++asked === 3) {
          const draft = readdirSync(at('out')).find((name) => name.endsWith('.tmp'))!;
          written = statSync(at('out', draft, 'large.bin')).size;
          cancel.abort();
        }
        cancel.signal.throwIfAborted();
      },
    } as AbortSignal;
    const source = { path: at('deck/large.bin'), shown: 'large.bin' };
    const files = [
      { name: 'large.bin', copy: { ...source, sha256: sha256(Buffer.alloc(3 * 1024 * 1024)) } },
    ];
    const target = { name: 'out/set', folder: at('out/set') };
    await expect(writeNewFolder(target, files, midway)).rejects.toThrow('abort');
    expect(written).toBe(1024 * 1024);
    expect(readdirSync(at('out'))).toEqual([]);
  });

  const copy = (at: (name: string) => string, name: string): NewFile => ({
    name,
    copy: { path: at('deck/b.png'), shown: 'b.png', sha256: sha256(DECK['b.png']) },
  });

  test('leaves nothing when the second file cannot be written', async () => {
    const { at, state } = setup();
    mkdirSync(at('out'));
    const before = state();
    const files = [copy(at, 'first.png'), copy(at, `${'x'.repeat(300)}.png`)];
    const target = { name: 'out/set', folder: at('out/set') };
    expect(await refusal(writeNewFolder(target, files, signal))).toStartWith(
      'out/set could not be written (',
    );
    expect(state()).toEqual(before);
  });

  test('reads each copy back before the folder gets its name', async () => {
    const { at } = setup();
    mkdirSync(at('out'));
    const later: NewFile = {
      name: 'later.txt',
      // > The bytes of this file are asked for after the first copy was written.
      get bytes() {
        const draft = readdirSync(at('out')).find((name) => name.endsWith('.tmp'))!;
        writeFileSync(at('out', draft, 'first.png'), 'damaged');
        return new Uint8Array([1]);
      },
    };
    const target = { name: 'out/set', folder: at('out/set') };
    expect(await refusal(writeNewFolder(target, [copy(at, 'first.png'), later], signal))).toBe(
      'The copy of b.png was not read back as written, so out/set was not made.',
    );
    expect(readdirSync(at('out'))).toEqual([]);
  });
});
