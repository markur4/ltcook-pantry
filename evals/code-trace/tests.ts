/**
 * Compares the tests that `code_trace` names for a Python function with those that really run it. This
 * shows how far its routes to tests can be trusted, and after how many calls they stop to help. It
 * calls no model.
 *
 * Usage: record the tests of a checkout with `record_tests.py`, as its first lines say. Then
 * bun evals/code-trace/tests.ts <checkout> <record>
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CodeReader, readSources } from '../../src/code/repository.js';
import { Places, type Definition } from '../../src/code-trace/places.js';
import { testRoutes } from '../../src/code-trace/test-routes.js';
import { createRun } from '../../src/place/run.js';

/** So many calls are followed here, also where the answer follows fewer. */
const FAR = 8;

const [checkout, record] = process.argv.slice(2);
if (!checkout || !record) throw new Error('Name a checkout and the record of its tests.');
const directory = path.resolve(checkout);
const signal = AbortSignal.timeout(60_000);
const sources = await readSources(createRun(), { directory }, signal);
if ('problem' in sources) throw new Error(sources.problem);
const places = new Places(sources, new CodeReader(), directory);

/** The tests that ran each function. */
const ran = new Map<string, Set<string>>();
const recorded = JSON.parse(readFileSync(record, 'utf8')) as Record<string, [string, string][]>;
for (const [test, functions] of Object.entries(recorded)) {
  const [file, ...names] = test.split('::');
  for (const [own, name] of functions) {
    const tests = ran.get(`${own}::${name}`) ?? new Set();
    ran.set(`${own}::${name}`, tests.add(`${file}::${names.join('.')}`));
  }
}

const nameOf = ({ file, block }: Definition) => `${file}::${block.path}`;

interface Way {
  calls: number;
  /** Whether the code says of every call on the way which function it means. */
  sure: boolean;
}

/** Every test that calls lead to, on its shortest way. */
function reached(start: Definition): Map<string, Way> {
  const tests = new Map<string, Way>();
  const seen = new Set([nameOf(start)]);
  let edge = [{ at: start, sure: true }];
  for (let calls = 1; calls <= FAR && edge.length > 0; calls++) {
    const users = edge.flatMap(({ at, sure }) =>
      places.usersOf(at, { withTests: true }).map((user) => ({ ...user, sure: sure && user.sure })),
    );
    edge = [];
    for (const { file, block, sure } of users) {
      if (!block || seen.has(nameOf({ file, block }))) continue;
      seen.add(nameOf({ file, block }));
      if (block.kind === 'test') tests.set(nameOf({ file, block }), { calls, sure });
      else edge.push({ at: { file, block }, sure });
    }
  }
  return tests;
}

const functions = sources
  .filter(({ file }) => file.endsWith('.py') && !places.isTest(file))
  .flatMap(({ file }) =>
    (places.code(file)?.blocks ?? [])
      .filter(({ kind }) => kind === 'function')
      .map((block) => ({ file, block })),
  );
const tested = functions.filter((each) => ran.has(nameOf(each)));
const rows = Array.from({ length: FAR + 1 }, () => ({
  sure: { named: 0, right: 0 },
  unsure: { named: 0, right: 0 },
}));
let [direct, routed, complete, silent, silentButRan] = [0, 0, 0, 0, 0];
for (const each of functions) {
  const right = ran.get(nameOf(each)) ?? new Set();
  const all = reached(each);
  if (all.size === 0) {
    silent++;
    if (right.size > 0) silentButRan++;
  }
  if (right.size === 0) continue;
  for (const [test, { calls, sure }] of all) {
    const count = rows[calls]![sure ? 'sure' : 'unsure'];
    count.named++;
    if (right.has(test)) count.right++;
  }
  const { routes } = testRoutes({ definitions: [each] }, places, () => true);
  const near = routes.flatMap(({ tests }) =>
    tests.map(({ file, block }) => nameOf({ file, block: block! })),
  );
  const isDirect = [...all].some(([test, { calls }]) => calls === 1 && right.has(test));
  const listed = new Set([
    ...near,
    ...[...all].flatMap(([test, { calls }]) => (calls === 1 ? [test] : [])),
  ]);
  if ([...right].every((test) => listed.has(test))) complete++;
  if (isDirect) direct++;
  if (isDirect || near.some((test) => right.has(test))) routed++;
}
const share = (part: number, all: number) =>
  all === 0 ? '–' : `${Math.round((100 * part) / all)} %`;
console.log(`${functions.length} functions, ${tested.length} of them ran in a test.`);
console.log(`A right test among those that call it: ${share(direct, tested.length)}`);
console.log(`A right test with the routes too: ${share(routed, tested.length)}`);
console.log(`Every test that ran it, with the routes: ${share(complete, tested.length)}`);
console.log(`No call leads to a test: ${silent}, of which a test ran ${silentButRan}`);
console.log('Calls | certain tests | of which run the function | tests with a ? | of which run it');
for (const [calls, { sure, unsure }] of rows.entries())
  if (calls > 0)
    console.log(
      [
        calls,
        sure.named,
        share(sure.right, sure.named),
        unsure.named,
        share(unsure.right, unsure.named),
      ].join(' | '),
    );
