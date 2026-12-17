/** Reads the text of a PDF file as Markdown, with one section for each page. */
import { getDocumentProxy } from 'unpdf';
import { plural } from '../../code/outline.js';
import { InspectParseError } from '../inspect/parse-error.js';
import { brief, invalid, plainLine, type Converted } from './converted.js';

/** A line counts as a heading when its letters are so much larger than most of the text. */
const LARGER = 1.15;
const LONGEST_HEADING = 120;
/** Headings below the page, from the largest letters to the smallest. */
const LEVELS = ['##', '###', '####'];
const MOST_OUTLINE = 200;
/** Numbers of pages in one list. */
const MOST_PAGES = 20;

interface Line {
  text: string;
  size: number;
  /** Whether more space than usual stands above it. */
  isApart: boolean;
}

type Document = Awaited<ReturnType<typeof getDocumentProxy>>;

export async function readPdf(bytes: Buffer): Promise<Converted> {
  const images = imagesOf(bytes); // < The parser takes the bytes over, so this comes first.
  let document: Document;
  try {
    document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  } catch (error) {
    if ((error as Error).name === 'PasswordException')
      throw new InspectParseError('encrypted', 'The PDF file is protected with a password.');
    throw invalid('PDF file');
  }
  const pages: Line[][] = [];
  const damaged: number[] = [];
  for (let number = 1; number <= document.numPages; number++)
    try {
      const page = await document.getPage(number);
      pages.push(textLines((await page.getTextContent()).items));
      page.cleanup();
    } catch {
      pages.push([]);
      damaged.push(number);
    }
  if (damaged.length === document.numPages) throw invalid('PDF file');
  const letters = pages.flat().reduce((sum, { text }) => sum + text.length, 0);
  const headingOf = headingsIn(pages.flat());
  const text = pages
    .map((lines, at) =>
      [
        `# Page ${at + 1}`,
        '',
        ...lines.flatMap((line) => {
          const mark = headingOf(line);
          if (mark) return ['', `${mark} ${line.text}`, ''];
          return [...(line.isApart ? [''] : []), plainLine(line.text)];
        }),
        '',
      ].join('\n'),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  const { info } = (await document.getMetadata()) as { info: Record<string, unknown> };
  const named = { Title: 'title', Author: 'author', Creator: 'made with', CreationDate: 'created' };
  const properties = Object.entries(named).flatMap(([key, label]) => {
    const value = info[key];
    if (typeof value !== 'string' || value.trim() === '') return [];
    const date = /^D:(\d{4})(\d\d)(\d\d)/.exec(value);
    return [`${label}: ${date ? date.slice(1).join('-') : brief(value, 120)}`];
  });
  const outline = await outlineOf(document);
  const empty = pages.flatMap((lines, at) =>
    lines.length === 0 && !damaged.includes(at + 1) ? [at + 1] : [],
  );
  return {
    facts: [
      `PDF file, ${plural(document.numPages, 'page')}, ${plural(images, 'image')}, ${plural(letters, 'character')} of text`,
      ...(properties.length > 0 ? [properties.join(', ')] : []),
      ...(letters < document.numPages * 10
        ? ['It holds almost no text, so its pages are probably pictures, which are not read here.']
        : empty.length > 0
          ? [`Without text, so perhaps a picture or empty: ${pagesText(empty)}.`]
          : []),
      ...(damaged.length > 0 ? [`Damaged and not read: ${pagesText(damaged)}.`] : []),
      ...(outline.length > 0 ? ['Its table of contents:', ...outline] : []),
    ],
    format: 'markdown',
    text,
  };
}

function pagesText(numbers: readonly number[]): string {
  const more = numbers.length - MOST_PAGES;
  return `${numbers.length === 1 ? 'page' : 'pages'} ${numbers.slice(0, MOST_PAGES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/**
 * Pictures stand in the file by their own names, which no packing hides. A mask for transparency is
 * stored as one too, and belongs to its picture.
 */
function imagesOf(bytes: Buffer): number {
  const source = bytes.toString('latin1');
  const all = source.match(/\/Subtype\s*\/Image\b/g)?.length ?? 0;
  const masks = new Set(source.match(/\/SMask\s+\d+\s+\d+\s+R/g)).size;
  return Math.max(0, all - masks);
}

type Item = Awaited<
  ReturnType<Awaited<ReturnType<Document['getPage']>>['getTextContent']>
>['items'][number];

function textLines(items: readonly Item[]): Line[] {
  const lines: Line[] = [];
  let parts: { text: string; size: number }[] = [];
  let top: number | undefined;
  let before: { at: number; size: number } | undefined;
  const end = () => {
    const text = parts
      .map((part) => part.text)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    // > One raised letter must not make a heading of its line.
    const size = sizeOfMost(parts);
    if (text !== '' && top !== undefined) {
      const isApart =
        before !== undefined && Math.abs(before.at - top) > 1.6 * Math.max(size, before.size);
      lines.push({ text, size, isApart });
      before = { at: top, size };
    }
    parts = [];
    top = undefined;
  };
  for (const item of items) {
    if (!('str' in item)) continue;
    if (item.str !== '') {
      parts.push({ text: item.str, size: item.height });
      if (item.str.trim() !== '') top ??= (item.transform as number[])[5];
    }
    if (item.hasEOL) end();
  }
  end();
  return lines;
}

/** The size of the letters that most of the text has. */
function sizeOfMost(parts: readonly { text: string; size: number }[]): number {
  const counts = new Map<number, number>();
  for (const { text, size } of parts) {
    const rounded = Math.round(size * 2) / 2;
    if (rounded > 0) counts.set(rounded, (counts.get(rounded) ?? 0) + text.trim().length);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

function headingsIn(lines: readonly Line[]): (line: Line) => string | undefined {
  const usual = sizeOfMost(lines);
  const mayBe = ({ text, size }: Line) =>
    usual > 0 && size >= usual * LARGER && text.length <= LONGEST_HEADING && /\p{L}/u.test(text);
  const sizes = [...new Set(lines.filter(mayBe).map(({ size }) => size))].sort((a, b) => b - a);
  return (line) =>
    mayBe(line) ? LEVELS[Math.min(sizes.indexOf(line.size), LEVELS.length - 1)] : undefined;
}

type Outline = NonNullable<Awaited<ReturnType<Document['getOutline']>>>;

/** The table of contents that the file brings along, with the page of each entry. */
async function outlineOf(document: Document): Promise<string[]> {
  const lines: string[] = [];
  const add = async (entries: Outline, depth: number): Promise<void> => {
    for (const { title, dest, items } of entries) {
      if (lines.length >= MOST_OUTLINE) return;
      const place = typeof dest === 'string' ? await document.getDestination(dest) : dest;
      const page = await Promise.resolve(place?.[0])
        .then((first) =>
          typeof first === 'object' && first ? document.getPageIndex(first) : undefined,
        )
        .catch(() => undefined);
      lines.push(
        `${'  '.repeat(depth + 1)}${brief(title, 120)}${page === undefined ? '' : `, page ${page + 1}`}`,
      );
      await add(items as Outline, depth + 1);
    }
  };
  await add((await document.getOutline()) ?? [], 0);
  return lines;
}
