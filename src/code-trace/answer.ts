/** Writes what is known about a name as text. A long answer gives up details, and counts them. */
import { isWord } from '../code/names.js';
import { lengthOf } from '../code/outline.js';
import { holdsSecrets, type Source } from '../code/sources.js';
import { plural } from '../tools/words.js';
import type { Found, Mention } from './places.js';
import type { Spellings } from './spelling.js';
import { declared } from './definitions.js';
import {
  brief,
  byFile,
  EXAMPLES,
  entitled,
  firstOf,
  importedIn,
  isApart,
  isOpen,
  mayUse,
  notes,
  OPEN,
  type Level,
  type Others,
  type View,
  withCalls,
} from './place-lists.js';
import { calls, tree } from './steps.js';
import { routesOf } from './test-lists.js';
import { namedLike, spelled, withOthers } from './spelling-lists.js';
import { byKind, isInText, mentionsInText } from './text-lists.js';

/** So few callers are shown with the line of each call. */
const WITH_CALL = 12;
/** More tests than this show only their lines. */
const MANY_TESTS = 15;

/** The routes get at most this part of the lists, and only what the other places leave free. */
const BY_ROUTE = 1 / 4;

/** This part of the lists is for the places that are sorted by what they are. */
const BY_KIND = 4 / 9;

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

/** The places of one name, sorted into the groups that `listed` writes. */
interface Sorted {
  places: Mention[];
  elsewhere: Mention[];
  left: number;
  all: Set<string>;
  files: Set<string>;
  tests: Mention[];
  examples: Mention[];
  imports: Mention[];
  upwards: boolean;
  unlinked: (place: Mention) => boolean;
  calledBy: Mention[];
  mayCalledBy: Mention[];
  usedBy: Mention[];
  mayUsedBy: Mention[];
  callsInExamples: Mention[];
}

/** Sorts the places of a name into the callers, uses, tests, examples and imports of `listed`. */
function sortedPlaces(found: Found, others: Others, view: View, deep: readonly string[]): Sorted {
  const { definitions } = found;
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
  const upwards = deep.length > 0 && view.follow === 'callers';
  const linked = new Set(
    (upwards ? definitions : []).flatMap((each) =>
      view.places
        .usersOf(each)
        .flatMap(({ file, lines }) => lines.map((line) => `${file}:${line}`)),
    ),
  );
  return {
    places,
    elsewhere,
    left,
    all,
    files,
    tests,
    examples,
    imports,
    upwards,
    unlinked: ({ file, line }: Mention) => !linked.has(`${file}:${line}`),
    calledBy: of('call', false),
    mayCalledBy: of('call', true),
    usedBy: of('use', false),
    mayUsedBy: of('use', true),
    callsInExamples: examples.filter(({ kind }) => kind === 'call'),
  };
}

/** A title with the places of each file, or nothing when there are none. */
function group(
  title: string,
  own: readonly Mention[],
  at: Level,
  found: Found,
  view: View,
): string[] {
  return own.length > 0
    ? [entitled(title, own, view), ...byFile(firstOf(own, view), found, view, at)]
    : [];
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
  const {
    places,
    elsewhere,
    left,
    all,
    files,
    tests,
    examples,
    imports,
    upwards,
    unlinked,
    calledBy,
    mayCalledBy,
    usedBy,
    mayUsedBy,
    callsInExamples,
  } = sortedPlaces(found, others, view, deep);
  const listedCalls = [calledBy, mayCalledBy, callsInExamples].flatMap((own) =>
    firstOf(own, view),
  ).length;
  const few = level === 0 && listedCalls <= WITH_CALL;
  const callers = (title: string, own: readonly Mention[]) =>
    few
      ? withCalls(entitled(title, own, view), firstOf(own, view), found, view)
      : group(title, own, level, found, view);

  const inExamples = (all: readonly Mention[]) => {
    const vague = all.filter((place) => place.kind === 'use' && isOpen(place, found));
    const own = all.filter((place) => !vague.includes(place));
    const isCalled = own.every(({ kind }) => kind === 'call');
    return [
      ...(own.length === 0 && vague.length > 0 ? [EXAMPLES] : []),
      ...(isCalled ? callers(EXAMPLES, own) : group(EXAMPLES, own, level, found, view)),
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
          ...callers('may be called by', mayCalledBy.filter(unlinked)),
          ...inExamples(examples.filter(unlinked)),
        ]
      : [
          ...callers('called by', calledBy),
          ...group('used by', usedBy, level, found, view),
          ...callers('may be called by', mayCalledBy),
          ...mayUse(mayUsedBy, view, level),
          ...inExamples(examples),
        ]),
    ...group('tests', tests, level === 0 && tests.length > MANY_TESTS ? 1 : level, found, view),
    ...(tests.some((place) => isOpen(place, found)) ||
    examples.some((place) => place.kind === 'call' && isOpen(place, found))
      ? [OPEN]
      : []),
    ...routeLines,
    ...(imports.length > 0 ? [importedIn(imports, view, level, byKind !== undefined)] : []),
    ...group(
      'in strings',
      places.filter(({ file, kind }) => kind === 'string' && !view.places.isTest(file)),
      level,
      found,
      view,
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

function generatedIn({ generated }: Pick<Found, 'generated'>, view: View): string[] {
  const own = [...generated].filter(([file]) => view.allows(file, 0));
  if (own.length === 0) return [];
  const shown = own.slice(0, 10).map(([file, count]) => `${file} ${plural(count, 'line')}`);
  const more = own.length > 10 ? `, and ${own.length - 10} more` : '';
  return [`in generated files or data: ${shown.join(', ')}${more}`];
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
