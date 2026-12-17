/** Reads a Word document as Markdown: headings, lists, tables, links, notes and comments. */
import { plural } from '../../code/outline.js';
import { brief, plainLine, tableText, type Converted } from './converted.js';
import {
  attribute,
  child,
  elements,
  everyWithin,
  imagesIn,
  linkOf,
  linksOf,
  partXml,
  plainText,
  propertiesOf,
  within,
  type Link,
  type Parts,
  type Xml,
} from './office.js';

/** Text that was deleted or moved away, instructions for a field, and a copy for old programs. */
const LEFT_OUT = new Set(['del', 'moveFrom', 'delText', 'instrText', 'Fallback', 'pPr', 'rPr']);

/** A document can have other headers and footers in each of its sections. */
const MOST_AROUND = 6;

interface Style {
  level?: number | undefined;
  list?: string | undefined;
}

export function readWord(parts: Parts, main: string): Converted {
  const body = within(partXml(parts, main), 'body');
  const links = linksOf(parts, main);
  const partsOf = (kind: string) =>
    [...links.values()].filter((link) => link.kind === kind).map(({ target }) => target);
  const part = (kind: string) => partXml(parts, partsOf(kind)[0] ?? '');
  // > The numbers of links count anew in each part.
  const linksIn = (kind: string) => linksOf(parts, partsOf(kind)[0] ?? '');
  const writer = new Writer(links, stylesOf(part('styles')), part('numbering'));
  if (body) writer.blocks(body);
  for (const kind of ['footnote', 'endnote'])
    writer.notes(kind, part(`${kind}s`), linksIn(`${kind}s`));
  const comments = part('comments');
  const written = comments ? [...everyWithin(comments, 'comment')] : [];
  const around = [...partsOf('header'), ...partsOf('footer')].flatMap((target) => {
    const xml = partXml(parts, target);
    const text = xml && writer.textOf(xml, linksOf(parts, target));
    return text ? [JSON.stringify(brief(text, 120))] : [];
  });
  if (written.length > 0)
    writer.lines.push(
      '# Comments',
      '',
      ...written.map(
        (each) =>
          `- ${attribute(each, 'author') ?? 'Unknown'}: ${writer.textOf(each, linksIn('comments'))}`,
      ),
    );
  const changes = body
    ? ['ins', 'del'].reduce((sum, name) => sum + [...everyWithin(body, name)].length, 0)
    : 0;
  const text = `${writer.lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
  const images = imagesIn(parts);
  return {
    facts: [
      [
        'Word document',
        plural(text.split(/\s+/).length - 1, 'word'),
        plural(writer.tables, 'table'),
        plural(images, 'image'),
        ...(written.length ? [plural(written.length, 'comment')] : []),
        ...(changes ? [`${plural(changes, 'tracked change')}, shown as accepted`] : []),
      ].join(', '),
      ...propertiesOf(parts),
      ...(around.length > 0
        ? [
            `at the top or bottom of its pages: ${[...new Set(around)].slice(0, MOST_AROUND).join(', ')}`,
          ]
        : []),
    ],
    format: 'markdown',
    text,
  };
}

/** The styles by ID. The ID differs by language, and the name of a heading never does. */
function stylesOf(styles: Xml | undefined): (id: string | undefined) => Style {
  const all = new Map(
    [...(styles ? everyWithin(styles, 'style') : [])].map((each) => [
      attribute(each, 'styleId'),
      each,
    ]),
  );
  return (id) => {
    const found: Style = {};
    // > A style takes over what it does not say from the one that it is based on.
    for (let [at, steps] = [all.get(id), 0]; at && steps < 10; steps++) {
      const name = attribute(child(at, 'name') ?? { attributes: {} }, 'val') ?? '';
      const heading = /^heading (\d)$/i.exec(name)?.[1];
      const format = child(at, 'pPr');
      found.level ??= heading ? Number(heading) : /^title$/i.test(name) ? 1 : outlineOf(format);
      found.list ??= attribute(child(child(format, 'numPr'), 'numId') ?? { attributes: {} }, 'val');
      at = all.get(attribute(child(at, 'basedOn') ?? { attributes: {} }, 'val'));
    }
    return found;
  };
}

/** The level that Word shows in its outline. Nine stands for normal text. */
function outlineOf(format: Xml | undefined): number | undefined {
  const value = attribute(child(format, 'outlineLvl') ?? { attributes: {} }, 'val');
  return value === undefined || Number(value) > 8 ? undefined : Number(value) + 1;
}

/** Word allows no more columns. */
const MOST_COLUMNS = 63;

/** How many further columns a cell covers. Without them, the cells behind it would move to the left. */
function spannedBy(cell: Xml): number {
  const span = child(child(cell, 'tcPr'), 'gridSpan');
  const columns = Number((span && attribute(span, 'val')) ?? 1);
  return columns >= 1 ? Math.min(Math.floor(columns), MOST_COLUMNS) - 1 : 0;
}

type Links = ReadonlyMap<string, Link>;

class Writer {
  readonly lines: string[] = [];
  tables = 0;
  private readonly counts = new Map<string, number[]>();
  private readonly isBullet: (list: string, level: number) => boolean;

  constructor(
    private readonly links: Links,
    private readonly styleOf: (id: string | undefined) => Style,
    numbering: Xml | undefined,
  ) {
    const all = (name: string) => [...(numbering ? everyWithin(numbering, name) : [])];
    const shapes = new Map(
      all('abstractNum').map((each) => [attribute(each, 'abstractNumId'), each]),
    );
    const lists = new Map(
      all('num').map((each) => [
        attribute(each, 'numId'),
        shapes.get(attribute(child(each, 'abstractNumId') ?? each, 'val')),
      ]),
    );
    this.isBullet = (list, level) => {
      const shape = lists.get(list);
      const levels = shape ? elements(shape).filter(({ name }) => name === 'lvl') : [];
      const format = child(
        levels.find((each) => attribute(each, 'ilvl') === String(level)),
        'numFmt',
      );
      return !format || attribute(format, 'val') === 'bullet';
    };
  }

  /** The paragraphs and tables in an element, also those that stand in a frame of their own. */
  blocks(parent: Xml): void {
    for (const each of elements(parent)) {
      if (LEFT_OUT.has(each.name)) continue;
      if (each.name === 'p') this.paragraph(each);
      else if (each.name === 'tbl') this.table(each);
      else this.blocks(each);
    }
  }

  notes(kind: string, part: Xml | undefined, links: Links): void {
    const notes = [...(part ? everyWithin(part, kind) : [])].filter(
      (each) => attribute(each, 'type') === undefined, // < The others hold only the line above the notes.
    );
    for (const each of notes)
      this.lines.push(
        `[^${kind === 'endnote' ? 'e' : ''}${attribute(each, 'id')}]: ${this.textOf(each, links)}`,
        '',
      );
  }

  private paragraph(paragraph: Xml): void {
    const format = child(paragraph, 'pPr');
    const value = (parent: Xml | undefined, name: string) =>
      attribute(child(parent, name) ?? { attributes: {} }, 'val');
    const style = this.styleOf(value(format, 'pStyle'));
    const text = plainLine(this.textOf(paragraph));
    if (text === '') return;
    const level = outlineOf(format) ?? style.level;
    const numbers = child(format, 'numPr');
    const list = value(numbers, 'numId') ?? style.list;
    if (level !== undefined) this.lines.push('', `${'#'.repeat(Math.min(level, 6))} ${text}`, '');
    else if (list !== undefined && list !== '0')
      this.lines.push(this.listed(list, Number(value(numbers, 'ilvl') ?? 0), text));
    else this.lines.push('', text, '');
  }

  private listed(list: string, level: number, text: string): string {
    const counts = (this.counts.get(list) ?? []).slice(0, level + 1);
    counts[level] = (counts[level] ?? 0) + 1;
    this.counts.set(list, counts);
    return `${'   '.repeat(level)}${this.isBullet(list, level) ? '-' : `${counts[level]}.`} ${text}`;
  }

  private table(table: Xml): void {
    this.tables++;
    const rows = elements(table)
      .filter(({ name }) => name === 'tr')
      .map((row) =>
        elements(row)
          .flatMap((each) => (each.name === 'sdt' ? [...everyWithin(each, 'tc')] : [each]))
          .filter(({ name }) => name === 'tc')
          .flatMap((cell) => [this.textOf(cell), ...Array<string>(spannedBy(cell)).fill('')]),
      );
    this.lines.push('', ...tableText(rows), '');
  }

  /** The text of an element on one line. A part beside the document brings its own links. */
  textOf(parent: Xml, links = this.links): string {
    const write = (each: Xml | string): string => {
      if (typeof each === 'string') return '';
      if (LEFT_OUT.has(each.name)) return '';
      const inside = () => each.children.map(write).join('');
      switch (each.name) {
        case 't':
          return plainText(each);
        case 'tab':
        case 'br':
        case 'cr':
          return ' ';
        case 'noBreakHyphen':
          return '-';
        case 'p':
          return `${inside()} `;
        case 'footnoteReference':
          return `[^${attribute(each, 'id')}]`;
        case 'endnoteReference':
          return `[^e${attribute(each, 'id')}]`;
        case 'docPr':
          return `![${attribute(each, 'descr') || attribute(each, 'name') || ''}]`;
        case 'hyperlink': {
          const target = links.get(linkOf(each) ?? '')?.target;
          return target ? `[${inside()}](${target})` : inside();
        }
        default:
          return inside();
      }
    };
    return parent.children.map(write).join('').replace(/\s+/g, ' ').trim();
  }
}
