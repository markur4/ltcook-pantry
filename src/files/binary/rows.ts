/** Writes rows of a table as JSON lists below a list of their names, which repeats no name. */
import { fitted } from '../../code/outline.js';
import { brief } from './converted.js';

/** A longer text in a row is cut. A single value gets the whole room. */
const LONGEST_VALUE = 300;
/** Characters around a single value: its brackets, its line ends, and its length when it is cut. */
const SPARE = 60;

/** Stands for the bytes of a value. They are never shown, and can be gigabytes in all. */
export interface Bytes {
  bytes: number;
}

export function rowsText(
  title: string,
  names: readonly string[],
  rows: readonly (readonly unknown[])[],
  most: number,
): string {
  const head = [title, JSON.stringify(names)];
  const room = most - head.join('\n').length - SPARE;
  const isSingle = rows.length === 1 && names.length === 1;
  const longest = isSingle ? Math.max(LONGEST_VALUE, room) : LONGEST_VALUE;
  const lines = rows.map((row) => `[${row.map((value) => valueText(value, longest)).join(',')}]`);
  const hint = 'Name fewer columns, or raise `maxOutputTokens`.';
  return fitted([...head, ...lines], most, 'rows', hint);
}

function valueText(value: unknown, longest: number): string {
  if (typeof value === 'object' && value !== null)
    return JSON.stringify(`<${(value as Bytes).bytes} bytes>`);
  if (typeof value !== 'string') return String(value); // < All digits of a large number.
  const whole = value.length <= longest ? JSON.stringify(value) : undefined;
  if (whole !== undefined && whole.length <= longest + 2) return whole;
  // > A quote needs a second character in JSON, so a text with many of them is cut earlier.
  let kept = longest;
  let text = JSON.stringify(brief(value, kept));
  while (text.length > longest + 3) {
    kept = Math.floor(kept * 0.9);
    text = JSON.stringify(brief(value, kept));
  }
  return `${text} (${value.length.toLocaleString('en-US')} characters)`;
}
