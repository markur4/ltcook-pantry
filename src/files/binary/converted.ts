/** What a binary file becomes: a text in a format that `file_inspect` already reads. */
import { createHash } from 'node:crypto';
import { InspectParseError } from '../inspect/parse-error.js';

export interface Converted {
  /** What the file is and holds, in short lines. */
  facts: string[];
  format: 'json' | 'markdown';
  text: string;
  /** Each line of the text is complete, as a row of a sheet is. */
  isRows?: boolean;
  /** A workbook: the names of its sheets. */
  sheets?: string[];
}

export const invalid = (what: string) =>
  new InspectParseError('invalid-document', `The file is not a complete ${what}.`);

const UNITS = ['KB', 'MB', 'GB', 'TB'];

/** A size for people with the exact number behind it, such as `2.3 MB (2,345,678 bytes)`. */
export function sizeText(bytes: number, isExact = true): string {
  const exact = `${bytes.toLocaleString('en-US')} bytes`;
  if (bytes < 1_000) return exact;
  const power = Math.min(UNITS.length, Math.floor(Math.log10(bytes) / 3));
  const short = `${(bytes / 1_000 ** power).toFixed(1)} ${UNITS[power - 1]}`;
  return isExact ? `${short} (${exact})` : short;
}

export const checksum = (bytes: Buffer) =>
  `sha256: ${createHash('sha256').update(bytes).digest('hex')}`;

/** A text on one line, cut at this length. */
export function brief(text: string, most: number): string {
  const line = text
    .slice(0, most * 2)
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > most || text.length > most * 2 ? `${line.slice(0, most)}…` : line;
}

/**
 * A line that is no heading, fence, rule or HTML block in Markdown. Only the headings that a reader
 * writes itself may count, or the sections of the document would be wrong.
 */
export const plainLine = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?=#{1,6}(?:\s|$)|```|~~~|<|=+$|-[-\s]*$)/, '\\');

/** A Markdown table. The first row holds the names of the columns. */
export function tableText(rows: readonly (readonly string[])[]): string[] {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  if (width === 0) return [];
  const line = (cells: readonly string[]) =>
    `| ${Array.from({ length: width }, (_, at) =>
      (cells[at] ?? '').replace(/\s+/g, ' ').trim().replaceAll('|', '\\|'),
    ).join(' | ')} |`;
  const [head = [], ...body] = rows;
  return [line(head), `|${' --- |'.repeat(width)}`, ...body.map(line)];
}
