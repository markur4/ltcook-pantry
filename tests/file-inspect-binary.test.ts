import { Database } from 'bun:sqlite';
import { afterAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { BinaryFiles } from '../src/files/binary-files.js';
import { Queue } from '../src/files/queue.js';
import { DiskFile, InnerFile } from '../src/files/source.js';
import { TextFiles } from '../src/files/text-files.js';
import { createFileInspectTool } from '../src/files/tool.js';
import {
  jpegOf,
  pdfOf,
  pngOf,
  safetensorsOf,
  slidesOf,
  tarOf,
  wordOf,
  workbookOf,
  zipOf,
} from './binary-files.js';
import { answering } from './answering.js';

const workspace = mkdtempSync(path.join(tmpdir(), 'pantry-binary-'));
afterAll(() => rmSync(workspace, { recursive: true, force: true }));
const tool = answering(createFileInspectTool({ node: Bun.which('node')! }));

const save = (file: string, bytes: Buffer | string) =>
  writeFileSync(path.join(workspace, file), bytes);
/** Answers are read loosely, because their shape is what is tested. */
const ask = (file: string | string[], request: object = {}): Promise<any> =>
  tool.invoke({ file, ...request }, { workspace, signal: new AbortController().signal });

// -- Excel

const cell = (place: string, value: string | number, more = '') =>
  typeof value === 'number'
    ? `<c r="${place}"${more}><v>${value}</v></c>`
    : `<c r="${place}" t="inlineStr"><is><t>${value}</t></is></c>`;
const row = (number: number, ...cells: string[]) => `<row r="${number}">${cells.join('')}</row>`;

const orders = workbookOf(
  {
    'Open orders': [
      row(1, cell('A1', 'Dish'), cell('B1', 'Price'), cell('C1', 'Served'), cell('D1', 'Price')),
      row(2, '<c r="A2" t="s"><v>0</v></c>', cell('B2', 4.5), cell('C2', 45_000, ' s="1"')),
      row(
        4,
        cell('A4', 'bread'),
        '<c r="B4"><f>B2*2</f><v>9</v></c>',
        cell('C4', 45_000.75, ' s="3"'),
        '<c r="D4"><f>SUM(B2:B4)</f></c>',
      ),
      row(5, cell('A5', 'salad'), '<c r="B5" t="b"><v>1</v></c>', cell('D5', 12, ' s="2"')),
    ].join(''),
    Notes: row(1, cell('A1', 7), cell('AB1', 8)),
  },
  ['<r><t>sou</t></r><r><t>p</t></r><rPh><t>spoken</t></rPh>'],
);
save('orders.xlsx', orders);

test('a workbook that was read before does not wait for a large file', async () => {
  save('kept.xlsx', orders);
  const rows = JSON.stringify({ rows: Array(1_000_000).fill('salt') });
  for (const file of ['large.json', 'other.json']) save(file, rows);
  const before = await ask('kept.xlsx');
  const order: string[] = [];
  const large = ['large.json', 'other.json'].map((file) => ask(file).then(() => order.push(file)));
  await Bun.sleep(20);
  expect(await ask('kept.xlsx')).toBe(before);
  order.push('kept');
  await Promise.all(large);
  // > Either of the large files may reach the queue first.
  expect(order[0]).toBe('kept');
  expect(order).toHaveLength(3);
  // > A changed file is read anew.
  save('kept.xlsx', workbookOf({ Menu: row(1, cell('A1', 'Dish')) }));
  expect(await ask('kept.xlsx')).toContain('Sheet "Menu"');
});

test('a workbook from an archive that changed since is not kept for the new one', async () => {
  save('box.zip', 'the new archive');
  const queue = new Queue();
  const program = { node: 'node', worker: 'never started' };
  const files = new BinaryFiles(program, queue, new TextFiles(program, queue));
  const box = new DiskFile('box.zip', path.join(workspace, 'box.zip'));
  const file = 'box.zip:orders.xlsx';
  const inner = new InnerFile(box, 'an older state', file, 'orders.xlsx', orders);
  const { signal } = new AbortController();
  await expect(
    files.contentOf(inner, orders.length, 'zip', { file }, 1_000, signal),
  ).rejects.toThrow('changed while it was read');
});

test('a workbook shows its sheets and columns, and a sheet its rows', async () => {
  const about = await ask('orders.xlsx');
  expect(about).toContain('orders.xlsx: Excel workbook, 2 sheets');
  expect(about).toContain('Sheet "Open orders": 3 rows, 4 columns, 2 formulas, names in row 1');
  expect(about).toContain('  A "Dish": 3 filled, 3 different, such as soup');
  expect(about).toContain('Sheet "Notes": 1 row, 2 columns, no row with names');
  // > Dates are only a style in Excel, and a formula that no program has calculated has no value.
  expect(await ask('orders.xlsx:Open orders')).toBe(
    [
      'orders.xlsx: Open orders: 3 rows',
      '["_row","Dish","Price","Served","Price (D)"]',
      '[2,"soup",4.5,"2023-03-15",null]',
      '[4,"bread",9,"2023-03-15T18:00:00","=SUM(B2:B4)"]',
      '[5,"salad",1,null,12]',
    ].join('\n'),
  );
  expect(await ask('orders.xlsx:Notes')).toContain('["_row","A","AB"]\n[1,7,8]');
  expect(await ask('orders.xlsx:Notes', { mode: 'auto' })).toContain('[1,7,8]');
  const first = await ask('orders.xlsx:Open orders', { limit: 1 });
  expect(first).toContain('1 row, and there are more\n');
  const [, example] = /such as (\{.*\})\.$/.exec(first)!;
  expect(await ask('orders.xlsx', JSON.parse(example!))).toBe(
    'orders.xlsx: Result: 1 row\n["count(*)"]\n[1]',
  );
  const headless = await ask('orders.xlsx:Open orders', { options: { header: false } });
  expect(headless).toContain('["_row","A","B","C","D"]\n[1,"Dish"');
});

test('SQL filters and counts the rows of a sheet', async () => {
  const [, example] = /in `paths`, such as (\[.*?\])\./.exec(await ask('orders.xlsx'))!;
  expect(await ask('orders.xlsx', { paths: JSON.parse(example!) })).toContain('1 row\n');
  const count =
    'select count(*) as dishes from "open orders" where price > 4 and dish <> \'bread\'';
  for (const [file, request] of [
    [`orders.xlsx:${count}`, {}],
    ['orders.xlsx', { paths: [count], mode: 'select' }],
    ['orders.xlsx:Open orders', { paths: [count] }],
  ] as const)
    expect(await ask(file, request)).toBe('orders.xlsx: Result: 1 row\n["dishes"]\n[1]');
  expect(await ask('orders.xlsx:select * from Lunch')).toContain(
    'no such table: Lunch. Its sheets are "Open orders", "Notes"',
  );
  expect(await ask('orders.xlsx:select Order from Notes')).toContain('needs double quotes');
  expect(await ask('orders.xlsx', { paths: [count], fields: ['Dish'] })).toContain(
    '`fields` cannot be used here',
  );
});

test('marks of a part may stand in SQL and in the name of a sheet', async () => {
  const sheets = {
    'Shift #1': row(1, cell('A1', 'Served')) + row(2, cell('A2', '12:30')),
  };
  save('shifts.xlsx', workbookOf(sheets));
  expect(await ask('shifts.xlsx:Shift #1')).toContain('[2,"12:30"]');
  expect(
    await ask(`shifts.xlsx:select count(*) as n from "Shift #1" where Served = '12:30'`),
  ).toContain('["n"]\n[1]');
});

test('a formula whose result is an empty text has no value', async () => {
  const empty = '<c r="B2" t="str"><f>IF(A2="","",A2)</f><v></v></c>';
  const open = '<c r="C2"><f>A2</f><v></v></c>';
  save('empty.xlsx', workbookOf({ Dishes: row(2, cell('A2', 7), empty, open) }));
  expect(await ask('empty.xlsx:Dishes')).toContain('["_row","A","C"]\n[2,7,"=A2"]');
});

test('columns with the same name, or without one, can still be told apart', async () => {
  const names = ['B', '', 'Price', 'price', 'Price (D)'].map((name, at) =>
    cell(`${'ABCDE'[at]}1`, name),
  );
  const values = [1, 2, 3, 4, 5].map((value, at) => cell(`${'ABCDE'[at]}2`, value));
  save('alike.xlsx', workbookOf({ Dishes: row(1, ...names) + row(2, ...values) }));
  expect(await ask('alike.xlsx:Dishes', { options: { header: true } })).toBe(
    'alike.xlsx: Dishes: 1 row\n["_row","B","B (B)","Price","price (D)","Price (D) (E)"]\n[2,1,2,3,4,5]',
  );
});

test('the modes for data work on the rows of a sheet too', async () => {
  const answer = await ask('orders.xlsx', {
    mode: 'select',
    paths: ["$['Open orders'].rows[?(@.Dish == 'soup')]"],
    fields: ['_row', 'Price'],
  });
  expect(answer).toMatchObject({ totalMatches: 1, entries: [{ row: [2, 4.5] }] });
  // > The lines of the text in between mean nothing to an agent.
  expect(JSON.stringify(answer)).not.toContain('Line');
  const profile = { mode: 'profile', fields: ['Dish'] };
  for (const request of [profile, { ...profile, paths: ["$['Open orders'].rows"] }])
    expect(await ask('orders.xlsx:Open orders', request)).toMatchObject({
      entries: [{ profile: { fields: [{ path: "$['Open orders']['rows'][*]['Dish']" }] } }],
    });
  expect(
    await ask('orders.xlsx', {
      mode: 'select',
      paths: ["$['Open orders'].rows[?(@.Dish == 'soup' && @.Price > 1)]"],
    }),
  ).toContain('select * from \\"Open orders\\" where');
  // > Each row is complete, so a match brings no other rows along.
  const found = await ask('orders.xlsx?sou.|9');
  expect(found).toContain('"Dish":"bread"');
  expect(found).not.toContain('salad');
});

// -- SQLite

test('a database shows its tables, answers a select, and is never written to', async () => {
  const database = new Database(path.join(workspace, 'cook.sqlite'));
  database.run('create table orders (id integer primary key, dish text, photo blob)');
  database.run(
    "insert into orders values (9007199254740993, 'soup', x'0102'), (2, 'bread', null), (3, 'salad', null)",
  );
  database.run('create view warm as select dish from orders where id > 3');
  database.close();

  expect(await ask('cook.sqlite')).toContain(
    'table orders: 3 rows (id INTEGER key, dish TEXT, photo BLOB)',
  );
  expect(await ask('cook.sqlite:warm')).toBe('cook.sqlite: warm: 1 row\n["dish"]\n["soup"]');
  const rows = await ask('cook.sqlite:select id, photo from orders order by id desc', { limit: 1 });
  expect(rows).toContain('["id","photo"]\n[9007199254740993,"<2 bytes>"]');
  expect(rows).toContain('there are more');
  for (const statement of [
    'delete from orders',
    'with old as (select 1) delete from orders',
    "select load_extension('x')",
    'select nothing from orders',
  ])
    expect(await ask('cook.sqlite', { paths: [statement] })).toMatch(
      /begins with select|SQLite says/,
    );
  expect(await ask('cook.sqlite', { match: 'soup' })).toContain('Ask with a `select` statement');
  expect(await ask('cook.sqlite:orders')).toContain('orders: 3 rows');
});

test('a single long value is cut and not left out', async () => {
  const database = new Database(path.join(workspace, 'long.sqlite'));
  database.run('create table notes (body text)');
  database.run('insert into notes values (?)', ['say "salt"\n'.repeat(9_000)]);
  database.close();
  const answer = await ask('long.sqlite:select body from notes');
  expect(answer).toContain('["say \\"salt\\"');
  expect(answer).toContain('(99,000 characters)]');
});

test('a database that a program may have open says so', async () => {
  const file = path.join(workspace, 'quiet.sqlite');
  const database = new Database(file);
  database.run('pragma journal_mode = wal');
  database.run('create table dishes (name text)');
  database.close();
  for (const end of ['-wal', '-shm']) rmSync(`${file}${end}`, { force: true });
  expect(await ask('quiet.sqlite')).not.toContain('Another program');
  save('quiet.sqlite-wal', '');
  expect(await ask('quiet.sqlite')).toContain('Another program seems to have it open');
});

test('rows that another program has just written are included', async () => {
  const database = new Database(path.join(workspace, 'busy.sqlite'));
  database.run('pragma journal_mode = wal');
  database.run('create table dishes (name text)');
  database.run("insert into dishes values ('stew')");
  try {
    expect(await ask('busy.sqlite:dishes')).toContain('["stew"]');
  } finally {
    database.close();
  }
});

test('a database in the middle of a change says so', async () => {
  const file = path.join(workspace, 'stopped.sqlite');
  const database = new Database(file);
  database.run('create table dishes (name text)');
  database.close();
  // > A program that was stopped in a change leaves a journal that begins with this mark. It is written
  // > by hand, because each SQLite decides itself when a change leaves the memory. Apple's, which Bun
  // > uses on macOS, waits for 20,000 pages.
  save('stopped.sqlite-journal', Buffer.from('d9d505f920a163d7'.padEnd(1_024, '0'), 'hex'));
  expect(await ask('stopped.sqlite')).toContain('half of a change may be included');
  rmSync(`${file}-journal`);
  expect(await ask('stopped.sqlite')).not.toContain('half of a change');
  expect(await ask('stopped.sqlite:dishes')).toContain('dishes: 0 rows');
});

// -- Images

test('an image shows its size, its checksum and what programs wrote into it', async () => {
  const graph = {
    '3': { class_type: 'Oven', inputs: { heat: 180, dough: ['4', 0] } },
    '4': { class_type: 'Bowl', inputs: { text: 'flour and water' } },
  };
  const png = pngOf(640, 480, { prompt: JSON.stringify(graph), Software: 'Kitchen camera' });
  save('bread.png', png);
  const about = await ask('bread.png');
  expect(about).toContain('PNG image, 640 × 480 pixels');
  expect(about).toContain(createHash('sha256').update(png).digest('hex'));
  expect(about).toContain('flour and water');
  expect(about).toContain('Kitchen camera');
  expect(await ask('bread.png:text.prompt["3"].inputs.heat')).toMatchObject({
    entries: [{ value: 180 }],
  });

  save('photo.jpg', jpegOf(300, 200, 'Pinhole'));
  const photo = await ask('photo.jpg');
  expect(photo).toContain('JPEG image, 300 × 200 pixels');
  expect(photo).toContain('Pinhole');
});

test('JSON in an image keeps the words of its texts', async () => {
  const texts = { plain: '{"text":"stars, NaN, sky"}', python: '{"text":"a, NaN, b","heat":NaN}' };
  save('words.png', pngOf(2, 2, texts));
  const valueOf = async (part: string) => (await ask(`words.png:${part}`)).entries[0].value;
  expect(await valueOf('text.plain.text')).toBe('stars, NaN, sky');
  expect(await valueOf('text.python.text')).toBe('a, NaN, b');
  expect(await valueOf('text.python.heat')).toBeNull();
});

// -- Word, PowerPoint and PDF

const paragraph = (text: string, format = '') =>
  `<w:p><w:pPr>${format}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;

test('a Word document reads as Markdown', async () => {
  const item = (level: number) =>
    `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`;
  const body = [
    paragraph('Soup', '<w:pStyle w:val="berschrift1"/>'),
    paragraph('Chop', item(0)),
    paragraph('onions', item(1)),
    paragraph('Boil', item(0)),
    '<w:p><w:r><w:t>Serve </w:t></w:r><w:ins><w:r><w:t>hot</w:t></w:r></w:ins>',
    '<w:del><w:r><w:delText>cold</w:delText></w:r></w:del>',
    '<w:r><w:footnoteReference w:id="2"/></w:r>',
    '<w:hyperlink r:id="page"><w:r><w:t>recipe</w:t></w:r></w:hyperlink></w:p>',
    paragraph('Bread', '<w:pStyle w:val="Kapitel"/>'),
    `<w:tbl><w:tr><w:tc>${paragraph('Flour')}</w:tc><w:tc>${paragraph('500 g')}</w:tc></w:tr></w:tbl>`,
    paragraph('# no heading'),
  ].join('');
  const comments = `<w:comment w:id="0" w:author="A cook">${paragraph('More salt?')}</w:comment>`;
  const footnotes = `<w:footnote w:id="-1" w:type="separator"/><w:footnote w:id="2">${paragraph('With a lid')}<w:hyperlink r:id="page"><w:t>lids</w:t></w:hyperlink></w:footnote>`;
  save('recipe.docx', wordOf(body, { comments, footnotes, header: paragraph('Kitchen manual') }));
  const text: string = await ask('recipe.docx');
  expect(text).toContain('1 table, 0 images, 1 comment, 2 tracked changes, shown as accepted');
  const lines = text.split('\n').map((line) => line.replace(/^\s*\d+ \| /, ''));
  for (const line of [
    '# Soup',
    '1. Chop',
    '   - onions',
    '2. Boil',
    'Serve hot[^2][recipe](https://example.org/soup)',
    '# Bread',
    '| Flour | 500 g |',
    '\\# no heading',
    '[^2]: With a lid [lids](https://example.org/footnotes)',
    '- A cook: More salt?',
  ])
    expect(lines).toContain(line);
  expect(text).toContain('at the top or bottom of its pages: "Kitchen manual"');
  expect(text).not.toContain('cold');
  expect(await ask('recipe.docx#Bread')).toMatchObject({
    entries: [{ value: expect.stringContaining('500 g') }],
  });
});

test('a cell over two columns keeps the cells behind it in their place', async () => {
  const wide = `<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${paragraph('Dish')}</w:tc>`;
  const rest = `<w:tc>${paragraph('Price')}</w:tc>`;
  save('wide.docx', wordOf(`<w:tbl><w:tr>${wide}${rest}</w:tr></w:tbl>`));
  expect(await ask('wide.docx')).toContain('| Dish |  | Price |');
});

test('a presentation reads as one section for each slide, in the order they are shown', async () => {
  const shape = (text: string, kind = '', level = 0) =>
    `<p:sp>${kind && `<p:nvPr><p:ph type="${kind}"/></p:nvPr>`}<a:p><a:pPr lvl="${level}"/><a:r><a:t>${text}</a:t></a:r></a:p></p:sp>`;
  save(
    'menu.pptx',
    slidesOf([
      { body: shape('Starters', 'ctrTitle') + shape('soup') + shape('1', 'sldNum') },
      { body: shape('Mains', 'title') + shape('stew', '', 1), notes: 'Praise the stew' },
    ]),
  );
  const text = await ask('menu.pptx');
  expect(text).toMatch(
    /2 slides.*# Slide 1: Starters.*- soup.*# Slide 2: Mains.* {3}- stew.*Notes:.*Praise the stew/s,
  );
  expect(text).not.toContain('- 1\n');
});

test('a PDF file reads as Markdown with a section for each page', async () => {
  const pages = ['Soup', 'Bread'].map((title) => ({
    title,
    text: `How to make ${title.toLowerCase()} with a little salt and a lot of patience`,
  }));
  save('manual.pdf', pdfOf(pages));
  const text = await ask('manual.pdf');
  expect(text).toContain('PDF file, 2 pages, 0 images');
  expect(text).toContain('title: Kitchen manual, author: A cook');
  expect(text).toMatch(/# Page 1.*## Soup.*How to make soup.*# Page 2.*## Bread/s);
  expect(await ask('manual.pdf:Page 2')).toMatchObject({
    entries: [{ value: expect.stringContaining('How to make bread') }],
  });
  expect(await ask('manual.pdf?patience')).toContain('2 lines match');
  expect(await ask('manual.pdf', { question: 'how do I make bread' })).toContain('Page 2 > Bread');

  save('scan.pdf', pdfOf([{ title: '', text: '' }]));
  expect(await ask('scan.pdf')).toContain('its pages are probably pictures');
  save('mixed.pdf', pdfOf([...pages, { title: '', text: '' }]));
  expect(await ask('mixed.pdf')).toContain('perhaps a picture or empty: page 3.');
  // > The second page of the list is no page any more.
  const second = /\/Kids\[\d+ 0 R (\d+) 0 R/.exec(pdfOf(pages).toString('latin1'))![1];
  const broken = pdfOf(pages).toString('latin1').replace(`${second} 0 obj`, `${second} 0 obx`);
  save('broken.pdf', Buffer.from(broken, 'latin1'));
  const read = await ask('broken.pdf');
  expect(read).toContain('How to make soup');
  expect(read).toContain('Damaged and not read: page 2.');
});

// -- Archives and weights

test('an archive works like a folder, also for a file of another kind inside', async () => {
  const code = 'def bake(bread):\n    return bread\n\n\ndef boil(soup):\n    return soup\n';
  const deep = `${'deep/'.repeat(25)}note.txt`;
  const contents = {
    'kitchen/oven.py': code,
    'kitchen/photo.png': pngOf(8, 4),
    'kitchen-1.0.dist-info/METADATA': 'Name: kitchen\nVersion: 1.0\n',
    [deep]: 'salt\n',
  };
  for (const [file, bytes] of [
    ['kitchen.whl', zipOf(contents)],
    ['kitchen.tar', tarOf(contents)],
    ['kitchen.tgz', gzipSync(tarOf(contents))],
  ] as const) {
    save(file, bytes);
    const list = await ask(file);
    expect(list).toContain('4 files');
    expect(list).toContain(`kitchen/oven.py ${code.length}`);
    expect(list).toContain(`${deep} 5`);
    expect(await ask(file, { paths: ['kitchen/**'] })).not.toContain('METADATA');
    expect(await ask(`${file}:METADATA`)).toContain('Version: 1.0');
    const boil = await ask(`${file}:kitchen/oven.py:boil`);
    expect(boil).toContain('def boil(soup)');
    expect(boil).not.toContain('bake');
    expect(await ask(`${file}?return soup`)).toContain(`${file}:kitchen/oven.py:5-6 boil`);
    expect(await ask(`${file}:kitchen/photo.png`)).toContain('PNG image, 8 × 4 pixels');
    expect(await ask(`${file}:menu.py`)).toContain('holds no file "menu.py"');
    expect(await ask(file, { question: 'how does it boil soup' })).toContain('def boil(soup)');
  }
  save('data.zip', zipOf({ 'menu.json': '{"dishes":{"soup":4}}', 'orders.xlsx': orders }));
  expect(await ask('data.zip:menu.json:dishes.soup')).toMatchObject({ entries: [{ value: 4 }] });
  expect(await ask('data.zip:menu.json', { paths: ['dishes.soup'] })).toMatchObject({
    entries: [{ value: 4 }],
  });
  expect(await ask('data.zip:orders.xlsx', { paths: ['Notes'] })).toContain('[1,7,8]');
  save('notes.json.gz', gzipSync('{"salt":"sea"}'));
  expect(await ask('notes.json.gz:salt')).toMatchObject({ entries: [{ value: 'sea' }] });
});

test('a search in an archive says what it left out', async () => {
  save(
    'mixed.zip',
    zipOf({ 'a.txt': 'salt\n', 'large.txt': 'salt\n'.repeat(200_000), '.env': 'salt=1\n' }),
  );
  const answer = await ask('mixed.zip?salt');
  expect(answer).toContain('mixed.zip:a.txt: 1 line');
  expect(answer).toContain('Not searched: 2 files inside');
  expect(await ask('mixed.zip', { question: 'where is salt' })).toContain('Not searched: 2 files');
  const far = `${'deep/'.repeat(25)}note.txt`;
  save(
    'links.tar',
    tarOf({ 'a.txt': 'salt\n' }, { 'b.txt': 'a.txt', [far]: far.replace('note', 'salt') }),
  );
  const links = await ask('links.tar');
  expect(links).toContain('  b.txt → a.txt\n');
  expect(links).toContain(`  ${far} → ${far.replace('note', 'salt')}\n`);
  expect(await ask('links.tar:b.txt')).toContain('b.txt is a link to a.txt');
  expect(await ask('links.tar?salt')).not.toContain('Not searched');
  const cut = tarOf({ 'a.txt': 'salt'.repeat(1_000) }).subarray(0, 1_024);
  save('cut.tar', cut);
  expect(await ask('cut.tar:a.txt')).toContain('not a complete tar archive');
});

test('only the header of a weights file is read', async () => {
  const tensor = (shape: number[]) => ({ dtype: 'F16', shape, data_offsets: [0, 8] });
  const weights = safetensorsOf({
    __metadata__: { steps: '300' },
    'layers.0.weight': tensor([4, 8]),
    'layers.1.weight': tensor([4, 8]),
    'head.bias': tensor([8]),
  });
  save('oven.safetensors', weights);
  save(
    'oven.zip',
    zipOf({ 'oven.safetensors': weights, 'cut.safetensors': weights.subarray(0, 9) }),
  );
  const about = await ask('oven.safetensors');
  expect(about).toContain('3 tensors with 72 values, F16 ×3');
  expect(about).toContain('steps: 300');
  expect(about).toContain('layers.*.weight F16 ×2: [4, 8]');
  expect(about).toContain('head.bias F16 [8]');
  expect(await ask('oven.zip:oven.safetensors')).toBe(
    about.replace('oven.safetensors', 'oven.zip:oven.safetensors'),
  );
  expect(await ask('oven.zip:cut.safetensors')).toContain('not a complete safetensors file');
});

// -- Files that cannot be read

test('a damaged, protected or unknown file is an answer', async () => {
  save('cut.xlsx', orders.subarray(0, 300));
  expect(await ask('cut.xlsx')).toContain('not a complete ZIP file');
  save('cut.png', pngOf(8, 4).subarray(0, 20));
  expect(await ask('cut.png')).toStartWith('cut.png: ');
  save('cut.pdf', '%PDF-1.4\nnothing');
  expect(await ask('cut.pdf')).toStartWith('cut.pdf: ');
  save('cut.sqlite', 'SQLite format 3\0broken');
  expect(await ask('cut.sqlite')).toContain('SQLite says');
  save('cut.tgz', gzipSync(tarOf({ 'a.txt': 'salt' })).subarray(0, 40));
  expect(await ask('cut.tgz')).toContain('gzip');
  save('locked.zip', zipOf({ 'a.txt': 'salt' }, { isEncrypted: true }));
  expect(await ask('locked.zip:a.txt')).toContain('protected with a password');
  save('huge.safetensors', Buffer.from([255, 255, 255, 255, 255, 0, 0, 0, 123]));
  expect(await ask('huge.safetensors')).toContain('not a complete safetensors file');
  save('pointer.safetensors', 'version https://git-lfs.github.com/spec/v1\nsize 12\n');
  expect(await ask('pointer.safetensors')).toContain('size 12');
  save('thing.bin', Buffer.from([1, 2, 0, 3]));
  expect(await ask('thing.bin')).toMatch(/thing\.bin is not a text file\. It has 4 bytes.*sha256/);
});

test('a file that unpacks to far more than it seems is refused', async () => {
  const bomb = zipOf({ 'a.txt': Buffer.alloc(60 * 1024 * 1024) });
  expect(bomb.length).toBeLessThan(1024 * 1024);
  save('bomb.zip', bomb);
  expect(await ask('bomb.zip:a.txt')).toContain('too large');
  // > An entry can also state a smaller size than it has.
  const lie = zipOf({ 'a.txt': Buffer.alloc(1_000_000) });
  lie.writeUInt32LE(10, lie.indexOf('PK\x01\x02') + 24);
  save('lie.zip', lie);
  expect(await ask('lie.zip:a.txt')).toContain('not a complete ZIP file');
});

test('a file that is packed twice, or unpacks to itself, ends with an answer', async () => {
  save('twice.gz', gzipSync(gzipSync('salt')));
  expect(await ask('twice.gz')).toContain('packed twice with gzip');
});

test('a table answers a question with what it holds, also when many calls come at once', async () => {
  const question = 'which dish costs most';
  expect(await ask('orders.xlsx', { question })).toContain('Sheet "Open orders": 3 rows');
  const answers = await Promise.all(Array.from({ length: 9 }, () => ask('orders.xlsx:Notes')));
  for (const answer of answers) expect(answer).toContain('[1,7,8]');
});

test('a relative path and its part belong to the checkout that the call names', async () => {
  const other = mkdtempSync(path.join(tmpdir(), 'pantry-binary-'));
  try {
    writeFileSync(path.join(other, 'elsewhere.xlsx'), orders);
    expect(await ask('elsewhere.xlsx:Notes', { checkout: other })).toContain('[1,7,8]');
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('several files of different kinds are answered in one call', async () => {
  save('a.png', pngOf(2, 2));
  save('a.json', '{"salt":1}');
  save('recipe.txt', 'stir\n');
  const answer = await ask(['a.png', 'a.json', 'recipe.txt', 'orders.xlsx:Notes']);
  expect(answer).toMatch(/2 × 2 pixels.*"salt":1.*stir.*\[1,7,8\]/s);
});
