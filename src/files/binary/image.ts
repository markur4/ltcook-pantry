/** Reads what a picture says about itself. The pixels stay unread. */
import { inflateSync } from 'node:zlib';
import { brief, checksum, invalid, sizeText, type Converted } from './converted.js';
import { readExif } from './exif.js';

interface Picture {
  format: string;
  width: number;
  height: number;
  /** Such as `8-bit RGB`. */
  colors?: string | undefined;
  frames?: number;
  isAnimated?: boolean;
  hasProfile?: boolean;
  text: Record<string, unknown>;
  exif: Record<string, unknown>;
}

const MOST_TEXT = 50 * 1024 * 1024;
/** Characters of one value, or of one node of a ComfyUI graph, in the first answer. */
const SHOWN = 200;
/** An embedded text gets more room, because other programs write all their settings into one. */
const SHOWN_TEXT = 800;

export function readImage(bytes: Buffer): Converted {
  let picture: Picture;
  try {
    picture = pictureOf(bytes);
  } catch (error) {
    // > A cut file ends before its sizes do.
    if (error instanceof RangeError) throw invalid('image');
    throw error;
  }
  const { format, width, height, colors, frames, isAnimated, hasProfile, text, exif } = picture;
  const has = (value: object) => Object.keys(value).length > 0;
  const kind = [
    `${format} image`,
    `${width} × ${height} pixels`,
    ...(colors ? [colors] : []),
    ...(frames ? [`${frames} frames`] : isAnimated ? ['animated'] : []),
    ...(hasProfile ? ['color profile'] : []),
    sizeText(bytes.length),
  ].join(', ');
  return {
    facts: [
      kind,
      checksum(bytes),
      ...(has(exif) ? ['EXIF:', ...Object.entries(exif).map(shown)] : []),
      ...(has(text) ? ['Embedded text:', ...Object.entries(text).flatMap(described)] : []),
      ...(has(text) || has(exif)
        ? [
            `Read a value with \`paths\`, such as ${exampleOf(text, exif)}, or search with \`match\`.`,
          ]
        : ['It holds no embedded text and no EXIF data.']),
      'To see the picture, open it with Read.',
    ],
    format: 'json',
    text: JSON.stringify(
      {
        ...{ format, width, height, colors, frames },
        ...(has(text) ? { text } : {}),
        ...(has(exif) ? { exif } : {}),
      },
      null,
      1,
    ),
  };
}

function exampleOf(text: Record<string, unknown>, exif: Record<string, unknown>): string {
  const [name] = Object.keys(text);
  if (name === undefined) return `\`exif.${Object.keys(exif)[0]}\``;
  const [node] = nodesOf(text[name]);
  const start = /^\w+$/.test(name) ? `text.${name}` : `text[${JSON.stringify(name)}]`;
  return node ? `\`${start}["${node.id}"].inputs\`` : `\`${start}\``;
}

const shown = ([name, value]: [string, unknown]) =>
  `  ${name}: ${brief(typeof value === 'string' ? value : JSON.stringify(value), SHOWN)}`;

/** A text, or what its JSON holds. A graph of ComfyUI comes with the settings of each node. */
function described([name, value]: [string, unknown]): string[] {
  if (typeof value === 'string')
    return [
      `  ${name}, ${value.length.toLocaleString('en-US')} characters: ${brief(value, SHOWN_TEXT)}`,
    ];
  const nodes = nodesOf(value);
  if (nodes.length === 0) return [`  ${name}, JSON: ${brief(JSON.stringify(value), SHOWN)}`];
  return [
    `  ${name}, a ComfyUI graph with ${nodes.length} nodes:`,
    ...nodes.map(({ id, kind, inputs }) => {
      const settings = Object.entries(inputs)
        .filter(([, each]) => typeof each !== 'object')
        .map(([key, each]) => `${key}=${brief(String(each), 60)}`);
      return `    [${id}] ${brief([kind, ...settings].join(' '), SHOWN)}`;
    }),
  ];
}

/** The nodes of a graph that ComfyUI ran. Its links between nodes are lists, and the settings are not. */
function nodesOf(graph: unknown): { id: string; kind: string; inputs: object }[] {
  if (typeof graph !== 'object' || graph === null || Array.isArray(graph)) return [];
  return Object.entries(graph).flatMap(([id, node]) => {
    const { class_type: kind, inputs } = (node ?? {}) as { class_type?: unknown; inputs?: unknown };
    return typeof kind === 'string' && typeof inputs === 'object' && inputs !== null
      ? [{ id, kind, inputs }]
      : [];
  });
}

/** A text by its name. JSON inside is read too, so that `paths` reaches its values. */
function addText(text: Record<string, unknown>, name: string, value: string): void {
  // > ComfyUI writes `prompt:{…}` into an EXIF field of a WebP file.
  const own = /^(prompt|workflow):(?=[{[])/i.exec(value);
  const [key, source] = own ? [own[1]!.toLowerCase(), value.slice(own[0].length)] : [name, value];
  let free = key;
  for (let at = 2; free in text; at++) free = `${key} (${at})`;
  text[free] = valueOf(source);
}

function valueOf(source: string): unknown {
  if (!/^\s*[{[]/.test(source)) return source;
  try {
    return JSON.parse(source);
  } catch {
    // > It may still be the JSON of Python, which writes NaN.
  }
  try {
    // > The same word inside of a text stays as it is.
    const written = source.replace(/"(?:[^"\\]|\\.)*"|-?\bInfinity\b|\bNaN\b/g, (found) =>
      found.startsWith('"') ? found : 'null',
    );
    return JSON.parse(written);
  } catch {
    return source;
  }
}

function pictureOf(bytes: Buffer): Picture {
  if (bytes.readUInt32BE(0) === 0x89504e47) return readPng(bytes);
  if (bytes.readUInt16BE(0) === 0xffd8) return readJpeg(bytes);
  if (bytes.toString('latin1', 0, 3) === 'GIF')
    return {
      ...{ format: 'GIF', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) },
      isAnimated: bytes.includes('NETSCAPE2.0', 0, 'latin1'),
      ...{ text: {}, exif: {} },
    };
  return readWebp(bytes);
}

function readPng(bytes: Buffer): Picture {
  const picture: Picture = {
    ...{ format: 'PNG', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
    colors: `${bytes[24]}-bit ${['gray', '', 'RGB', 'palette', 'gray with alpha', '', 'RGBA'][bytes[25]!] ?? ''}`,
    ...{ text: {}, exif: {} },
  };
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString('latin1', at + 4, at + 8);
    const data = bytes.subarray(at + 8, at + 8 + length);
    at += length + 12;
    const name = data.toString('latin1', 0, Math.max(0, data.indexOf(0)));
    const rest = data.subarray(name.length + 1);
    if (kind === 'tEXt') addText(picture.text, name, utf8Or1(rest));
    else if (kind === 'zTXt') addText(picture.text, name, utf8Or1(unpacked(rest.subarray(1))));
    else if (kind === 'iTXt') addText(picture.text, name, internationalText(rest));
    else if (kind === 'acTL') picture.frames = data.readUInt32BE(0);
    else if (kind === 'iCCP') picture.hasProfile = true;
    else if (kind === 'eXIf') addExif(picture, data);
    else if (kind === 'IEND') break;
  }
  return picture;
}

/** The standard says Latin-1 here, and many programs write UTF-8. */
function utf8Or1(data: Buffer): string {
  const text = data.toString('utf8');
  return text.includes('�') ? data.toString('latin1') : text;
}

const unpacked = (data: Buffer) => {
  try {
    return inflateSync(data, { maxOutputLength: MOST_TEXT });
  } catch {
    return Buffer.from('[This text cannot be unpacked.]');
  }
};

/** Two bytes about packing, a language, a translated name, and the text. */
function internationalText(rest: Buffer): string {
  const language = rest.indexOf(0, 2);
  const translated = rest.indexOf(0, language + 1);
  const text = rest.subarray(translated + 1);
  return (rest[0] === 1 ? unpacked(text) : text).toString('utf8');
}

const XMP = 'http://ns.adobe.com/xap/1.0/\0';

function readJpeg(bytes: Buffer): Picture {
  const picture: Picture = { format: 'JPEG', width: 0, height: 0, text: {}, exif: {} };
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) throw invalid('image');
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at++; // < Any number of these may fill the space before a marker.
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // < The pixels start here.
    const data = bytes.subarray(at + 4, at + 2 + bytes.readUInt16BE(at + 2));
    at += 2 + bytes.readUInt16BE(at + 2);
    const isSize = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSize) {
      picture.height = data.readUInt16BE(1);
      picture.width = data.readUInt16BE(3);
      const colors = { 1: 'gray', 3: 'color', 4: 'CMYK' }[data[5]!] ?? `${data[5]} channels`;
      picture.colors = `${data[0]}-bit ${colors}`;
    } else if (marker === 0xfe) addText(picture.text, 'comment', utf8Or1(data));
    else if (marker === 0xe2 && data.toString('latin1', 0, 11) === 'ICC_PROFILE')
      picture.hasProfile = true;
    else if (marker === 0xe1 && data.toString('latin1', 0, 4) === 'Exif') addExif(picture, data);
    else if (marker === 0xe1 && data.toString('latin1', 0, XMP.length) === XMP)
      addText(picture.text, 'xmp', data.toString('utf8', XMP.length));
  }
  if (picture.width === 0) throw invalid('image');
  return picture;
}

function readWebp(bytes: Buffer): Picture {
  const picture: Picture = { format: 'WebP', width: 0, height: 0, text: {}, exif: {} };
  for (let at = 12; at + 8 <= bytes.length;) {
    const kind = bytes.toString('latin1', at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const data = bytes.subarray(at + 8, at + 8 + length);
    at += 8 + length + (length % 2);
    if (kind === 'VP8X') {
      picture.width = data.readUIntLE(4, 3) + 1;
      picture.height = data.readUIntLE(7, 3) + 1;
      picture.isAnimated = (data[0]! & 2) !== 0;
      picture.hasProfile = (data[0]! & 32) !== 0;
    } else if (kind === 'VP8 ' && picture.width === 0) {
      picture.width = data.readUInt16LE(6) & 0x3fff;
      picture.height = data.readUInt16LE(8) & 0x3fff;
    } else if (kind === 'VP8L' && picture.width === 0) {
      const sizes = data.readUInt32LE(1);
      picture.width = (sizes & 0x3fff) + 1;
      picture.height = ((sizes >>> 14) & 0x3fff) + 1;
    } else if (kind === 'EXIF') addExif(picture, data);
    else if (kind === 'XMP ') addText(picture.text, 'xmp', data.toString('utf8'));
    if (kind === 'VP8L') picture.colors = 'lossless';
  }
  if (picture.width === 0) throw invalid('image');
  return picture;
}

/** Programs that make pictures put whole texts into fields of a camera, so long ones count as text. */
function addExif(picture: Picture, data: Buffer): void {
  for (const [name, value] of Object.entries(readExif(data))) {
    const isText = typeof value === 'string' && (value.length > SHOWN || /^\w+:[{[]/.test(value));
    if (isText) addText(picture.text, name, value);
    else picture.exif[name] = value;
  }
}
