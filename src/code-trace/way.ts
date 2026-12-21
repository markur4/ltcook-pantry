/** Writes the way from one name to another through the calls, and the links of a place. */
import type { Definition, Places } from './places.js';

/** How many steps apart two names may be. */
const FARTHEST = 8;

export function wayText(places: Places, from: string, to: string): string {
  const [start, end] = [from, to].map((name) => places.definitionsOf(name));
  const missing = [from, to].filter((_, at) => [start, end][at]!.length === 0);
  if (missing.length > 0)
    return `No way from ${from} to ${to}: nothing declares ${missing.join(' or ')}.`;
  const found = places.way(start!, end!, FARTHEST);
  const forth = Array.isArray(found) ? found : undefined;
  const back = forth ?? places.way(end!, start!, FARTHEST);
  const way = Array.isArray(back) ? back : undefined;
  if (!way) {
    const cut = found === 'cut' || back === 'cut';
    return (
      `No calls lead from ${from} to ${to} or back within ${FARTHEST} steps. A call through a variable or a framework is not seen.` +
      (cut ? ' The search stopped after many functions, so a longer way may exist.' : '')
    );
  }
  return [
    forth
      ? `How ${from} reaches ${to}:`
      : `${from} does not reach ${to}, but ${to} reaches ${from}:`,
    ...way.map(({ file, block, lines, sure }, at) => {
      const next = way[at + 1]?.block?.name;
      const call = next ? ` calls ${next}${sure ? '' : '?'} in line ${lines.join(', ')}` : '';
      return `  ${block?.path} ${file}:${block?.start}${call}`;
    }),
  ].join('\n');
}

/** Who calls a place that was found, and what it calls, on one line each. */
export function linksOf(places: Places, target: Definition): string[] {
  if (target.block.kind === 'test') return [];
  const users = places.usersOf(target);
  const calls = places.callsOf(target);
  const shown = (links: string[]) =>
    links.slice(0, 5).join(', ') + (links.length > 5 ? `, and ${links.length - 5} more` : '');
  // > A link that the code does not confirm carries a `?`, as `tree` and `calls` show it.
  const mark = (sure: boolean) => (sure ? '' : '?');
  return [
    ...(users.length > 0
      ? [
          `  called by ${shown(
            users.map(
              ({ file, block, sure }) => `${block?.path ?? 'top level'}${mark(sure)} ${file}`,
            ),
          )}`,
        ]
      : []),
    ...(calls.length > 0
      ? [
          `  calls ${shown(
            calls.map(
              ({ file, block, sure }) => `${block.path}${mark(sure)} ${file}:${block.start}`,
            ),
          )}`,
        ]
      : []),
  ];
}
