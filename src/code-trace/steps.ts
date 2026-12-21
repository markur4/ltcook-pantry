/** Writes the callers of callers and the calls of calls, as a tree of steps. */
import { plural } from '../tools/words.js';
import type { Definition, Found, Link } from './places.js';
import { firstOf, nameOf, type View } from './place-lists.js';

/** So many calls are listed. The code of the declaration shows them all. */
const CALLS = 15;

/** What the first declaration that calls something calls, and how many others do. */
export function calls({ definitions }: Found, view: View): string[] {
  const [first, ...others] = definitions.flatMap((each, at) => {
    const hasCode = each.block.kind === 'function' || each.block.kind === 'class';
    const links = hasCode ? view.places.callsOf(each) : [];
    return links.length > 0 ? [{ at, links }] : [];
  });
  if (!first) return [];
  const which = definitions.length > 1 ? ` (${first.at + 1})` : '';
  const most = Math.min(CALLS, view.limit);
  const rest = first.links.length - most;
  const more = rest > 0 ? `, and ${rest} more` : '';
  const note =
    others.length > 0
      ? `. The calls of ${plural(others.length, 'other definition')} are not listed.`
      : '';
  return [`calls${which}: ${first.links.slice(0, most).map(calledText).join(', ')}${more}${note}`];
}

const calledText = ({ file, block, sure }: Link) =>
  `${block?.path}${sure ? '' : '?'} ${file}:${block?.start}`;

/** Callers of callers, or calls of calls. What stands in the tree already is not followed again. */
export function tree({ definitions }: Found, view: View): string[] {
  const { places, steps, allows, follow, limit } = view;
  const up = follow === 'callers';
  const seen = new Set<string>();
  const next = ({ file, block }: Definition): Link[] => {
    if (!up) return places.callsOf({ file, block });
    // > Evals and examples come last, so that the way through the code itself stays together.
    return places
      .usersOf({ file, block })
      .filter((link) => link.lines.some((line) => allows(link.file, line)))
      .toSorted((a, b) => Number(places.isExample(a.file)) - Number(places.isExample(b.file)));
  };
  const isTested = (own: Definition) =>
    places
      .usersOf(own, { withTests: true })
      .some(({ file, lines }) => places.isTest(file) && lines.some((line) => allows(file, line)));
  const walk = (links: readonly Link[], step: number): string[] => {
    const rest = links.length - limit;
    const lines = firstOf(links, view).flatMap((link) => {
      const key = `${link.file}:${link.block?.path}:${link.block?.start ?? link.lines[0]}`;
      const again = seen.has(key);
      // > What several functions call is named once. A caller is named on each way.
      if (again && !up) return [];
      seen.add(key);
      const own = { file: link.file, block: link.block! };
      const further = !again && link.block && step < steps ? next(own) : undefined;
      const end =
        up && further?.length === 0
          ? ` (${isTested(own) ? 'only tests call it' : 'nothing here calls it'})`
          : '';
      const text = up
        ? `${nameOf(link.block)}${link.sure ? '' : '?'} ${link.file}:${link.lines.join(',')}`
        : calledText(link);
      return [
        `${'  '.repeat(step)}${text}${again ? ' (see above)' : end}`,
        ...walk(further ?? [], step + 1),
      ];
    });
    return rest > 0 ? [...lines, `${'  '.repeat(step)}and ${rest} more`] : lines;
  };
  const lines = definitions
    .filter(({ file }) => !places.isTest(file))
    .flatMap((each) => walk(next(each), 1));
  if (lines.length === 0) return [];
  return [`${up ? 'called or used by' : 'calls'}, up to ${plural(steps, 'step')}`, ...lines];
}
