/** Writes the places that stand in text and documents, outside of code. */
import { isWord } from '../code/names.js';
import { oneLine } from '../code/code.js';
import { lengthOf } from '../code/outline.js';
import { holdsSecrets, isLockFile } from '../code/sources.js';
import { plural } from '../tools/words.js';
import type { Kind } from './kinds.js';
import type { Found, Mention } from './places.js';
import { patternOf, type Spellings } from './spelling.js';
import { formsIn, spelled } from './spelling-lists.js';
import {
  counted,
  entitled,
  firstOf,
  folders,
  groupBy,
  type Level,
  type Others,
  sorted,
  spans,
  titled,
  type View,
} from './place-lists.js';

/** So many mentions in text are shown with their line. */
const WITH_TEXT = 8;

/** More places than this never fit, not even with their numbers alone. */
const MOST_BY_KIND = 1_000;

/** Whether the name only stands in a text of the code or of a document, where nothing uses it. */
export const isInText =
  ({ places }: View) =>
  ({ file, kind }: Mention) =>
    kind === 'text' || (kind === 'string' && places.isTest(file));

export function mentionsInText(
  found: Found,
  all: readonly Mention[],
  view: View,
  level: Level,
): string[] {
  const { name, definitions } = found;
  const lineOf = ({ file, line }: Mention) => view.places.textOf(file).split('\n', line).at(-1)!;
  // > `open` is a function and a word. Only `open` in backticks or with a parenthesis counts.
  const own = name.split('.').at(-1)!;
  const common = definitions.length > 0 && (isWord(own) || own !== name) && all.length > WITH_TEXT;
  const meant = new RegExp(
    `(?:\`[^\`]*|\\.)\\b${own.replace(/\W/g, '\\$&')}\\b|\\b${own.replace(/\W/g, '\\$&')}\\(`,
  );
  const told = common ? all.filter((place) => meant.test(lineOf(place))) : all;
  const places = firstOf(told, view);
  const words = all.length - told.length;
  const rest = words > 0 ? [`${plural(words, 'line')} of text have it as a plain word.`] : [];
  if (places.length === 0) return rest;
  const files = sorted(
    groupBy(places, ({ file }) => file),
    view,
  );
  const title = entitled('mentioned in text', told, view);
  if (level === 4) return [title, ...folders(files), ...rest];
  if (level === 0 && places.length <= WITH_TEXT)
    return [
      title,
      ...files.flatMap(([file, own]) =>
        holdsSecrets(file)
          ? [`  ${file}:${spans(own)}: hidden, because the file may hold secrets`]
          : own.map(
              (place) => `  ${titled(file, view)}:${place.line}: ${oneLine(lineOf(place), 120)}`,
            ),
      ),
      ...rest,
    ];
  return [
    title,
    ...files.map(
      ([file, own]) =>
        `  ${titled(file, view)}: ${level === 3 ? plural(own.length, 'line') : spans(own)}`,
    ),
    ...rest,
  ];
}

const kinds: [Kind, string][] = [
  ['symbol', 'symbols'],
  ['prose', 'prose'],
  ['path', 'paths'],
  ['heading', 'links to headings'],
  ['address', 'web addresses'],
];

/**
 * The mentions, the other spellings and the longer names, sorted by what they are: with the text
 * of each line, and with only its number. Either is missing when it is too long.
 */
export function byKind(
  found: Found,
  spellings: Spellings | undefined,
  others: Others,
  view: View,
  most: number,
): { full?: string[]; short?: string[] } {
  const { name, definitions } = found;
  const own = found.places.filter(({ file, line }) => view.allows(file, line));
  const mentioned = own.filter(isInText(view));
  // > Where a file with secrets has another form of an everyday word is not said, only how often.
  const guarded = ({ file }: { file: string }) => isWord(name) && holdsSecrets(file);
  const places = [...mentioned, ...others.places.filter((place) => !guarded(place))].sort(
    (a, b) => Number(a.file > b.file) - Number(a.file < b.file) || a.line - b.line,
  );
  if (places.length > MOST_BY_KIND) return {};
  const called = definitions[0]?.block.name ?? name;
  const pattern = patternOf(spellings ? name : called);
  const declared = definitions.length > 0 && !isWord(called) ? called : undefined;
  // > The kind of a line in a file with secrets would say something about it.
  const byKinds = groupBy(places, ({ file, line }) =>
    holdsSecrets(file) ? 'symbol' : view.places.kinds.of(file, line, pattern, declared),
  );
  const written = (withText: boolean) =>
    kinds.flatMap(([kind, title]) => {
      const all = byKinds.get(kind) ?? [];
      if (all.length === 0) return [];
      // > Nearly no rename changes an address. It is listed when nothing else has the name.
      if (kind === 'address' && all.length < others.places.length + own.length)
        return [
          `${title}, only counted: ${plural(all.length, 'line')} in ${plural(new Set(all.map(({ file }) => file)).size, 'file')}`,
        ];
      const size =
        all.length > view.limit
          ? entitled(title, all, view)
          : `${title}, ${plural(all.length, 'line')}`;
      const files = sorted(
        groupBy(firstOf(all, view), ({ file }) => file),
        view,
      );
      return [
        size,
        ...files.flatMap(([file, lines]) =>
          holdsSecrets(file)
            ? [`  ${titled(file, view)}:${hiddenIn(file, lines, spellings)}`]
            : placesIn(file, lines, withText ? pattern : undefined, view),
        ),
      ];
    });
  const full = [
    ...written(true),
    ...(spellings ? unlisted(name, spellings, view) : []),
    ...(spellings
      ? counted('longer names that have it inside of another word', spellings.inside, view)
      : []),
  ];
  // > Without the text, only this list tells which spelling stands where.
  const short = (isWord(name) ? ([2] as const) : ([0, 2] as const))
    .map((level) => [...written(false), ...(spellings ? spelled(spellings, view, level) : [])])
    .find((lines) => lengthOf(lines) <= most);
  return { ...(lengthOf(full) <= most ? { full } : {}), ...(short ? { short } : {}) };
}

/**
 * The other spellings in files whose lines are not shown. Those of an everyday word are always
 * counted, for all files together. Otherwise the count would tell that a file may hold secrets.
 */
function unlisted(name: string, spellings: Spellings, view: View): string[] {
  if (isWord(name)) return formsIn('other spellings', spellings, view, 2);
  const allows = (file: string, line: number) =>
    spellings.generated.has(file) && !isLockFile(file) && view.allows(file, line);
  return formsIn('other spellings in generated files', spellings, { ...view, allows }, 0);
}

/** The lines of a file with secrets, and which of them have another spelling than the one asked for. */
function hiddenIn(
  file: string,
  places: readonly { line: number }[],
  spellings: Spellings | undefined,
): string {
  const forms = [...(spellings?.same ?? [])].flatMap(([form, files]) => {
    const own = places.filter(({ line }) => files.get(file)?.includes(line));
    return own.length > 0 ? [`. ${form} is in line ${spans(own)}`] : [];
  });
  return `${spans(places)}: hidden, because the file may hold secrets${forms.join('')}`;
}

/** The places in one file, with their text when the pattern says where it has the name. */
function placesIn(
  file: string,
  places: readonly { line: number }[],
  pattern: RegExp | undefined,
  view: View,
): string[] {
  const title = `  ${titled(file, view)}`;
  if (!pattern) return [`${title}: ${spans(places)}`];
  const text = view.places.textOf(file).split('\n');
  const lines = places
    .map(({ line }) => line)
    .map((line) => `${line}: ${around(text[line - 1] ?? '', pattern)}`);
  return lines.length === 1
    ? [`${title}:${lines[0]}`]
    : [title, ...lines.map((line) => `    ${line}`)];
}

/** A line on at most 120 characters, from the name on when that stands far behind. */
function around(line: string, pattern: RegExp): string {
  const at = line.search(pattern);
  return oneLine(at > 90 ? `…${line.slice(at - 40)}` : line, 120);
}
