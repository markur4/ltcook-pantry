/** Finds the tests that reach a function only through its callers, and the way that leads to them. */
import type { Definition, Found, Link, Places } from './places.js';

/** Tests that are at most so many calls away are named. Most of those further away do not run it. */
const NEAR = 3;
const FAR = 8;
/** So many functions are followed. Most of a repository leads to a central one, and that takes seconds. */
const MOST_FUNCTIONS = 150;

/** A chain of callers, the nearest first, and the tests that call the last one. */
export interface TestRoute {
  /** The declaration that it starts from, by its position in the list. */
  of: number;
  callers: Link[];
  tests: Link[];
}

export interface TestRoutes {
  routes: TestRoute[];
  /** How many more tests are further away. */
  further: number;
  /** Whether the search stopped after many functions, so that there may be more tests. */
  cut: boolean;
}

/**
 * Follows the callers up to the tests. A test counts once, on its shortest route. Those that call
 * the function themselves are left out, because the answer lists them already.
 * @param allows Whether the filters of the question let a place through.
 */
export function testRoutes(
  { definitions }: Pick<Found, 'definitions'>,
  places: Places,
  allows: (file: string, line: number) => boolean,
): TestRoutes {
  const keyOf = ({ file, block }: Definition) => `${file}\0${block.path}\0${block.start}`;
  let edge = definitions.flatMap((at, of) =>
    places.isTest(at.file) || at.block.kind === 'field' || at.block.kind === 'type'
      ? []
      : [{ at, of, callers: [] as Link[] }],
  );
  const seen = new Set(edge.map(({ at }) => keyOf(at)));
  const routes: TestRoute[] = [];
  let further = 0;
  let cut = false;
  for (let step = 1; step <= FAR && edge.length > 0 && !cut; step++) {
    const next: typeof edge = [];
    for (const { at, of, callers } of edge) {
      cut = seen.size > MOST_FUNCTIONS;
      if (cut) break;
      const tests: Link[] = [];
      for (const user of places.usersOf(at, { withTests: true })) {
        const { file, block, lines } = user;
        if (!block || seen.has(keyOf({ file, block }))) continue;
        seen.add(keyOf({ file, block }));
        if (block.kind !== 'test')
          next.push({ at: { file, block }, of, callers: [...callers, user] });
        else if (step > 1 && lines.some((line) => allows(file, line))) tests.push(user);
      }
      if (step > NEAR) further += tests.length;
      else if (tests.length > 0) routes.push({ of, callers, tests });
    }
    edge = next;
  }
  return { routes, further, cut };
}
