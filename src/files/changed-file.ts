/** One changed file with its shown lines, and how an answer shares its room among files. */
import { languageOf, readCode } from '../code/code.js';
import { spanOf } from '../code/outline.js';
import { isDocument } from '../code/pieces.js';
import { isTest } from '../code/sources.js';
import { plural } from '../tools/words.js';
import type { Comparison } from './revision.js';
import { regionsOf, type Region } from './search.js';
import type { Listed, Row } from './changed-files.js';

/** So many unchanged lines around a change. */
export const NEAR = 3;
/** A longer function is shown only near its changes. */
const WHOLE = 6_000;
/** An unchanged line is cut here. */
const WIDEST = 300;
/** A changed line is cut here, so that one minified line cannot fill the answer. */
const WIDEST_CHANGE = 2_000;
/** A file that gets less room than this is only named. */
export const LEAST = 600;
export const MOST_NAMES = 12;

/** Code comes first, because documents and tests explain it. */
export function rankOf(path: string): number {
  if (isTest(path)) return 2;
  const isData = /\.(?:json[lc5]?|ndjson|ya?ml|toml|xml|csv|lock|svg|ini|cfg|patch|diff)$/i.test(
    path,
  );
  return isDocument(path) || isData ? 1 : 0;
}

export const firstOf = (names: readonly string[], most: number) =>
  names.slice(0, most).join(', ') + (names.length > most ? ` and ${names.length - most} more` : '');

export const titleOf = (
  { path, added, removed, notes, closed }: Listed,
  names: readonly string[] = [],
  most = MOST_NAMES,
): string => {
  const counts = closed === 'binary' ? '' : ` +${added} -${removed}`;
  const what = names.length > 0 ? `: ${firstOf(names, most)}` : '';
  return `${path}${counts}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}${what}`;
};

/** Lines that changed together, with the functions or sections that hold them. */
interface Change {
  start: number;
  end: number;
  regions: readonly Region[];
}

/** One file with its changes. Only their closest lines are shown until `widen` adds more. */
export class ChangedFile {
  private readonly changes: Change[] = [];
  /** The places in `rows` that are shown. */
  private readonly shown = new Set<number>();
  /** Where each line of the new version stands in `rows`. */
  private readonly places = new Map<number, number>();
  private readonly isCode: boolean = false;

  /** @param text The whole new version, if it was read. @param from The commit of the old one. */
  constructor(
    readonly about: Listed,
    private readonly rows: readonly Row[],
    text: string | undefined,
    private readonly lines: Comparison['lines'],
    private readonly from: string,
  ) {
    const isChanged = ({ mark, line }: Row) =>
      mark !== '|' && (!lines || (line >= lines.start && line <= lines.end));
    rows.forEach((row, at) => {
      if (row.mark !== '-') this.places.set(row.line, at);
      if (!isChanged(row)) return;
      const last = this.changes.at(-1);
      if (last?.end === at - 1 && !row.isFirst) last.end = at;
      else this.changes.push({ start: at, end: at, regions: [] });
    });
    for (const { start, end } of this.changes)
      for (let at = Math.max(0, start - NEAR); at <= Math.min(rows.length - 1, end + NEAR); at++)
        if (rows[at]!.mark !== '-' || isChanged(rows[at]!)) this.shown.add(at);
    if (text === undefined) return;
    const code = languageOf(about.path, text.slice(0, 200)) && readCode(about.path, text);
    this.isCode = Boolean(code);
    const around = regionsOf({ file: about.path, code: code || undefined }, text.split('\n'));
    for (const change of this.changes) change.regions = this.regionsIn(change, around);
  }

  private regionsIn({ start, end }: Change, around: (line: number) => Region): Region[] {
    const regions: Region[] = [];
    const rows = this.rows.slice(start, end + 1);
    for (const { mark, line } of rows)
      if (mark === '+' && line > (regions.at(-1)?.end ?? 0)) regions.push(around(line));
    if (rows.some(({ mark }) => mark === '+')) return regions;
    // > Where lines are only gone, the function that held them is the one on both sides.
    const { line } = rows[0]!;
    return [line - 1, line]
      .filter((each) => this.places.has(each))
      .map(around)
      .filter((region) => region.start < line && region.end >= line)
      .slice(0, 1);
  }

  /** The last line of the new version. */
  get last(): number {
    return Math.max(1, ...this.rows.slice(-1).map(({ line }) => line));
  }

  /** The functions or sections that hold a change. */
  names(): string[] {
    const titles = this.changes.flatMap(({ regions }) => regions.map(({ title }) => title));
    return [...new Set(titles.filter(Boolean))];
  }

  /** Those that `code_trace` can follow. */
  declared(): string[] {
    const isTraced = this.isCode && rankOf(this.about.path) === 0;
    return isTraced ? this.names().filter((name) => /^[\w$]+(?:\.[\w$]+)*$/.test(name)) : [];
  }

  /** Shows whole functions, the short ones first, and returns the characters that are left. */
  widen(room: number): number {
    if (rankOf(this.about.path) !== 0) return room;
    const costOf = (places: readonly number[]) =>
      places.reduce((sum, at) => sum + this.lineAt(at).length + 1, 0);
    // > Many changes can share one long function, which is looked at only once.
    const all = this.changes.flatMap((change) => change.regions);
    const { start: first, end: last } = this.lines ?? { start: 1, end: Infinity };
    const regions = [...new Map(all.map((each) => [spanOf(each), each])).values()]
      .map(({ start, end }) => {
        const places: number[] = [];
        for (let line = Math.max(start, first); line <= Math.min(end, last); line++) {
          const at = this.places.get(line);
          if (at !== undefined) places.push(at);
        }
        return { places, cost: costOf(places) };
      })
      .filter(({ cost }) => cost <= WHOLE)
      .sort((a, b) => a.cost - b.cost);
    let left = room;
    for (const { places } of regions) {
      const more = places.filter((at) => !this.shown.has(at));
      const cost = costOf(more);
      if (cost > left) continue;
      for (const at of more) this.shown.add(at);
      left -= cost;
    }
    return left;
  }

  private lineAt(at: number): string {
    const { mark, text, line } = this.rows[at]!;
    const widest = mark === '|' ? WIDEST : WIDEST_CHANGE;
    const shown = text.length > widest ? `${text.slice(0, widest)} [cut]` : text;
    return mark === '-' ? `- ${shown}` : `${line} ${mark} ${shown}`;
  }

  /** Stands for lines that are gone and do not fit. Their numbers are those of the old version. */
  private goneText(start: number, end: number): string {
    const path = this.about.from ?? this.about.path;
    // > A data file has no parts by lines.
    const isData = /\.(?:jsonl?|ndjson|ya?ml|toml|xml|csv|lock)$/i.test(path);
    const name = `${this.from}:${path}${isData ? '' : `:${start}-${end}`}`;
    return `... ${plural(end - start + 1, 'more line')} gone here. Read the old version with ${JSON.stringify(name)}.`;
  }

  /** `rest` is the line from which on there was no more room. `isCut` says that a change is not whole. */
  text(most = Infinity): { text: string; rest?: number; isCut: boolean } {
    const lines: string[] = [];
    const places = [...this.shown].sort((a, b) => a - b);
    let length = 0;
    let last = -1;
    let title = '';
    let isCut = false;
    let hasChange = false;
    let gone = 0;
    for (let next = 0; next < places.length; next++) {
      const at = places[next]!;
      const row = this.rows[at]!;
      const isNext = at > 0 && at === last + 1 && !row.isFirst;
      const head = isNext ? undefined : this.headAt(at);
      // > The same function goes on.
      const heads =
        head === undefined || (at === 0 && !head) ? [] : [head && head !== title ? head : '...'];
      title = head || title;
      const added = [...heads, this.lineAt(at)];
      const cost = added.reduce((sum, line) => sum + line.length + 1, 0);
      // > Lines that are gone all stand before the same line, so reading on from it would begin with
      // > them again. They get half of the room, and the next call gets beyond them.
      const before = row.mark === '-' && isNext ? gone : 0;
      gone = row.mark === '-' ? before + cost : 0;
      if (before > 0 && gone > most / 2) {
        while (places[next + 1] === places[next]! + 1 && this.isGoneNext(places[next + 1]!)) next++;
        last = places[next]!;
        const hint = this.goneText(row.old, this.rows[last]!.old);
        lines.push(hint);
        length += hint.length + 1;
        [gone, isCut] = [0, true];
        continue;
      }
      // > One change is always shown, so that each call gets further.
      if (length + cost > most && hasChange)
        return { text: lines.join('\n'), rest: row.line, isCut };
      lines.push(...added);
      length += cost;
      last = at;
      if (row.mark !== '|') {
        hasChange = true;
        isCut ||= row.text.length > WIDEST_CHANGE;
      }
    }
    return { text: lines.join('\n'), isCut };
  }

  private isGoneNext(at: number): boolean {
    const { mark, isFirst } = this.rows[at]!;
    return mark === '-' && !isFirst;
  }

  /** What the lines from here on belong to, if it has a name. */
  private headAt(at: number): string {
    const region = this.changes.find(({ end }) => end >= at)?.regions[0];
    return region?.title ? `${spanOf(region)} ${region.title}` : '';
  }
}

/**
 * Divides the room. Short files come first, because each would cost a call of its own. A long file gives
 * way to the others, and what is left shows whole functions.
 */
export function divideRoom(
  files: readonly ChangedFile[],
  room: number,
): { shown: { file: ChangedFile; limit: number }[]; left: ChangedFile[] } {
  let left = room;
  const entries = files.map((file) => {
    const needed = file.text().text.length + titleOf(file.about).length + 10;
    return { file, needed, limit: 0 };
  });
  const give = (entry: (typeof entries)[number], most: number) => {
    const limit = Math.min(entry.needed, entry.limit + most);
    if (limit < Math.min(entry.needed, LEAST)) return;
    left -= limit - entry.limit;
    entry.limit = limit;
  };
  const isShort = ({ needed }: (typeof entries)[number]) => needed <= LEAST;
  for (const entry of entries.filter(isShort)) if (left > room / 2) give(entry, left);
  const others = entries.filter(({ limit }) => limit === 0);
  others.forEach((entry, at) => {
    const share = Math.max(Math.floor(left / (others.length - at)), Math.floor(room / 4));
    give(entry, Math.min(share, left));
  });
  for (const entry of others) give(entry, left);
  for (const entry of entries) {
    if (entry.limit < entry.needed) continue;
    left = entry.file.widen(left);
    entry.limit = Infinity;
  }
  return {
    shown: entries.filter(({ limit }) => limit > 0),
    left: entries.filter(({ limit }) => limit === 0).map(({ file }) => file),
  };
}
