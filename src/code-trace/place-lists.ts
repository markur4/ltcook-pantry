/** Groups, shortens and writes the lists of places that an answer shows. */
import { oneLine, type Block } from '../code/code.js';
import { spanOf } from '../code/outline.js';
import { holdsSecrets } from '../code/sources.js';
import { plural } from '../tools/words.js';
import type { Found, Mention, Places } from './places.js';

/** So many longer names are listed. */
const LONGER = 10;

export interface View {
  places: Places;
  /** Whether the filters of the question let a place through. */
  allows: (file: string, line: number) => boolean;
  /** Files that come first, because they changed. */
  changed: ReadonlySet<string>;
  steps: number;
  /** Where the steps go: to the callers of callers, or to the calls of calls. */
  follow: 'callers' | 'calls';
  /** So many entries of each list are shown. The others are counted. */
  limit: number;
}

/** The entries of a list that the question wants to see. Those in changed files come first. */
export function firstOf<T extends { file: string }>(
  all: readonly T[],
  { changed, limit }: View,
): T[] {
  const rank = ({ file }: T) => Number(changed.has(file));
  return all.length > limit ? all.toSorted((a, b) => rank(b) - rank(a)).slice(0, limit) : [...all];
}

/** `called by`, or `called by, 5 of 37` when the limit cuts the list. */
export const entitled = (title: string, all: readonly unknown[], { limit }: View) =>
  all.length > limit ? `${title}, ${limit} of ${all.length}` : title;

/** From everything to the numbers only. */
export type Level = 0 | 1 | 2 | 3 | 4;
export const notes: Record<Level, string> = {
  0: '',
  1: 'Shortened: tests and mentions show only their lines.',
  2: 'Shortened: callers show no lines. Name a part with paths to see it in full.',
  3: 'Shortened: each file shows only its number of lines. Name a part with paths to see more.',
  4: 'Shortened: too many files to name, so folders show their number of lines. Name one with paths.',
};

export interface Others {
  places: { file: string; line: number }[];
  /** How many the filter leaves out. */
  left: number;
}

export const EXAMPLES = 'evals and examples';

/** Explains the mark of a place that nothing ties to one of the declarations. */
export const OPEN = '  (? = may mean another thing)';

/**
 * Whether a place belongs to evals, benchmarks or examples, and not to the code itself. Where one of
 * them declares the name, its own places are the ones to show.
 */
export const isApart = (file: string, { definitions }: Found, { places }: View) =>
  places.isExample(file) &&
  (definitions.length === 0 || definitions.some((each) => !places.isExample(each.file)));

/** Whether nothing shows that the place means one of the declarations. */
export const isOpen = ({ kind, of }: Mention, { definitions }: Found) =>
  (kind === 'call' || kind === 'use') && of === undefined && definitions.length > 0;

export const nameOf = (block: Block | undefined) => {
  if (!block) return 'top level';
  return block.kind === 'test' && /\W/.test(block.name)
    ? `"${oneLine(block.name, 60)}"`
    : block.path.length > 80
      ? block.name
      : block.path;
};

/** The places of each file, named by the function around them. */
export function byFile(
  places: readonly Mention[],
  found: Found,
  view: View,
  level: Level,
): string[] {
  const files = sorted(
    groupBy(places, ({ file }) => file),
    view,
  );
  if (level === 4) return folders(files);
  return files.map(([file, own]) => {
    const title = `  ${titled(file, view)}`;
    if (level === 3) return `${title}: ${plural(own.length, 'line')}`;
    if (level === 1 && view.places.isTest(file)) return `${title}: ${spans(own)}`;
    const inside = groupBy(own, ({ inside }) => nameOf(inside));
    if (level === 2) return `${title}: ${[...inside.keys()].join(', ')}`;
    return `${title}: ${[...inside]
      .map(([name, at]) => `${name} ${at.map((place) => marked(place, found, view)).join(', ')}`)
      .join('; ')}`;
  });
}

/** The callers with the line of each call, which says what they pass and what they do with it. */
export function withCalls(
  title: string,
  places: readonly Mention[],
  found: Found,
  view: View,
): string[] {
  if (places.length === 0) return [];
  const files = sorted(
    groupBy(places, ({ file }) => file),
    view,
  );
  const lines = files.flatMap(([file, own]) => {
    const text = view.places.textOf(file).split('\n');
    return [...groupBy(own, ({ inside }) => nameOf(inside))].flatMap(([name, at]) => [
      `  ${titled(file, view)}: ${name}`,
      ...at.map(
        (place) =>
          `    ${marked(place, found, view)}: ${holdsSecrets(file) ? 'hidden' : oneLine(text[place.line - 1] ?? '', 120)}`,
      ),
    ]);
  });
  return [title, ...lines];
}

/** `40` for a sure place, `40?` for an open one, and `40 (2)` where several things have the name. */
function marked(place: Mention, found: Found, view: View): string {
  const { file, line, of, as } = place;
  const number = of ? ` (${of + 1})` : '';
  // > The other lists name an open place in their title.
  const isMixed = view.places.isTest(file) || isApart(file, found, view);
  const open = isMixed && isOpen(place, found) ? '?' : '';
  return `${line}${open}${number}${as ? ` as ${as}` : ''}`;
}

export const titled = (file: string, { changed }: View) =>
  changed.has(file) ? `${file} (changed)` : file;

export function sorted<T>(files: Map<string, T[]>, { changed }: View): [string, T[]][] {
  return [...files].sort(([a], [b]) => Number(changed.has(b)) - Number(changed.has(a)));
}

export function importedIn(
  imports: readonly Mention[],
  view: View,
  level: Level,
  each: boolean,
): string {
  const files = sorted(
    groupBy(imports, ({ file }) => file),
    view,
  ).map(([file]) => file);
  const shown = each ? files.slice(0, view.limit) : level === 0 && files.length <= 6 ? files : [];
  const rest = shown.length < files.length ? `, and ${files.length - shown.length} more` : '';
  const named = shown.length > 0 ? `: ${shown.join(', ')}${rest}` : '';
  return `imported in ${plural(files.length, 'file')}${named}`;
}

/** Reading a part of an unknown object says little, so these places get no function. */
export function mayUse(places: readonly Mention[], view: View, level: Level): string[] {
  if (places.length === 0) return [];
  const files = groupBy(level > 1 ? places : firstOf(places, view), ({ file }) => file);
  return [
    `${level > 1 ? 'may be used in' : entitled('may be used in', places, view)}: ${level > 1 ? plural(files.size, 'file') : byLines(files, view)}`,
  ];
}

const byLines = (files: Map<string, Mention[]>, view: View) =>
  sorted(files, view)
    .map(([file, own]) => `${file}:${spans(own)}`)
    .join('; ');

/** `longer names: saveOrderDraft 5, resaveOrder 1, and 3 more` */
export function counted(
  title: string,
  forms: ReadonlyMap<string, number>,
  { limit }: View,
): string[] {
  if (forms.size === 0) return [];
  const all = [...forms].sort((a, b) => b[1] - a[1]);
  const most = Math.min(LONGER, limit);
  const more = all.length > most ? `, and ${all.length - most} more` : '';
  const shown = all.slice(0, most).map(([form, count]) => `${form} ${count}`);
  return [`${title}: ${shown.join(', ')}${more}`];
}

// -- Short forms

export function brief(places: readonly Mention[], level: Level): string {
  const files = groupBy(places, ({ file }) => file);
  if (level > 1 || files.size > 12) return `in ${plural(files.size, 'file')}`;
  return [...files].map(([file, own]) => `${file}:${spans(own)}`).join(', ');
}

export function folders(files: readonly (readonly [string, readonly unknown[]])[]): string[] {
  for (const depth of [4, 3, 2, 1]) {
    const groups = new Map<string, { files: number; lines: number }>();
    for (const [file, own] of files) {
      const folder = file.split('/').slice(0, -1).slice(0, depth).join('/') || '(top level)';
      const { files: count, lines } = groups.get(folder) ?? { files: 0, lines: 0 };
      groups.set(folder, { files: count + 1, lines: lines + own.length });
    }
    if (groups.size <= 25 || depth === 1)
      return [...groups].map(
        ([folder, { files, lines }]) =>
          `  ${folder}: ${plural(lines, 'line')} in ${plural(files, 'file')}`,
      );
  }
  return [];
}

/** `3, 5-7, 12` for the lines 3, 5, 6, 7 and 12. */
export function spans(places: readonly { line: number }[]): string {
  const ranges: { start: number; end: number }[] = [];
  const lines = [...new Set(places.map(({ line }) => line))].sort((a, b) => a - b);
  for (const line of lines) {
    const last = ranges.at(-1);
    if (last && line === last.end + 1) last.end = line;
    else ranges.push({ start: line, end: line });
  }
  return ranges.map(spanOf).join(', ');
}

export function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}
