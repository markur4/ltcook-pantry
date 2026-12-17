/** Writes what is known about a name as text. A long answer gives up details, and counts them. */
import { oneLine, type Block } from '../code/code.js';
import { blockText, lengthOf, linesIn, spanOf } from '../code/outline.js';
import { plural } from '../tools/words.js';
import { holdsSecrets, isLockFile, type Source } from '../code/sources.js';
import type { Kind } from './kinds.js';
import type { Definition, Found, Link, Mention, Places } from './places.js';
import { patternOf, type Spellings } from './spelling.js';
import { testRoutes, type TestRoute } from './test-routes.js';

/** So many declarations are listed with their first line. The others only with their place. */
const WITH_SIGNATURE = 8;
/** So many mentions in text are shown with their line. */
const WITH_TEXT = 8;
/** So few callers are shown with the line of each call. */
const WITH_CALL = 12;
/** More tests than this show only their lines. */
const MANY_TESTS = 15;
/** So many routes to tests are shown, and so many files and names of each. */
const ROUTES = 12;
const ROUTE_FILES = 4;
const ROUTE_TESTS = 12;
/** The routes get at most this part of the lists, and only what the other places leave free. */
const BY_ROUTE = 1 / 4;
/** So many calls are listed. The code of the declaration shows them all. */
const CALLS = 15;
/** So many longer names are listed. */
const LONGER = 10;
/** This part of the lists is for the places that are sorted by what they are. */
const BY_KIND = 4 / 9;
/** More places than this never fit, not even with their numbers alone. */
const MOST_BY_KIND = 1_000;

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
const entitled = (title: string, all: readonly unknown[], { limit }: View) =>
  all.length > limit ? `${title}, ${limit} of ${all.length}` : title;

/** From everything to the numbers only. */
type Level = 0 | 1 | 2 | 3 | 4;
const notes: Record<Level, string> = {
  0: '',
  1: 'Shortened: tests and mentions show only their lines.',
  2: 'Shortened: callers show no lines. Name a part with paths to see it in full.',
  3: 'Shortened: each file shows only its number of lines. Name a part with paths to see more.',
  4: 'Shortened: too many files to name, so folders show their number of lines. Name one with paths.',
};

/** Everything about one name, in at most about `most` characters, without the code. */
export function aboutName(
  found: Found,
  spellings: Spellings | undefined,
  view: View,
  most: number,
): string {
  const deep = view.steps > 1 && found.definitions.length > 0 ? stepsOf(found, view, most / 2) : [];
  const others = othersOf(found, spellings, view);
  const { full, short } = byKind(found, spellings, others, view, most * BY_KIND);
  // > The places by kind give up details first, so that the callers keep theirs.
  const attempts = ([0, 1, 2, 3, 4] as const).flatMap((level) => [
    ...(level === 0 && full ? [{ level, sorted: full }] : []),
    ...(level < 3 && short ? [{ level, sorted: short }] : []),
    { level, sorted: undefined },
  ]);
  type Attempt = (typeof attempts)[number];
  const written = ({ level, sorted }: Attempt, routeLines: readonly string[]) =>
    listed(found, spellings, others, sorted, view, level, { deep, routeLines });
  const sizeOf = (attempt: Attempt) => lengthOf(written(attempt, []));
  const fitting = attempts.find((attempt) => sizeOf(attempt) <= most) ?? attempts.at(-1)!;
  // > A place of the name itself is worth more than a test that may not even run it.
  const routeLines = routesOf(found, view, Math.min(most - sizeOf(fitting), most * BY_ROUTE));
  const note = notes[fitting.level];
  return [...written(fitting, routeLines), ...(note ? [note] : [])].join('\n');
}

/** The lines that have the name only in another spelling or in a longer name. */
function othersOf(found: Found, spellings: Spellings | undefined, view: View): Others {
  const own = new Set([
    ...found.places.map(({ file, line }) => `${file}:${line}`),
    ...found.definitions.map(({ file, block }) => `${file}:${block.start}`),
  ]);
  const all = [...(spellings?.lines ?? [])].flatMap(([file, lines]) =>
    [...lines].filter((line) => !own.has(`${file}:${line}`)).map((line) => ({ file, line })),
  );
  const places = all.filter(({ file, line }) => view.allows(file, line));
  return { places, left: all.length - places.length };
}

interface Others {
  places: { file: string; line: number }[];
  /** How many the filter leaves out. */
  left: number;
}

/** As many steps as fit. The last answer of all is too long and has one step. */
function stepsOf(found: Found, view: View, most: number): string[] {
  for (let steps = view.steps; ; steps--) {
    const lines = tree(found, { ...view, steps });
    if (lengthOf(lines) <= most || steps === 1)
      return steps === view.steps
        ? lines
        : [...lines, `  More than ${plural(steps, 'step')} would be too long here.`];
  }
}

/** Which files import a file, and what it imports from others of the repository. */
export function aboutFile(file: string, view: View, most: number): string {
  const { places, allows, changed, limit } = view;
  const isOther = (from: string) => places.isExample(from) && !places.isExample(file);
  const all = places.imports();
  const importers = all.filter(({ to }) => to === file);
  const into = importers.filter(({ from, line }) => allows(from, line));
  const out = all.filter(({ from, to }) => from === file && allows(to, 0));
  const size = plural(linesIn(places.textOf(file)), 'line');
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

/** Every line that fits the expressions, with its text as long as that fits. */
export function aboutLines(
  rules: readonly string[],
  { places: all, generated }: Pick<Found, 'places' | 'generated'>,
  view: View,
  most: number,
): string {
  const places = firstOf(all, view);
  const found = { name: '', definitions: [], places, elsewhere: [], generated };
  const files = new Set(all.map(({ file }) => file));
  const shown = places.length < all.length ? ` The first ${places.length}:` : '';
  const title = `${rules.join(' ')}: ${plural(all.length, 'line')} in ${plural(files.size, 'file')}.${shown}`;
  const rest = generatedIn(found, view);
  let lines = [...(places.length > 0 ? withCalls(title, places, found, view) : [title]), ...rest];
  for (const [level, note] of [
    [0, 'Shortened: the lines show only their numbers.'],
    [2, notes[2].replace('callers', 'functions')],
    [3, notes[3]],
    [4, notes[4]],
  ] as const) {
    if (lengthOf(lines) <= most) break;
    lines = [title, ...byFile(places, found, view, level), ...rest, note];
  }
  return lines.join('\n');
}

function listed(
  found: Found,
  spellings: Spellings | undefined,
  others: Others,
  /** The places by kind. Without them the answer shows the other spellings apart and counts longer names. */
  byKind: readonly string[] | undefined,
  view: View,
  level: Level,
  /** The callers of callers or the calls of calls, and the tests of the callers. */
  { deep, routeLines }: { deep: readonly string[]; routeLines: readonly string[] },
): string[] {
  const { name, definitions } = found;
  const allowed = ({ file, line }: Mention) => view.allows(file, line);
  const places = found.places.filter(allowed);
  const elsewhere = found.elsewhere.filter(allowed);
  const left =
    found.places.length + found.elsewhere.length - places.length - elsewhere.length + others.left;
  const all = new Set([
    ...places.map(({ file, line }) => `${file}:${line}`),
    ...definitions.map(({ file, block }) => `${file}:${block.start}`),
  ]);
  const files = new Set([...places, ...definitions].map(({ file }) => file));
  const used = places.filter(({ kind }) => kind === 'call' || kind === 'use');
  const tests = used.filter(({ file }) => view.places.isTest(file));
  const examples = used.filter(({ file }) => isApart(file, found, view));
  const code = used.filter(({ file }) => !view.places.isTest(file) && !isApart(file, found, view));
  const of = (kind: Mention['kind'], open: boolean) =>
    code.filter((place) => place.kind === kind && isOpen(place, found) === open);
  const imports = places.filter(({ kind }) => kind === 'import');
  const group = (title: string, own: readonly Mention[], at: Level = level) =>
    own.length > 0
      ? [entitled(title, own, view), ...byFile(firstOf(own, view), found, view, at)]
      : [];
  const called = of('call', false);
  const mayCall = of('call', true);
  const upwards = deep.length > 0 && view.follow === 'callers';
  const linked = new Set(
    (upwards ? definitions : []).flatMap((each) =>
      view.places
        .usersOf(each)
        .flatMap(({ file, lines }) => lines.map((line) => `${file}:${line}`)),
    ),
  );
  const unlinked = ({ file, line }: Mention) => !linked.has(`${file}:${line}`);
  const callsInExamples = examples.filter(({ kind }) => kind === 'call');
  const listedCalls = [called, mayCall, callsInExamples].flatMap((own) =>
    firstOf(own, view),
  ).length;
  const few = level === 0 && listedCalls <= WITH_CALL;
  const callers = (title: string, own: readonly Mention[]) =>
    few
      ? withCalls(entitled(title, own, view), firstOf(own, view), found, view)
      : group(title, own);

  const inExamples = (all: readonly Mention[]) => {
    const vague = all.filter((place) => place.kind === 'use' && isOpen(place, found));
    const own = all.filter((place) => !vague.includes(place));
    const isCalled = own.every(({ kind }) => kind === 'call');
    return [
      ...(own.length === 0 && vague.length > 0 ? [EXAMPLES] : []),
      ...(isCalled ? callers(EXAMPLES, own) : group(EXAMPLES, own)),
      ...mayUse(vague, view, level).map((line) => `  ${line}`),
    ];
  };

  return [
    (all.size + others.places.length + left === 0 && found.generated.size > 0
      ? `${name}: nothing that a person wrote contains it.`
      : `${name}: ${sizeOf(all.size, files.size, others)}`) +
      (left > 0 ? ` The filter leaves out ${plural(left, 'other line')}.` : ''),
    ...declared(definitions, view),
    ...(upwards
      ? [
          ...deep,
          ...callers('may be called by', mayCall.filter(unlinked)),
          ...inExamples(examples.filter(unlinked)),
        ]
      : [
          ...callers('called by', called),
          ...group('used by', of('use', false)),
          ...callers('may be called by', mayCall),
          ...mayUse(of('use', true), view, level),
          ...inExamples(examples),
        ]),
    ...group('tests', tests, level === 0 && tests.length > MANY_TESTS ? 1 : level),
    ...(tests.some((place) => isOpen(place, found)) ||
    examples.some((place) => place.kind === 'call' && isOpen(place, found))
      ? [OPEN]
      : []),
    ...routeLines,
    ...(imports.length > 0 ? [importedIn(imports, view, level, byKind !== undefined)] : []),
    ...group(
      'in strings',
      places.filter(({ file, kind }) => kind === 'string' && !view.places.isTest(file)),
    ),
    ...(byKind ?? mentionsInText(found, places.filter(isInText(view)), view, level)),
    ...(deep.length > 0 && !upwards ? deep : calls(found, view)),
    ...(spellings && !byKind ? spelled(spellings, view, isWord(name) ? 2 : level) : []),
    ...(others.places.length > 0 && !byKind
      ? ['  Too many to show every line. Name a part with paths to see where they stand.']
      : []),
    ...(spellings ? namedLike(spellings, view) : []),
    ...(elsewhere.length > 0
      ? [
          `${plural(elsewhere.length, 'place')} of something else with this name: ${brief(elsewhere, level)}`,
        ]
      : []),
    ...generatedIn(byKind && spellings ? { generated: withOthers(found, spellings) } : found, view),
  ];
}

/** `5 lines in 3 files`, and how many more lines have the name in another form. */
function sizeOf(lines: number, files: number, { places }: Others): string {
  const more = plural(places.length, 'line');
  const within = plural(new Set(places.map(({ file }) => file)).size, 'file');
  if (places.length === 0) return `${plural(lines, 'line')} in ${plural(files, 'file')}.`;
  if (lines === 0) return `${more} in ${within}, all with another spelling or a longer name.`;
  return `${plural(lines, 'line')} in ${plural(files, 'file')}. Also ${more} in ${within} with another spelling or a longer name.`;
}

/** Whether the name only stands in a text of the code or of a document, where nothing uses it. */
const isInText =
  ({ places }: View) =>
  ({ file, kind }: Mention) =>
    kind === 'text' || (kind === 'string' && places.isTest(file));

/** An agent that takes the listed tests for all of them misses those that start a command. */
const UNSEEN =
  'Other tests may run it through a command, a fixture or a framework, which is not seen here, so search for those too.';
/** Said when the search for routes stopped after many functions, so that more tests may reach it. */
const MANY = 'Many functions lead to it, so not all were followed. More tests may reach it.';
const EXAMPLES = 'evals and examples';
/** Explains the mark of a place that nothing ties to one of the declarations. */
const OPEN = '  (? = may mean another thing)';

/**
 * Whether a place belongs to evals, benchmarks or examples, and not to the code itself. Where one of
 * them declares the name, its own places are the ones to show.
 */
const isApart = (file: string, { definitions }: Found, { places }: View) =>
  places.isExample(file) &&
  (definitions.length === 0 || definitions.some((each) => !places.isExample(each.file)));

/** The generated files with the name in any form. */
const withOthers = ({ generated }: Found, spellings: Spellings): Found['generated'] =>
  new Map([...generated, ...spellings.generated]);

function generatedIn({ generated }: Pick<Found, 'generated'>, view: View): string[] {
  const own = [...generated].filter(([file]) => view.allows(file, 0));
  if (own.length === 0) return [];
  const shown = own.slice(0, 10).map(([file, count]) => `${file} ${plural(count, 'line')}`);
  const more = own.length > 10 ? `, and ${own.length - 10} more` : '';
  return [`in generated files or data: ${shown.join(', ')}${more}`];
}

/** A word of everyday language, which documents use for other things too. */
const isWord = (name: string) => /^\p{Lu}?\p{Ll}+$/u.test(name);

/** Whether nothing shows that the place means one of the declarations. */
const isOpen = ({ kind, of }: Mention, { definitions }: Found) =>
  (kind === 'call' || kind === 'use') && of === undefined && definitions.length > 0;

function declared(definitions: readonly Definition[], { limit }: View): string[] {
  if (definitions.length === 0) return [];
  const many = definitions.length > 1;
  // > Overloads, a getter with its setter, or a Python function that a later one replaces.
  const again = groupBy(definitions, ({ file, block }) => `${block.path} in ${file}`);
  const repeated = [...again].filter(([, own]) => own.length > 1).map(([where]) => where);
  return [
    many
      ? `defined ${definitions.length} times${definitions.length > limit ? `, ${limit} shown` : ''}. A place without a number means (1).`
      : 'defined in',
    ...definitions.slice(0, limit).map(({ file, block }, at) => {
      const number = many ? `(${at + 1}) ` : '';
      const signature = at < WITH_SIGNATURE ? ` ${oneLine(block.signature, 160)}` : '';
      const path = block.path === block.name ? '' : ` ${block.path}`;
      return `  ${number}${file}:${spanOf(block)}${path}${signature ? ` |${signature}` : ''}`;
    }),
    ...(repeated.length > 0
      ? [`  The numbers do not tell apart what one file defines again: ${repeated.join(', ')}`]
      : []),
  ];
}

const nameOf = (block: Block | undefined) => {
  if (!block) return 'top level';
  return block.kind === 'test' && /\W/.test(block.name)
    ? `"${oneLine(block.name, 60)}"`
    : block.path.length > 80
      ? block.name
      : block.path;
};

/** The places of each file, named by the function around them. */
function byFile(places: readonly Mention[], found: Found, view: View, level: Level): string[] {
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
function withCalls(title: string, places: readonly Mention[], found: Found, view: View): string[] {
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

const titled = (file: string, { changed }: View) =>
  changed.has(file) ? `${file} (changed)` : file;

function sorted<T>(files: Map<string, T[]>, { changed }: View): [string, T[]][] {
  return [...files].sort(([a], [b]) => Number(changed.has(b)) - Number(changed.has(a)));
}

function importedIn(imports: readonly Mention[], view: View, level: Level, each: boolean): string {
  const files = sorted(
    groupBy(imports, ({ file }) => file),
    view,
  ).map(([file]) => file);
  const shown = each ? files.slice(0, view.limit) : level === 0 && files.length <= 6 ? files : [];
  const rest = shown.length < files.length ? `, and ${files.length - shown.length} more` : '';
  const named = shown.length > 0 ? `: ${shown.join(', ')}${rest}` : '';
  return `imported in ${plural(files.length, 'file')}${named}`;
}

/**
 * The tests that reach it only through its callers, by the route that leads to them. The nearest
 * routes name their tests as long as there is room, and the others count them in each file. When
 * that is too long as well, one line says how many there are.
 */
function routesOf(found: Found, view: View, room: number): string[] {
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

/** Reading a part of an unknown object says little, so these places get no function. */
function mayUse(places: readonly Mention[], view: View, level: Level): string[] {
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

function mentionsInText(found: Found, all: readonly Mention[], view: View, level: Level): string[] {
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
function byKind(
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

/** `longer names: saveOrderDraft 5, resaveOrder 1, and 3 more` */
function counted(title: string, forms: ReadonlyMap<string, number>, { limit }: View): string[] {
  if (forms.size === 0) return [];
  const all = [...forms].sort((a, b) => b[1] - a[1]);
  const most = Math.min(LONGER, limit);
  const more = all.length > most ? `, and ${all.length - most} more` : '';
  const shown = all.slice(0, most).map(([form, count]) => `${form} ${count}`);
  return [`${title}: ${shown.join(', ')}${more}`];
}

/** What the first declaration that calls something calls, and how many others do. */
function calls({ definitions }: Found, view: View): string[] {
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
function tree({ definitions }: Found, view: View): string[] {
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

/**
 * Says which files with secrets were not searched. It must not depend on what they hold, because
 * one question after the other could otherwise guess a secret.
 */
export function unsearched(sources: readonly Source[], { allows }: View, what: string): string[] {
  const files = sources.filter(({ file }) => holdsSecrets(file) && allows(file, 0));
  const shown = files.slice(0, 5).map(({ file }) => file);
  const more = files.length > 5 ? `, and ${files.length - 5} more` : '';
  return files.length > 0
    ? [`Not searched ${what}, because they may hold secrets: ${shown.join(', ')}${more}`]
    : [];
}

function spelled(spellings: Spellings, view: View, level: Level): string[] {
  return [
    ...formsIn('other spellings', spellings, view, level),
    ...counted('longer names', spellings.longer, view),
  ];
}

/** Where each other spelling stands. */
function formsIn(title: string, { same }: Spellings, view: View, level: Level): string[] {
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

function namedLike({ files }: Spellings, view: View): string[] {
  const named = files.filter((file) => view.allows(file, 0));
  return named.length > 0 && named.length <= 10 ? [`files named like it: ${named.join(', ')}`] : [];
}

// -- Short forms

function brief(places: readonly Mention[], level: Level): string {
  const files = groupBy(places, ({ file }) => file);
  if (level > 1 || files.size > 12) return `in ${plural(files.size, 'file')}`;
  return [...files].map(([file, own]) => `${file}:${spans(own)}`).join(', ');
}

function folders(files: readonly (readonly [string, readonly unknown[]])[]): string[] {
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
function spans(places: readonly { line: number }[]): string {
  const ranges: { start: number; end: number }[] = [];
  const lines = [...new Set(places.map(({ line }) => line))].sort((a, b) => a - b);
  for (const line of lines) {
    const last = ranges.at(-1);
    if (last && line === last.end + 1) last.end = line;
    else ranges.push({ start: line, end: line });
  }
  return ranges.map(spanOf).join(', ');
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

// -- Code

/**
 * The code of declarations, or of the functions that call them. `total` counts all that the
 * answer names, so that those beyond `targets` are said to be left out too.
 */
export function codeOf(
  places: Places,
  targets: readonly { file: string; block: Block }[],
  most: number,
  total = targets.length,
): string[] {
  const shown: string[] = [];
  let left = most;
  for (const { file, block } of targets) {
    const code = places.code(file);
    if (!code || left < 300) break;
    const text = blockText({ file, text: places.textOf(file), code }, block, left);
    shown.push(text);
    left -= text.length;
  }
  const missing = total - shown.length;
  return [
    ...shown,
    ...(missing > 0
      ? [`The code of ${missing} more is not shown. file_inspect reads each by its name.`]
      : []),
  ];
}
