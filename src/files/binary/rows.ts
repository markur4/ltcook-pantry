/** Writes rows of a table as JSON lists below a list of their names, which repeats no name. */
import { fitted } from '../../code/outline.js';
import { brief } from './converted.js';

/** A longer text in a row is cut. A single value gets the whole room. */
const LONGEST_VALUE = 300;

export function rowsText(
  title: string,
  names: readonly string[],
  rows: readonly (readonly unknown[])[],
  most: number,
): string {
  const longest = rows.length === 1 && names.length === 1 ? most : LONGEST_VALUE;
  const lines = rows.map((row) => `[${row.map((value) => valueText(value, longest)).join(',')}]`);
  const hint = 'Name fewer columns, or raise maxOutputTokens.';
  return fitted([title, JSON.stringify(names), ...lines], most, 'rows', hint);
}

function valueText(value: unknown, longest: number): string {
  if (value instanceof Uint8Array) return JSON.stringify(`<${value.length} bytes>`);
  if (typeof value !== 'string') return String(value); // < All digits of a large number.
  if (value.length <= longest) return JSON.stringify(value);
  return `${JSON.stringify(brief(value, longest))} (${value.length.toLocaleString('en-US')} characters)`;
}
