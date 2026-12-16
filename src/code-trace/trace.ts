/** Answers a question about names, or about what code does, for one repository. */
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { blockAt, oneLine } from '../code/code.js';
import {
  CodeReader,
  holdsSecrets,
  isTest,
  pathFilter,
  readSources,
  type Source,
} from '../code/repository.js';
import { hostPath, type Place, type Run } from '../place/run.js';
import { aboutFile, aboutLines, aboutName, codeOf, unsearched, type View } from './answer.js';
import type { Colgrep } from './colgrep.js';
import { Places, type Definition } from './places.js';
import { SimilarPlaces } from './similar.js';
import { patternOf, spellingsOf } from './spelling.js';

export interface Question {
  names?: string[] | undefined;
  question?: string | undefined;
  steps?: number | undefined;
  follow?: 'callers' | 'calls' | undefined;
  to?: string | undefined;
  code?: 'definition' | 'callers' | 'none' | undefined;
  paths?: string[] | undefined;
  lines?: string[] | undefined;
  base?: string | undefined;
}

/** How long the lists and the code of an answer may be, together for all names. */
const LISTS = 9_000;
const CODE = 6_000;
/** How many places an answer to a question shows, and for how many it names callers and calls. */
const SIMILAR = { withName: 12, withoutName: 8 };
/** So many more are only named, because the right one is not always among the first. */
const MORE = 14;
const WITH_LINKS = 4;
/** So many milliseconds may the expressions of `lines` take together, for all files. */
const PATIENCE = 3_000;
/** How many steps apart two names may be. */
const FARTHEST = 8;

/** What the agent can correct. Its message is the answer. */
class Refusal extends Error {}

export class Tracer {
  private readonly reader = new CodeReader();
  private readonly similar: SimilarPlaces;

  constructor(
    private readonly run: Run,
    colgrep: Colgrep,
  ) {
    this.similar = new SimilarPlaces(colgrep);
  }

  async answer(place: Place, asked: Question, signal: AbortSignal): Promise<string> {
    try {
      return await this.trace(place, asked, signal);
    } catch (error) {
      if (error instanceof Refusal) return error.message;
      throw error;
    }
  }

  private async trace(place: Place, asked: Question, signal: AbortSignal): Promise<string> {
    const options = { signal, timeoutSeconds: 60 };
    const folders = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'];
    const where = await this.run(place, 'git', folders, options);
    // > A missing folder fails just like a missing program.
    if (where.code === 127)
      return existsSync(hostPath(place))
        ? `Git was not found. ${where.searched}`
        : `${place.directory} does not exist.`;
    const [root, shared] = where.stdout.trim().split('\n');
    // > Outside of a repository the folder is read as it is, as LTCook's search did.
    const top = where.code === 0 && root ? { ...place, directory: root } : place;
    const [sources, changed] = await Promise.all([
      readSources(this.run, top, signal, { loose: true }),
      asked.base === undefined ? new Set<string>() : this.changedSince(top, asked.base, signal),
    ]);
    if ('problem' in sources) return sources.problem;
    const missing = changed === undefined;
    const places = new Places(sources, this.reader, `${place.distro ?? ''}\0${top.directory}`);
    const { allows, matching, holds } = filterOf(sources, asked);
    const view: View = {
      places,
      allows,
      changed: withTests(sources, changed ?? new Set()),
      steps: asked.steps ?? (asked.follow ? 2 : 1),
      follow: asked.follow ?? 'callers',
    };

    const { names = [], question, to } = asked;
    const parts = missing
      ? [
          where.code === 0
            ? `"${asked.base}" is no revision that this branch shares a commit with, so no file comes first.`
            : 'Outside of Git nothing is known about changes, so no file comes first.',
        ]
      : [];
    for (const name of names) parts.push(this.aboutOne(name, asked, view, sources, names.length));
    if (to !== undefined) for (const name of names) parts.push(wayText(places, name, to));
    if (names.length === 0 && question === undefined)
      parts.push(aboutLines(asked.lines ?? [], places.matching(matching), view, LISTS));
    if (asked.lines) parts.push(...unsearched(sources, view, 'with `lines`'));
    if (question !== undefined) {
      // > Every clone of a repository names the same remote, so they can share one index.
      const remote = await this.run(top, 'git', ['config', '--get', 'remote.origin.url'], options);
      const repository = remote.stdout.trim() || shared || top.directory;
      parts.push(
        await this.aboutQuestion(question, names, {
          top,
          repository,
          sources,
          view,
          holds,
          signal,
        }),
      );
    }
    if (sources.some(({ file }) => file === '.gitmodules'))
      parts.push('Submodules are not read. Name one with checkout.');
    return parts.join('\n\n');
  }

  private aboutOne(
    name: string,
    { code = 'definition' }: Question,
    view: View,
    sources: readonly Source[],
    count: number,
  ): string {
    const found = view.places.find(name);
    const { definitions } = found;
    // > The parts of `Order.save` are common words. Other spellings of them would say nothing.
    const spellings =
      definitions.length > 0 && name.includes('.') ? undefined : spellingsOf(sources, name);
    const { places, elsewhere, generated } = found;
    const nothing = definitions.length + places.length + elsewhere.length + generated.size === 0;
    const file = definitions.length === 0 ? view.places.fileNamed(name) : undefined;
    if (file !== undefined) {
      const most = Math.floor(LISTS / count / 2);
      const about = aboutFile(file, view, most);
      return nothing ? about : `${about}\n\n${aboutName(found, undefined, view, most)}`;
    }
    if (nothing && spellings!.same.size + spellings!.longer.size === 0) {
      const close = this.similar
        .byWords(sources, name, 3)
        .map(({ file, line, end, name }) => `  ${file}:${line}-${end}${name ? ` ${name}` : ''}`);
      return [
        `${name}: no file contains it in any spelling.`,
        ...unsearched(sources, view, 'for parts of longer words'),
        ...(close.length > 0 ? ['Places that share words with it:', ...close] : []),
        'Say what it does with question to search by meaning.',
      ].join('\n');
    }
    const text = aboutName(found, spellings, view, Math.floor(LISTS / count));
    const most = Math.floor(CODE / count);
    const own = definitions.filter(({ file }) => !isTest(file));
    const ranked = code === 'none' ? [] : own.length > 0 ? own : definitions;
    const targets = ranked.slice(0, 2);
    const users = code === 'callers' ? this.callers(view, targets) : [];
    const shown = [
      ...codeOf(view.places, targets, most, ranked.length),
      ...codeOf(view.places, users, users.length > 0 ? Math.floor(LISTS / count) : 0),
    ];
    return [text, ...shown].join('\n\n');
  }

  private callers({ places, allows }: View, targets: readonly Definition[]): Definition[] {
    return targets
      .flatMap((target) => places.usersOf(target))
      .flatMap(({ file, block, lines }) =>
        block && lines.some((line) => allows(file, line)) ? [{ file, block }] : [],
      );
  }

  private async aboutQuestion(
    question: string,
    names: readonly string[],
    repository: {
      top: Place;
      repository: string;
      sources: readonly Source[];
      view: View;
      holds: Filter['holds'];
      signal: AbortSignal;
    },
  ): Promise<string> {
    const { top, sources, view, holds, signal } = repository;
    const patterns = names.map(patternOf);
    const named = (text: string) => patterns.some((pattern) => text.search(pattern) >= 0);
    const searched = sources.filter(({ file }) => view.allows(file, 0));
    const { best, how } = await this.similar.find(
      { place: top, repository: repository.repository, sources: searched },
      [...names, question].join('. '),
      {
        ...(names.length > 0 ? { named } : {}),
        holds,
        most: names.length > 0 ? SIMILAR.withName : SIMILAR.withoutName + MORE,
        signal,
      },
    );
    if (best.length === 0) return `Nothing fits "${question}" (searched ${how}).`;
    const title =
      names.length > 0
        ? `Places that may belong to it without its name, the best one per file (found ${how}):`
        : `Best places for "${question}", one per file (found ${how}):`;
    const detailed = names.length > 0 ? best.length : SIMILAR.withoutName;
    const shown = best.slice(0, detailed).map(({ piece, lines }, at) => {
      const { file, line, end, name, text } = piece;
      const code = view.places.code(file);
      // > The name of the whole function says more than that of the piece inside of it.
      const block = code && blockAt(code, line + lines[0]!, ({ kind }) => kind !== 'field');
      const own = text.split('\n');
      const whole = block && block.start >= line && block.end <= end;
      const links =
        at < WITH_LINKS && block && (whole || block.kind === 'function')
          ? linksOf(view.places, { file, block })
          : [];
      const [start, last] = block && links.length > 0 ? [block.start, block.end] : [line, end];
      return [
        `${file}:${start}-${last} ${block?.path ?? name}`.trimEnd(),
        ...lines.map((each) => `  ${line + each}: ${oneLine(own[each]!, 160)}`),
        ...links,
      ].join('\n');
    });
    const hint =
      names.length > 0
        ? 'These are guesses. If one uses another word for it, ask for that word with names.'
        : 'These are guesses. Ask for a name from here with names to see all its places.';
    const more = best.slice(detailed).map(({ piece: { file, line, name } }) => {
      return `${file}:${line}${name ? ` ${name}` : ''}`;
    });
    const rest = more.length > 0 ? [`Less likely: ${more.join(', ')}`] : [];
    return [title, ...shown, ...rest, hint].join('\n');
  }

  /** The files that changed since a revision, also uncommitted ones. Nothing without the revision. */
  private async changedSince(
    place: Place,
    base: string,
    signal: AbortSignal,
  ): Promise<Set<string> | undefined> {
    const git = (...args: string[]) => this.run(place, 'git', args, { signal, timeoutSeconds: 60 });
    const start = await git('merge-base', '--end-of-options', base, 'HEAD');
    if (start.code !== 0) return undefined;
    const [changed, added] = await Promise.all([
      git('diff', '--name-only', '-z', start.stdout.trim()),
      git('ls-files', '--others', '--exclude-standard', '-z'),
    ]);
    return new Set(`${changed.stdout}${added.stdout}`.split('\0').filter(Boolean));
  }
}

/** A test counts as changed with the file that it tests. LTCook went by the same names. */
function withTests(sources: readonly Source[], changed: ReadonlySet<string>): Set<string> {
  const stem = (file: string) =>
    posix.basename(file, posix.extname(file)).replace(/^test_|[._-](?:test|spec)$/, '');
  const stems = new Set([...changed].filter((file) => !isTest(file)).map(stem));
  const tests = sources.filter(({ file }) => isTest(file) && stems.has(stem(file)));
  return new Set([...changed, ...tests.map(({ file }) => file)]);
}

interface Filter {
  allows: View['allows'];
  /** The lines of a file that both filters let through. */
  matching: (file: string) => readonly number[];
  /** Whether a piece of a file has a wanted line, and none that is to be left out. */
  holds: (piece: { file: string; line: number; end: number }) => boolean;
}

/** Tests places against `paths` and `lines`. */
function filterOf(sources: readonly Source[], { paths, lines = [] }: Question): Filter {
  const inPath = pathFilter(paths);
  const rules = lines.map((rule) => {
    const out = rule.startsWith('!');
    try {
      return { out, pattern: new RegExp(out ? rule.slice(1) : rule, 'u') };
    } catch {
      throw new Refusal(
        `lines: "${rule}" is no regular expression. Write \\ before . ( [ and the like.`,
      );
    }
  });
  if (rules.length === 0)
    return { allows: inPath, matching: () => [], holds: ({ file }) => inPath(file) };
  const fits = fittingLines(
    rules,
    sources.filter(({ file }) => inPath(file) && !holdsSecrets(file)),
  );
  const fitting = (file: string, line: number) => fits.get(file)?.has(line) ?? false;
  return {
    // > The line 0 asks for the file alone.
    allows: (file, line) => inPath(file) && (line === 0 || fitting(file, line)),
    matching: (file) => [...(fits.get(file)?.wanted ?? [])].filter((line) => fitting(file, line)),
    holds: ({ file, line, end }) => {
      const own = fits.get(file);
      const span = Array.from({ length: end - line + 1 }, (_, at) => line + at);
      return (
        own !== undefined &&
        !span.some((each) => own.out.has(each)) &&
        span.some((each) => own.has(each))
      );
    },
  };
}

/** The lines of a file, counted from 1, that the rules want, and that one with `!` leaves out. */
interface Fitting {
  /** Nothing when each rule only leaves out, so that every other line is wanted. */
  wanted: ReadonlySet<number> | undefined;
  out: ReadonlySet<number>;
  has: (line: number) => boolean;
}

const script = `texts.map((lines) =>
  [false, true].map((out) => {
    const own = rules.filter((rule) => rule.out === out);
    return lines.flatMap((line, at) =>
      own.some(({ pattern }) => pattern.test(line)) ? [at + 1] : [],
    );
  }),
)`;

/**
 * Tests all files in one run, which ends in time. Some expressions would take hours for a short
 * text, and nothing else could answer meanwhile.
 */
function fittingLines(
  rules: readonly { out: boolean; pattern: RegExp }[],
  sources: readonly Source[],
): Map<string, Fitting> {
  const texts = sources.map(({ text }) => text.split('\n').map((line) => line.slice(0, 2_000)));
  const some = rules.some(({ out }) => !out);
  try {
    const sandbox = createContext({ rules, texts });
    const found = runInContext(script, sandbox, { timeout: PATIENCE }) as [number[], number[]][];
    return new Map(
      found.map(([lines, left], at) => {
        const [wanted, out] = [some ? new Set(lines) : undefined, new Set(left)];
        const has = (line: number) => (wanted?.has(line) ?? true) && !out.has(line);
        return [sources[at]!.file, { wanted, out, has }];
      }),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
    const own = rules.map(({ out, pattern }) => `${out ? '!' : ''}${pattern.source}`).join(' ');
    throw new Refusal(
      `lines: ${own} took longer than ${PATIENCE / 1000} seconds for ${sources.length} files. ` +
        'Name a part with paths, or write it without nested repetition.',
    );
  }
}

function wayText(places: Places, from: string, to: string): string {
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
function linksOf(places: Places, target: Definition): string[] {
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
