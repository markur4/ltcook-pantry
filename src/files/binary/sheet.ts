/** Reads an Excel workbook: every sheet as a table, whose columns the first row names. */
import { InspectParseError } from '../inspect/parse-error.js';
import { looksLikeHeader } from '../inspect/csv.js';
import { plural } from '../../code/outline.js';
import { brief, type Converted } from './converted.js';
import { named, quoted } from './sqlite.js';
import {
  attribute,
  eachXml,
  everyWithin,
  imagesIn,
  linkOf,
  linksOf,
  partText,
  partXml,
  propertiesOf,
  within,
  type Parts,
} from './office.js';

const MOST_CELLS = 3_000_000;
/** More different values than these are only counted up to here. */
const MOST_DIFFERENT = 10_000;
/** A column with so few different values shows how often each occurs. */
const FEW = 12;
const SHOWN = 5;
const LONGEST_VALUE = 40;

type Value = string | number | boolean;
type Cells = Map<string, Value>;
interface Row {
  number: number;
  cells: Cells;
}
interface Sheet {
  name: string;
  isHidden: boolean;
  rows: Row[];
  formulas: number;
}

/** @param header Whether the first row names the columns. Without it, the cells decide. */
export function readWorkbook(parts: Parts, main: string, header?: boolean): Table[] {
  const workbook = main.endsWith('.bin') ? undefined : partXml(parts, main); // < `.xlsb`
  if (!workbook)
    throw new InspectParseError(
      'unsupported-construct',
      'The workbook has a binary format. Save it as .xlsx.',
    );
  const links = linksOf(parts, main);
  const part = (kind: string) =>
    [...links.values()].find((link) => link.kind === kind)?.target ?? '';
  const texts = sharedTexts(partText(parts, part('sharedStrings')));
  const isDate = dateStyles(parts, part('styles'));
  const from1904 = /^(?:1|true)$/.test(
    attribute(within(workbook, 'workbookPr') ?? NONE, 'date1904') ?? '',
  );
  const room = { cells: MOST_CELLS };
  const sheets = [...everyWithin(workbook, 'sheet')].flatMap((sheet): Sheet[] => {
    const source = partText(parts, links.get(linkOf(sheet) ?? '')?.target ?? '');
    if (source === undefined || !/<(?:\w+:)?sheetData/.test(source)) return []; // < A sheet with only a chart.
    const name = attribute(sheet, 'name') ?? '';
    const isHidden = (attribute(sheet, 'state') ?? 'visible') !== 'visible';
    return [{ name, isHidden, ...rowsOf(source, { texts, isDate, from1904, room }) }];
  });

  return sheets.map((sheet) => ({ ...sheet, ...tableOf(sheet.rows, header) }));
}

export function aboutWorkbook(parts: Parts, tables: readonly Table[]): Converted {
  const images = imagesIn(parts);
  const example = tables.find(({ body, columns }) => body.length > 0 && columns.length > 0);
  return {
    facts: [
      `Excel workbook, ${plural(tables.length, 'sheet')}${images ? `, ${plural(images, 'image')}` : ''}`,
      ...propertiesOf(parts),
      ...tables.flatMap(aboutSheet),
      ...(example ? [hintFor(example)] : []),
    ],
    format: 'json',
    text: jsonOf(tables),
    isRows: true,
    sheets: tables.map(({ name }) => name),
  };
}

const NONE = { attributes: {} };

/** Each row stands on a line of its own, so a search by lines finds whole rows. */
function jsonOf(tables: readonly Table[]): string {
  const sheets = tables.map(({ name, columns, body }) => {
    const names = JSON.stringify(columns.map((each) => each.name));
    const rows = body.map(({ number, cells }) => {
      const values = columns.map(({ letters, name }) => [name, cells.get(letters) ?? null]);
      return JSON.stringify({ _row: number, ...Object.fromEntries(values) });
    });
    return `${JSON.stringify(name)}: {"columns": ${names}, "rows": [\n${rows.join(',\n')}\n]}`;
  });
  return `{\n${sheets.join(',\n')}\n}`;
}

function sharedTexts(source: string | undefined): string[] {
  const texts: string[] = [];
  let text: string | undefined;
  let isRead = false;
  let isReading = false;
  eachXml(source ?? '<none/>', {
    open(name) {
      if (name === 'si') text = '';
      if (name === 'rPh') isReading = true; // < How a Japanese word is spoken.
      isRead = name === 't' && !isReading;
    },
    close(name) {
      if (name === 'si') texts.push(text!);
      if (name === 'rPh') isReading = false;
      isRead = false;
    },
    text(each) {
      if (isRead) text += each;
    },
  });
  return texts;
}

/** Excel keeps a date as a number, and only the style of the cell tells. */
function dateStyles(parts: Parts, part: string): (style: string | undefined) => boolean {
  const styles = partXml(parts, part);
  if (!styles) return () => false;
  const own = new Map(
    [...everyWithin(styles, 'numFmt')].map((each) => [
      attribute(each, 'numFmtId'),
      attribute(each, 'formatCode') ?? '',
    ]),
  );
  const formats = within(styles, 'cellXfs');
  const dates = [...(formats ? everyWithin(formats, 'xf') : [])].map((each) => {
    const id = attribute(each, 'numFmtId');
    const code = own.get(id);
    if (code === undefined) {
      const number = Number(id);
      return (
        (number >= 14 && number <= 22) ||
        (number >= 27 && number <= 36) ||
        (number >= 50 && number <= 58)
      );
    }
    // > `[h]:mm` counts hours and is no time of the day, and quoted text is only shown.
    return (
      !/\[[hms]+\]/i.test(code) && /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''))
    );
  });
  return (style) => dates[Number(style ?? 0)] ?? false;
}

const DAY = 86_400_000;

function dateText(value: number, from1904: boolean): string {
  const time = Math.round(value * DAY);
  const iso = (at: number) => new Date(at).toISOString().slice(0, 19);
  if (value < 1) return iso(time).slice(11);
  // > Excel counts 29 February 1900, which did not exist.
  const start = from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
  const text = iso(start + time);
  return time % DAY === 0 ? text.slice(0, 10) : text;
}

function rowsOf(
  source: string,
  about: {
    texts: readonly string[];
    isDate: (style: string | undefined) => boolean;
    from1904: boolean;
    room: { cells: number };
  },
): { rows: Row[]; formulas: number } {
  const rows: Row[] = [];
  let formulas = 0;
  let row: Row = { number: 0, cells: new Map() };
  let cell = { column: '', kind: 'n', style: undefined as string | undefined };
  let place = 0;
  let held = { value: '', formula: '', hasFormula: false };
  let into: 'value' | 'formula' | undefined;
  eachXml(source, {
    open(name, attributes) {
      if (name === 'row') {
        row = { number: Number(attributes.r ?? row.number + 1), cells: new Map() };
        place = 0;
      } else if (name === 'c') {
        const column = /^[A-Z]+/.exec(attributes.r ?? '')?.[0];
        place = column ? numberOf(column) : place + 1;
        cell = {
          column: column ?? lettersOf(place),
          kind: attributes.t ?? 'n',
          style: attributes.s,
        };
        held = { value: '', formula: '', hasFormula: false };
      } else if (name === 'f') {
        held.hasFormula = true;
        into = 'formula';
      } else if (name === 'v' || name === 't') into = 'value';
    },
    close(name) {
      if (name === 'v' || name === 't' || name === 'f') into = undefined;
      if (name === 'c') {
        if (held.hasFormula) formulas++;
        const value = valueOf(held, cell, about);
        if (value === undefined) return;
        if (--about.room.cells < 0)
          throw new InspectParseError(
            'structure-limit',
            `The workbook has more than ${MOST_CELLS.toLocaleString('en-US')} filled cells.`,
          );
        row.cells.set(cell.column, value);
      }
      if (name === 'row' && row.cells.size > 0) rows.push(row);
    },
    text(each) {
      if (into) held[into] += each;
    },
  });
  return { rows, formulas };
}

function valueOf(
  { value, formula, hasFormula }: { value: string; formula: string; hasFormula: boolean },
  { kind, style }: { kind: string; style: string | undefined },
  { texts, isDate, from1904 }: Pick<Parameters<typeof rowsOf>[1], 'texts' | 'isDate' | 'from1904'>,
): Value | undefined {
  // > A program that writes formulas does not calculate them, so there is no value yet. The kind `str`
  // > stands only at a calculated text, and that one is empty, as from `IF(A1="","",A1)`.
  if (value === '') return hasFormula && kind !== 'str' ? `=${formula || '…'}` : undefined;
  if (kind === 's') return texts[Number(value)] || undefined;
  if (kind === 'b') return value === '1';
  if (kind !== 'n') return value;
  // > The file may hold 17.259999999999998, and Excel shows 15 digits of it.
  const number = Number(Number(value).toPrecision(15));
  if (!Number.isFinite(number)) return value;
  return isDate(style) && number >= 0 && number < 2_958_466 ? dateText(number, from1904) : number;
}

const numberOf = (letters: string) =>
  [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

const lettersOf = (number: number): string =>
  number === 0
    ? ''
    : lettersOf(Math.floor((number - 1) / 26)) + String.fromCharCode(65 + ((number - 1) % 26));

interface Column {
  letters: string;
  name: string;
}

/** The rows below the names. */
function tableOf(rows: readonly Row[], header?: boolean) {
  const [first] = rows;
  const hasNames =
    first !== undefined && (header ?? looksLikeHeader([...first.cells.values()].map(String)));
  const body = hasNames ? rows.slice(1) : rows;
  const used = new Set<string>();
  for (const { cells } of rows) for (const letters of cells.keys()) used.add(letters);
  const taken = new Set(['_row']); // < In SQL, `Price` and `price` are the same name.
  const columns = [...used]
    .sort((a, b) => numberOf(a) - numberOf(b))
    .map((letters): Column => {
      const given = hasNames
        ? String(first.cells.get(letters) ?? '')
            .replace(/\s+/g, ' ')
            .trim()
        : '';
      let name = given || letters;
      while (taken.has(name.toLowerCase())) name += ` (${letters})`;
      taken.add(name.toLowerCase());
      return { letters, name };
    });
  return { columns, body, names: hasNames ? first.number : undefined };
}

export type Table = Sheet & ReturnType<typeof tableOf>;

function aboutSheet({ name, isHidden, formulas, columns, body, names }: Table): string[] {
  const notes = [
    plural(body.length, 'row'),
    plural(columns.length, 'column'),
    ...(formulas ? [plural(formulas, 'formula')] : []),
    ...(isHidden ? ['hidden'] : []),
    ...(columns.length > 0 ? [names ? `names in row ${names}` : 'no row with names'] : []),
  ];
  return [
    `Sheet ${JSON.stringify(name)}: ${notes.join(', ')}`,
    ...columns.map((column) => aboutColumn(column, body)),
  ];
}

function aboutColumn({ letters, name }: Column, rows: readonly Row[]): string {
  const counts = new Map<Value, number>();
  let filled = 0;
  let numbers = 0;
  let [least, greatest] = [Infinity, -Infinity];
  for (const { cells } of rows) {
    const value = cells.get(letters);
    if (value === undefined) continue;
    filled++;
    if (typeof value === 'number') {
      numbers++;
      least = Math.min(least, value);
      greatest = Math.max(greatest, value);
    }
    if (counts.has(value) || counts.size < MOST_DIFFERENT)
      counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const different = counts.size < MOST_DIFFERENT ? `${counts.size}` : `at least ${MOST_DIFFERENT}`;
  const often = [...counts].sort((a, b) => b[1] - a[1]).slice(0, SHOWN);
  const value = (each: Value) => brief(String(each), LONGEST_VALUE);
  const examples =
    filled === 0
      ? ''
      : numbers === filled && counts.size > FEW
        ? `: ${least} to ${greatest}`
        : counts.size <= FEW && counts.size < filled && hasOnlyShort(counts.keys())
          ? `: ${often.map(([each, count]) => `${value(each)} ×${count}`).join(', ')}${counts.size > SHOWN ? ', …' : ''}`
          : `, such as ${value(often[0]![0])}`;
  const label = letters === name ? letters : `${letters} ${JSON.stringify(brief(name, 60))}`;
  return `  ${label}: ${filled} filled, ${different} different${examples}`;
}

/** Long texts would look the same after they are cut. */
const hasOnlyShort = (values: Iterable<Value>) =>
  [...values].every((each) => String(each).length <= LONGEST_VALUE);

function hintFor({ name, columns, body }: Table): string {
  const { letters, name: column } =
    columns.find((each) => body[0]!.cells.has(each.letters)) ?? columns[0]!;
  const value = body[0]!.cells.get(letters);
  const wanted =
    typeof value === 'string' ? `like ${quoted(`${value.slice(0, 20)}%`)}` : `= ${Number(value)}`;
  const example = `select * from ${named(name)} where ${named(column)} ${wanted}`;
  return (
    `Read a sheet with its name, such as \`<file>:${name}\`. Filter, count or sort its rows with SQL ` +
    `in \`paths\`, such as ${JSON.stringify([example])}. \`_row\` is the number of the row in Excel.`
  );
}
