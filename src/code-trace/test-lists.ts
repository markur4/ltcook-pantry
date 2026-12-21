/** Writes the tests that reach a name only through its callers, by the routes to them. */
import { lengthOf } from '../code/outline.js';
import { plural } from '../tools/words.js';
import type { Found, Link } from './places.js';
import { groupBy, nameOf, OPEN, sorted, titled, type View } from './place-lists.js';
import { testRoutes, type TestRoute } from './test-routes.js';

/** So many routes to tests are shown, and so many files and names of each. */
const ROUTES = 12;
const ROUTE_FILES = 4;
const ROUTE_TESTS = 12;

/** An agent that takes the listed tests for all of them misses those that start a command. */
const UNSEEN =
  'Other tests may run it through a command, a fixture or a framework, which is not seen here, so search for those too.';
/** Said when the search for routes stopped after many functions, so that more tests may reach it. */
const MANY = 'Many functions lead to it, so not all were followed. More tests may reach it.';

/**
 * The tests that reach it only through its callers, by the route that leads to them. The nearest
 * routes name their tests as long as there is room, and the others count them in each file. When
 * that is too long as well, one line says how many there are.
 */
export function routesOf(found: Found, view: View, room: number): string[] {
  const { places, allows, limit } = view;
  const { routes, further, cut } = testRoutes(found, places, allows);
  if (routes.length === 0 && further === 0) return noTestCall(found, view, cut);
  const countOf = (all: readonly TestRoute[]) =>
    all.reduce((sum, { tests }) => sum + tests.length, 0);
  const shown = routes.slice(0, Math.min(ROUTES, limit));
  const left = routes.slice(shown.length);
  const title = `tests of its callers. Each runs it only if that caller gets to it. ${UNSEEN}`;
  const isUnsure = shown.some(({ callers, tests }) =>
    [...callers, ...tests].some(({ sure }) => !sure),
  );
  const rest = [
    ...(isUnsure ? [OPEN] : []),
    ...(left.length > 0
      ? [`  and ${plural(countOf(left), 'test')} on ${plural(left.length, 'more route')}`]
      : []),
    ...(further > 0 ? [`  ${plural(further, 'test')} further away. Most do not run it.`] : []),
    ...(cut ? [`  ${MANY}`] : []),
  ];
  const lines = shown.map((route) => routeText(route, view, false));
  let free = room - lengthOf([title, ...lines, ...rest]);
  if (free < 0)
    return [
      `tests of its callers: ${cut ? 'at least ' : ''}${countOf(routes)} nearby, ${further} further away. Others may run it unseen. Name a caller to see them.`,
    ];
  for (const [at, route] of shown.entries()) {
    const named = routeText(route, view, true);
    const longer = named.length - lines[at]!.length;
    if (route.tests.length > ROUTE_TESTS || longer > free) continue;
    lines[at] = named;
    free -= longer;
  }
  return [title, ...lines, ...rest];
}

function routeText({ of, callers, tests }: TestRoute, view: View, withNames: boolean): string {
  const named = ({ block, sure }: Link) => `${nameOf(block)}${sure ? '' : '?'}`;
  const files = sorted(
    groupBy(tests, ({ file }) => file),
    view,
  );
  const texts = files.slice(0, ROUTE_FILES).map(([file, own]) => {
    const title = titled(file, view);
    return withNames
      ? `${title}: ${own.map(named).join(', ')}`
      : `${plural(own.length, 'test')} in ${title}`;
  });
  const more = files.length - ROUTE_FILES;
  return (
    `  through ${callers.map(named).join(' < ')}${of ? ` (${of + 1})` : ''}: ${texts.join('; ')}` +
    (more > 0 ? `; and ${plural(more, 'more file')}` : '')
  );
}

/** Without this line, an answer without tests reads as if no test ran the function. */
function noTestCall(
  { definitions, places: found }: Found,
  { places, allows }: View,
  cut: boolean,
): string[] {
  const own = definitions.filter(
    ({ file, block }) =>
      !places.isTest(file) && (block.kind === 'function' || block.kind === 'class'),
  );
  const isTested = found.some(
    ({ file, kind }) => places.isTest(file) && (kind === 'call' || kind === 'use'),
  );
  const areSought = own.some(({ file }) =>
    places.testsBeside(file).some((test) => allows(test, 0)),
  );
  if (!areSought) return [];
  if (cut) return [`tests of its callers: none found. ${MANY}`];
  return isTested ? [] : [`tests: no call leads to one. ${UNSEEN}`];
}
