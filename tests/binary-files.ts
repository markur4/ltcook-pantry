/** Builds small binary files for the tests, so that the repository holds none. */
import { deflateRawSync, deflateSync } from 'node:zlib';

type Contents = Record<string, string | Buffer>;

/** A ZIP file. Every second entry is stored, and the others are packed. */
export function zipOf(contents: Contents, { isEncrypted = false } = {}): Buffer {
  const files: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  Object.entries(contents).forEach(([name, content], index) => {
    const bytes = Buffer.from(content);
    const isPacked = index % 2 === 0;
    const data = isPacked ? deflateRawSync(bytes) : bytes;
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(isEncrypted ? 1 : 0, 2);
    shared.writeUInt16LE(isPacked ? 8 : 0, 4);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(bytes.length, 18);
    shared.writeUInt16LE(Buffer.byteLength(name), 22);
    const file = Buffer.concat([Buffer.from('PK\x03\x04'), shared, Buffer.from(name), data]);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    list.push(
      Buffer.concat([Buffer.from('PK\x01\x02\x14\0', 'latin1'), shared, place, Buffer.from(name)]),
    );
    files.push(file);
    offset += file.length;
  });
  const listed = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, listed, end]);
}

/** @param links Names of links, and what they point to. */
export function tarOf(contents: Contents, links: Record<string, string> = {}): Buffer {
  const blocks = Object.entries(contents).flatMap(([name, content]) => {
    const bytes = Buffer.from(content);
    const isLong = name.length > 100;
    return [
      ...(isLong ? [tarHead('././@LongLink', name.length + 1, 'L'), padded(`${name}\0`)] : []),
      tarHead(name.slice(0, 100), bytes.length, '0'),
      padded(bytes),
    ];
  });
  const linked = Object.entries(links).flatMap(([name, target]) => {
    const long = (text: string, kind: string) =>
      text.length > 100
        ? [tarHead('././@LongLink', text.length + 1, kind), padded(`${text}\0`)]
        : [];
    const head = tarHead(name.slice(0, 100), 0, '2', target.slice(0, 100));
    return [...long(name, 'L'), ...long(target, 'K'), head];
  });
  return Buffer.concat([...blocks, ...linked, Buffer.alloc(1_024)]);
}

function tarHead(name: string, size: number, kind: string, target = ''): Buffer {
  const head = Buffer.alloc(512);
  head.write(name, 0);
  head.write(target, 157);
  head.write(size.toString(8).padStart(11, '0'), 124);
  head.write(kind, 156);
  head.write('ustar\x0000', 257, 'latin1');
  return head;
}

function padded(content: string | Buffer): Buffer {
  const bytes = Buffer.from(content);
  return Buffer.concat([bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

/** @param texts What programs write beside the pixels, by name. */
export function pngOf(width: number, height: number, texts: Record<string, string> = {}): Buffer {
  const chunk = (kind: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(kind), data, Buffer.alloc(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    ...Object.entries(texts).map(([name, text]) => chunk('tEXt', Buffer.from(`${name}\0${text}`))),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A JPEG file with a camera's note about who made it and how it is turned. */
export function jpegOf(width: number, height: number, camera: string): Buffer {
  const segment = (marker: number, data: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  const name = Buffer.from(`${camera}\0`);
  const exif = Buffer.alloc(8 + 2 + 24 + 4);
  exif.write('II*\0', 'latin1');
  exif.writeUInt32LE(8, 4);
  exif.writeUInt16LE(2, 8);
  exif.writeUInt16LE(0x010f, 10);
  exif.writeUInt16LE(2, 12);
  exif.writeUInt32LE(name.length, 14);
  exif.writeUInt32LE(exif.length, 18);
  exif.writeUInt16LE(0x0112, 22);
  exif.writeUInt16LE(3, 24);
  exif.writeUInt32LE(1, 26);
  exif.writeUInt16LE(6, 30);
  const frame = Buffer.from([8, 0, 0, 0, 0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), exif, name])),
    segment(0xc0, frame),
    Buffer.from([0xff, 0xd9]),
  ]);
}

export function safetensorsOf(header: object): Buffer {
  const text = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(text.length));
  return Buffer.concat([length, text, Buffer.alloc(64)]);
}

/** A PDF file with one large line and one normal line on each page. */
export function pdfOf(pages: readonly { title: string; text: string }[]): Buffer {
  const kids = pages.map((_, at) => `${5 + at * 2} 0 R`).join(' ');
  const font = '/Resources<</Font<</F1 3 0 R>>>>';
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${pages.length}/Kids[${kids}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    '<</Title(Kitchen manual)/Author(A cook)>>',
    ...pages.flatMap(({ title, text }, at) => {
      const drawn = `BT /F1 24 Tf 50 700 Td (${title}) Tj /F1 11 Tf 0 -40 Td (${text}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${6 + at * 2} 0 R${font}>>`,
        `<</Length ${drawn.length}>>stream\n${drawn}\nendstream`,
      ];
    }),
  ];
  let text = '%PDF-1.4\n';
  const offsets = objects.map((object, at) => {
    const offset = text.length;
    text += `${at + 1} 0 obj${object}endobj\n`;
    return offset;
  });
  const table = text.length;
  const list = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${list}`;
  text += `trailer<</Size ${objects.length + 1}/Root 1 0 R/Info 4 0 R>>\n`;
  text += `startxref\n${table}\n%%EOF`;
  return Buffer.from(text, 'latin1');
}

type Targets = Record<string, [kind: string, target: string]>;

const KIND = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The part that says which other parts a part uses. */
const links = (targets: Targets) =>
  `<Relationships>${Object.entries(targets)
    .map(([id, [kind, to]]) => {
      const mode = to.startsWith('http') ? ' TargetMode="External"' : '';
      return `<Relationship Id="${id}" Type="${KIND}/${kind}" Target="${to}"${mode}/>`;
    })
    .join('')}</Relationships>`;

const office = (main: string, parts: Contents) =>
  zipOf({ '_rels/.rels': links({ rId1: ['officeDocument', main] }), ...parts });

const listed = <Item>(
  items: readonly Item[],
  targetOf: (item: Item, at: number) => [string, string],
): Targets => Object.fromEntries(items.map((item, at) => [`rId${at + 1}`, targetOf(item, at)]));

/**
 * A workbook. The cells of each sheet stand as XML, because a test is about how they are written.
 * @param texts The texts that cells of the type `s` point to.
 */
export function workbookOf(sheets: Record<string, string>, texts: readonly string[] = []): Buffer {
  const names = Object.keys(sheets);
  const sheetsIn = names
    .map((name, at) => `<sheet name="${name}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`)
    .join('');
  return office('xl/workbook.xml', {
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets>${sheetsIn}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': links({
      ...listed(names, (_, at) => ['worksheet', `worksheets/sheet${at + 1}.xml`]),
      texts: ['sharedStrings', 'sharedStrings.xml'],
      styles: ['styles', 'styles.xml'],
    }),
    'xl/sharedStrings.xml': `<sst>${texts.map((text) => `<si>${text}</si>`).join('')}</sst>`,
    'xl/styles.xml':
      '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="dd/mm/yyyy"/>' +
      '<numFmt numFmtId="171" formatCode="0&quot; days&quot;"/></numFmts>' +
      '<cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="22"/>' +
      '</cellXfs></styleSheet>',
    ...Object.fromEntries(
      names.map((name, at) => [
        `xl/worksheets/sheet${at + 1}.xml`,
        `<worksheet><sheetData>${sheets[name]}</sheetData></worksheet>`,
      ]),
    ),
  });
}

interface WordParts {
  comments?: string;
  footnotes?: string;
  header?: string;
}

/**
 * @param body The paragraphs and tables as XML.
 * @param parts Others as XML. In each of them, `page` links to `https://example.org/<name of the part>`.
 */
export function wordOf(body: string, parts: WordParts = {}) {
  const extra = Object.entries(parts);
  return office('word/document.xml', {
    'word/document.xml': `<w:document xmlns:w="w" xmlns:r="r"><w:body>${body}</w:body></w:document>`,
    'word/_rels/document.xml.rels': links({
      styles: ['styles', 'styles.xml'],
      lists: ['numbering', 'numbering.xml'],
      page: ['hyperlink', 'https://example.org/soup'],
      ...Object.fromEntries(extra.map(([name]) => [name, [name, `${name}.xml`]])),
    }),
    // > A German Word names its styles in German, and only `w:name` stays the same.
    'word/styles.xml':
      '<w:styles xmlns:w="w">' +
      '<w:style w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style>' +
      '<w:style w:styleId="Kapitel"><w:name w:val="Kapitel"/><w:basedOn w:val="berschrift1"/></w:style>' +
      '</w:styles>',
    'word/numbering.xml':
      '<w:numbering xmlns:w="w"><w:abstractNum w:abstractNumId="0">' +
      '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>' +
      '<w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    ...Object.fromEntries(
      extra.flatMap(([name, xml]) => [
        [`word/${name}.xml`, `<w:${name} xmlns:w="w" xmlns:r="r">${xml}</w:${name}>`],
        [
          `word/_rels/${name}.xml.rels`,
          links({ page: ['hyperlink', `https://example.org/${name}`] }),
        ],
      ]),
    ),
  });
}

/** A presentation. Its slides stand in the file in the opposite order of how they are shown. */
export function slidesOf(slides: readonly { body: string; notes?: string }[]): Buffer {
  const number = (at: number) => slides.length - at;
  const order = slides.map((_, at) => `<p:sldId id="${256 + at}" r:id="rId${at + 1}"/>`).join('');
  const parts: Contents = {
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>${order}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': links(
      listed(slides, (_, at) => ['slide', `slides/slide${number(at)}.xml`]),
    ),
  };
  slides.forEach(({ body, notes }, at) => {
    const name = `slide${number(at)}.xml`;
    parts[`ppt/slides/${name}`] = `<p:sld xmlns:p="p" xmlns:a="a">${body}</p:sld>`;
    if (!notes) return;
    parts[`ppt/slides/_rels/${name}.rels`] = links({ n: ['notesSlide', `../notes/${name}`] });
    parts[`ppt/notes/${name}`] =
      `<p:notes xmlns:p="p" xmlns:a="a"><p:sp><a:p><a:r><a:t>${notes}</a:t></a:r></a:p></p:sp></p:notes>`;
  });
  return office('ppt/presentation.xml', parts);
}
