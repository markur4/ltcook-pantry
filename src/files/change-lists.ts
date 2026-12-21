/** Texts about a comparison: its titles, lists of files, notes and the lines that fit. */
import { plural } from '../tools/words.js';
import {
  divideRoom,
  firstOf,
  LEAST,
  MOST_NAMES,
  titleOf,
  type ChangedFile,
} from './changed-file.js';
import type { Listed, State } from './changed-files.js';
import type { Comparison } from './revision.js';

/** What a reader could misunderstand about a comparison. */
export function notesOn({ to, note }: Comparison, { uncommitted }: State): string[] {
  const isOpen = to !== undefined && uncommitted.length > 0;
  const which = `${plural(uncommitted.length, 'file')} with changes that are not committed (${firstOf(uncommitted, 5)})`;
  return [
    ...(note ? [note] : []),
    ...(isOpen ? [`Not part of this: ${which}. Name "changes" for them.`] : []),
  ];
}

/** The changed lines of the files, as far as there is room. */
export function shownLines(
  files: readonly ChangedFile[],
  {
    entryFor,
    several,
  }: {
    entryFor: (path: string, range?: string) => string;
    several: (paths: string[]) => string;
  },
  room: number,
): { parts: string[]; isWhole: boolean } {
  const { shown, left } = divideRoom(files, room);
  let isWhole = left.length === 0;
  const parts = shown.map(({ file, limit }) => {
    const { text, rest, isCut } = file.text(limit);
    const head = `--- ${titleOf(file.about)}\n${text}`;
    if (isCut) isWhole = false;
    if (rest === undefined) return head;
    isWhole = false;
    const next = entryFor(file.about.path, `:${rest}-${Math.max(rest, file.last)}`);
    return `${head}\nThe rest, from line ${rest} on, is not shown. Read on with ${next}.`;
  });
  if (parts.length > 0)
    parts.unshift(
      'A line with + is new, and one with - is gone. The numbers are those of the new version.',
    );
  if (left.length > 0) {
    const next = left.slice(0, MOST_NAMES);
    const why =
      room < LEAST
        ? 'Not shown, because the answer has too little room. One more call for them alone, with a larger maxOutputTokens, reads them'
        : 'Not shown, because the answer is full. One more call reads them';
    parts.push(
      [
        `${why}: ${several(next.map(({ about }) => about.path))}`,
        ...next.map((file) => titleOf(file.about, file.names(), 4)),
        ...(left.length > next.length ? [`${left.length - next.length} more`] : []),
      ].join('\n'),
    );
  }
  return { parts, isWhole };
}

export function fileList(
  files: readonly Listed[],
  changed: ReadonlyMap<string, ChangedFile>,
  most: number,
): { text: string; isWhole: boolean } {
  const lines: string[] = [];
  let length = 0;
  for (const file of files) {
    const line = titleOf(file, changed.get(file.path)?.names());
    if ((length += line.length + 1) > most && lines.length > 0) break;
    lines.push(line);
  }
  const left = files.length - lines.length;
  if (left > 0) lines.push(`${plural(left, 'more file')}. Name a folder to see only its files.`);
  return { text: lines.join('\n'), isWhole: left === 0 };
}

/** Says once for all files of a kind why their lines are missing. */
export function closedText(
  files: readonly Listed[],
  part: (path: string) => string,
  from: string,
): string[] {
  const of = (kind: Listed['closed']) =>
    files.filter(({ closed }) => closed === kind).map(({ path }) => path);
  const [deleted, generated, secret, more, unread] = [
    of('deleted'),
    of('generated'),
    of('secret'),
    of('more'),
    of('unread'),
  ];
  return [
    ...(deleted.length > 0
      ? [
          `Deleted files are only listed. Read one as it was with "${from.slice(0, 9)}:${deleted[0]}".`,
        ]
      : []),
    ...(generated.length > 0
      ? [
          `Only listed, because a program probably wrote them: ${firstOf(generated, 10)}. To see the lines of one, name it, as in ${part(generated[0]!)}.`,
        ]
      : []),
    ...(secret.length > 0
      ? [`Only listed, because they may hold secrets: ${firstOf(secret, 10)}.`]
      : []),
    ...(more.length > 0
      ? [
          `Only listed, because there are so many: ${firstOf(more, 10)}. To see the lines of one, name it, as in ${part(more[0]!)}.`,
        ]
      : []),
    ...(unread.length > 0
      ? [
          `Their lines could not be read, perhaps because they changed in the meantime: ${firstOf(unread, 10)}.`,
        ]
      : []),
  ];
}
