/** Writes the other spellings of a name, and the longer names that contain it. */
import { plural } from '../tools/words.js';
import type { Found } from './places.js';
import type { Spellings } from './spelling.js';
import { counted, type Level, type View } from './place-lists.js';

/** The generated files with the name in any form. */
export const withOthers = ({ generated }: Found, spellings: Spellings): Found['generated'] =>
  new Map([...generated, ...spellings.generated]);

export function spelled(spellings: Spellings, view: View, level: Level): string[] {
  return [
    ...formsIn('other spellings', spellings, view, level),
    ...counted('longer names', spellings.longer, view),
  ];
}

/** Where each other spelling stands. */
export function formsIn(title: string, { same }: Spellings, view: View, level: Level): string[] {
  const forms = [...same].map(([form, places]): [string, [string, number[]][]] => [
    form,
    [...places].flatMap(([file, lines]) => {
      const own = lines.filter((line) => view.allows(file, line));
      return own.length > 0 ? [[file, own] as [string, number[]]] : [];
    }),
  ]);
  const lines = forms
    .filter(([, places]) => places.length > 0)
    .map(([form, places]) => {
      const count = places.reduce((sum, [, own]) => sum + own.length, 0);
      const where =
        level < 2
          ? places
              .slice(0, view.limit)
              .map(([file, own]) => `${file}:${own.join(',')}`)
              .join(', ') +
            (places.length > view.limit ? `, and ${places.length - view.limit} more files` : '')
          : `${plural(count, 'line')} in ${plural(places.length, 'file')}`;
      return `  ${form}: ${where}`;
    });
  return lines.length > 0 ? [title, ...lines] : [];
}

export function namedLike({ files }: Spellings, view: View): string[] {
  const named = files.filter((file) => view.allows(file, 0));
  return named.length > 0 && named.length <= 10 ? [`files named like it: ${named.join(', ')}`] : [];
}
