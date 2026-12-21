/** Writes what is known about a file: which files import it, and what it imports. */
import { lengthOf } from '../code/outline.js';
import { plural } from '../tools/words.js';
import { EXAMPLES, entitled, folders, groupBy, spans, type View } from './place-lists.js';

/** Which files import a file, and what it imports from others of the repository. */
export function aboutFile(file: string, view: View, most: number): string {
  const { places, allows, changed, limit } = view;
  const isOther = (from: string) => places.isExample(from) && !places.isExample(file);
  const all = places.imports();
  const importers = all.filter(({ to }) => to === file);
  const into = importers.filter(({ from, line }) => allows(from, line));
  const out = all.filter(({ from, to }) => from === file && allows(to, 0));
  const size = plural(places.linesOf(file), 'line');
  const head = `${file} is a file of ${size}. file_inspect shows what it declares.`;
  const listed = (title: string, own: typeof all, side: 'from' | 'to', level: 0 | 1 | 2) => {
    const files = [...groupBy(own, (each) => each[side])].sort(
      ([a], [b]) => Number(changed.has(b)) - Number(changed.has(a)),
    );
    if (files.length === 0) return [];
    if (level === 2) return [title, ...folders(files)];
    return [
      entitled(title, files, view),
      ...files.slice(0, limit).map(([other, each]) => {
        const names = [...new Set(each.map(({ name }) => (name === '*' ? 'the module' : name)))];
        const where = side === 'from' ? `:${spans(each)}` : '';
        return `  ${other}${where}${level === 0 ? ` ${names.join(', ')}` : ''}`;
      }),
    ];
  };
  let lines: string[] = [];
  for (const level of [0, 1, 2] as const) {
    lines = [
      head,
      ...listed(
        'imported by',
        into.filter(({ from }) => !places.isTest(from) && !isOther(from)),
        'from',
        level,
      ),
      ...listed(
        `imported by ${EXAMPLES}`,
        into.filter(({ from }) => isOther(from)),
        'from',
        level,
      ),
      ...listed(
        'imported by tests',
        into.filter(({ from }) => places.isTest(from)),
        'from',
        level,
      ),
      ...(into.length === 0
        ? [
            importers.length === 0
              ? 'No import of it was found.'
              : 'The filter leaves out every import of it.',
          ]
        : []),
      ...listed('imports from this repository', out, 'to', level),
    ];
    if (lengthOf(lines) <= most) break;
  }
  return lines.join('\n');
}
