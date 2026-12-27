/**
 * The text of `image_compare_set`: the counts of the whole comparison, the pairs of one page, and
 * the cursors of the pages ahead.
 */
import type { Row, Side } from './compare-rows.js';
import { SIDES } from './compare-rows.js';
import { count, type InputFacts } from './files.js';

/** So many names of a kind stand in an answer, and so many cursors of the pages ahead. */
const MOST_NAMED = 50;
const MOST_CURSORS = 24;

type Box = [left: number, top: number, right: number, bottom: number];

/** What the worker's `compare` operation answers, with the keys that it sends. */
export interface CompareResult {
  size: [width: number, height: number];
  /** The pairs that stand side by side. */
  columns: number;
  rows: Record<Side, { box: Box; shown: Box | null }>[];
  /** One entry for each image that was sent, with its upright size, or `null` for a problem. */
  inputs: ((InputFacts & { size: [width: number, height: number] }) | null)[];
  problems: { image: number; problem: string }[];
}

/** What stands in one cell: the index of a sent image, or the text of its placeholder. */
export interface Cell {
  image: number | string;
  /** What the text says about it when no image was sent. */
  note?: string;
}

/** The cells of one page, by its rows. */
export interface Cells {
  cells: Record<Side, Cell>[];
  /** Whether both files of a row have the same bytes. */
  same: boolean[];
}

const plural = (number: number, one: string, many = `${one}s`) =>
  `${count(number)} ${number === 1 ? one : many}`;

/** A file name may hold a line break, and must not look like a pair of its own then. */
export const oneLine = (name: string) =>
  name.replace(
    /[\p{Cc}\u2028\u2029]/gu,
    (mark) => `\\u${mark.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

export const listed = (names: string[]) => {
  const left = names.length - MOST_NAMED;
  return `${names.slice(0, MOST_NAMED).map(oneLine).join(', ')}${left > 0 ? ` and ${count(left)} more` : ''}`;
};

/** The counts of the whole comparison, with the names that only one side has. */
export function overviewOf(rows: Row[], sides: Record<Side, string>): string {
  const only = (side: Side, other: Side) =>
    rows.filter((row) => row[side].length === 1 && row[other].length === 0);
  const unclear = rows.filter(({ left, right }) => left.length > 1 || right.length > 1);
  const alone = [only('left', 'right'), only('right', 'left')];
  const both = rows.length - unclear.length - alone[0]!.length - alone[1]!.length;
  const say = (some: Row[], what: string) =>
    `${what}: ${count(some.length)}${some.length > 0 ? ` (${listed(some.map(({ label }) => label))})` : ''}.`;
  return (
    `${plural(rows.length, 'row')}, one for each name. Matched: ${count(both)}. ` +
    `${say(alone[0]!, `Only in ${sides.left}`)} ${say(alone[1]!, `Only in ${sides.right}`)}` +
    (unclear.length > 0 ? ` ${say(unclear, 'Unclear, several files of one name')}` : '')
  );
}

const NOT_SHOWN = 'not shown';

/** The size of an image and what else a reader needs to know about it, or why it is not shown. */
function sayCell({ image, note }: Cell, { inputs, problems }: CompareResult): string {
  if (typeof image === 'string') return note!;
  const facts = inputs[image];
  if (!facts) {
    const problem = problems.find((each) => each.image === image)?.problem;
    return `${NOT_SHOWN}. ${problem ?? 'It could not be decoded.'}`;
  }
  const { size, oriented, frames } = facts;
  return [
    size.map(count).join(' × '),
    ...(oriented ? ['turned upright'] : []),
    ...(frames > 1 ? [`first of ${count(frames)} frames`] : []),
  ].join(', ');
}

/** How large the pictures of a page are drawn, so that a reader knows how much it may hide. */
function scaleOf(cells: Record<Side, Cell>[], { rows, inputs }: CompareResult): string[] {
  const scales = cells.flatMap((row, index) =>
    SIDES.flatMap((side) => {
      const { image } = row[side];
      const shown = rows[index]?.[side].shown;
      const size = typeof image === 'number' ? inputs[image]?.size : undefined;
      if (!shown || !size) return [];
      // > The longer side, because rounding to whole pixels distorts the scale of a thin one.
      const longer = Math.max(shown[2] - shown[0], shown[3] - shown[1]);
      return [Math.round((100 * longer) / Math.max(...size))];
    }),
  );
  if (scales.length === 0) return [];
  const [least, most] = [Math.min(...scales), Math.max(...scales)];
  const range = least === most ? `${count(most)} %` : `${count(least)} to ${count(most)} %`;
  return [`Drawn at ${range} of the original size.`];
}

/** The pairs of one page with their original sizes. One size stands for both images of a pair. */
export function pageLines(
  { cells, same }: Cells,
  result: CompareResult,
  {
    labels,
    sides,
    start,
    end,
    total,
  }: { labels: string[]; sides: Record<Side, string>; start: number; end: number; total: number },
): string[] {
  const said = cells.map((row) => SIDES.map((side) => sayCell(row[side], result)));
  const hidden = said.flat().filter((text) => text.startsWith(NOT_SHOWN)).length;
  const which =
    total === 1 ? 'the only row' : `rows ${count(start + 1)} to ${count(end)} of ${count(total)}`;
  return [
    `This page shows ${which}, ${sides.left} at the left and ${sides.right} at the right of each pair:`,
    ...said.map(([left, right], index) => {
      const isShort = left === right && !left!.startsWith(NOT_SHOWN);
      const what = isShort ? left : `${left} | ${right}`;
      return `${oneLine(labels[index]!)}: ${what}${same[index] ? ', the same file on both sides' : ''}`;
    }),
    ...(hidden > 0 ? [`Not shown on this page: ${plural(hidden, 'image')}.`] : []),
    ...scaleOf(cells, result),
  ];
}

/** The first answer names every page ahead, so that an agent can ask for all of them at once. */
export function aheadOf(cursors: string[], isFirst: boolean): string {
  if (cursors.length === 0) return 'This is the last page.';
  if (!isFirst) return `Next cursor: ${cursors[0]}`;
  const named = cursors.slice(0, MOST_CURSORS).join(', ');
  return (
    `${plural(cursors.length, 'more page')}. Call again with the same inputs and one \`cursor\` ` +
    `each, all at once: ${named}${cursors.length > MOST_CURSORS ? ' and so on' : ''}`
  );
}
