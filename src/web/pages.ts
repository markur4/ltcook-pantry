/**
 * Keeps the responses of the web tools, so that an agent can read on in pages or find text in them.
 */
import { findContent } from './ltcook/find.mjs';

/** How many characters a page shows when the call names no limit. */
export const PAGE = 6_000;
/** Answers to find stop growing at about this many characters. */
const FOUND = 8_000;

// ===============================================================
// Stored responses
// ===============================================================

export interface Stored {
  /** `s` and a number for a search, `p` and a number for a page. */
  id: string;
  title: string;
  url?: string;
  text: string;
  /** The answer to each query of a search, in their order. */
  parts?: string[];
}

export interface WebStore {
  add(
    kind: 'search' | 'page',
    title: string,
    text: string,
    more?: { url?: string; parts?: string[] },
  ): Stored;
  get(id: string): Stored | undefined;
}

/** One search with its pages can store up to 81 answers. */
export const KEPT = 200;

/** Keeps the last responses for as long as the server runs. */
export function createWebStore(limit = KEPT): WebStore {
  const items = new Map<string, Stored>();
  let made = 0;
  return {
    add(kind, title, text, more) {
      const item: Stored = {
        id: `${kind === 'search' ? 's' : 'p'}${++made}`,
        title,
        text,
        ...more,
      };
      items.set(item.id, item);
      if (items.size > limit) items.delete(items.keys().next().value!);
      return item;
    },
    get: (id) => items.get(id.trim()),
  };
}

export type FindMode = 'exact' | 'case-insensitive' | 'fuzzy';

const count = (value: number) => value.toLocaleString('en-US');
const label = ({ id, title, url }: Stored) =>
  `${id}: ${title}${url && url !== title ? ` (${url})` : ''}`;

/** A part of a stored response, cut at a line break near its end so that no line is split. */
export function pageOf(item: Stored, offset = 0, limit = PAGE): string {
  const total = item.text.length;
  if (total === 0) return `${label(item)} is empty.`;
  if (offset >= total)
    return `${label(item)} has ${count(total)} characters, so offset ${offset} is past its end.`;
  let end = Math.min(total, offset + limit);
  if (end < total) {
    const lineBreak = item.text.lastIndexOf('\n', end - 1);
    if (lineBreak >= offset + limit * 0.8) end = lineBreak + 1;
  }
  const more =
    end < total ? ` To read on, call web_content with id ${item.id} and offset ${end}.` : '';
  return `${label(item)}\nCharacters ${offset} to ${end} of ${total}.${more}\n\n${item.text.slice(offset, end)}`;
}

/**
 * The lines that hold any of the terms, ignoring case, each with two lines around it and the
 * position where its excerpt starts. The other modes are LTCook's and show passages.
 */
export function findIn(
  item: Stored,
  terms: string[],
  mode: FindMode = 'case-insensitive',
  around = 2,
): string {
  if (mode !== 'case-insensitive') {
    const { text, matchCount } = findContent(item.text, terms, mode);
    const matches = matchCount === 1 ? '1 match' : `${count(matchCount)} matches`;
    return `${label(item)}\n${matches}, ${mode} search.${matchCount ? `\n\n${text}` : ''}`;
  }
  const lines = item.text.split('\n');
  const starts: number[] = [];
  let position = 0;
  for (const line of lines) {
    starts.push(position);
    position += line.length + 1;
  }
  const wanted = terms.map((term) => term.toLowerCase());
  const counts = wanted.map(() => 0);
  const hits: number[] = [];
  for (const [index, line] of lines.entries()) {
    const lower = line.toLowerCase();
    let hit = false;
    for (const [which, term] of wanted.entries())
      if (lower.includes(term)) {
        counts[which]!++;
        hit = true;
      }
    if (hit) hits.push(index);
  }
  const named = terms.map((term) => JSON.stringify(term)).join(', ');
  if (hits.length === 0)
    return `${label(item)}\nNone of ${named} occurs in its ${count(item.text.length)} characters.`;

  // > Excerpts that touch merge, so that no line shows twice.
  const excerpts: [from: number, to: number][] = [];
  for (const hit of hits) {
    const from = Math.max(0, hit - around);
    const to = Math.min(lines.length - 1, hit + around);
    const last = excerpts.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else excerpts.push([from, to]);
  }
  const matched = new Set(hits);
  const tally = terms.map(
    (term, which) =>
      `${JSON.stringify(term)} in ${count(counts[which]!)} line${counts[which] === 1 ? '' : 's'}`,
  );
  const parts: string[] = [];
  let size = 0;
  for (const [shown, [from, to]] of excerpts.entries()) {
    const text = lines
      .slice(from, to + 1)
      .map((line, offset) => clip(line, matched.has(from + offset) ? wanted : []))
      .join('\n');
    if (size + text.length > FOUND && parts.length > 0) {
      parts.push(`… and ${count(excerpts.length - shown)} more excerpts. Name a narrower text.`);
      break;
    }
    parts.push(`-- from character ${starts[from]}:\n${text}`);
    size += text.length;
  }
  return [`${label(item)}\n${tally.join(', ')}.`, ...parts].join('\n');
}

/** A long line shortened to the part around its first match, or to its start. */
function clip(line: string, wanted: string[]): string {
  const limit = wanted.length ? 800 : 300;
  if (line.length <= limit) return line;
  const lower = line.toLowerCase();
  const at = Math.min(...wanted.map((term) => lower.indexOf(term)).filter((index) => index >= 0));
  const from = Number.isFinite(at) ? Math.max(0, at - limit / 2) : 0;
  const to = Math.min(line.length, from + limit);
  return `${from > 0 ? '…' : ''}${line.slice(from, to)}${to < line.length ? '…' : ''}`;
}
