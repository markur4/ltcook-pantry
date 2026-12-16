/** Answers a question about names, or about what code does, for one repository. */
import { posix } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { blockAt, oneLine } from '../code/code.js';
import { CodeReader, isTest, pathFilter, readSources, type Source } from '../code/repository.js';
import type { Place, Run } from '../place/run.js';
import { aboutFile, aboutName, codeOf, type View } from './answer.js';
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
    if (where.code === 127) return `Git was not found. ${where.searched}`;
    const [root, shared] = where.stdout.trim().split('\n');
    if (where.code !== 0 || !root || !shared)
      return `${place.directory} is no Git checkout. code_trace reads Git repositories. Use Grep here.`;
    const top = { ...place, directory: root };
    const [sources, changed] = await Promise.all([
      readSources(this.run, top, signal),
      asked.base === undefined ? new Set<string>() : this.changedSince(top, asked.base, signal),
    ]);
    if ('problem' in sources) return sources.problem;
    const missing = changed === undefined;
    const places = new Places(sources, this.reader, `${place.distro ?? ''}\0${root}`);
    const view: View = {
      places,
      allows: filterOf(places, asked),
      changed: withTests(sources, changed ?? new Set()),
      steps: asked.steps ?? (asked.follow ? 2 : 1),
      follow: asked.follow ?? 'callers',
    };

    const { names = [], question, to } = asked;
    const parts = missing
      ? [
          `"${asked.base}" is no revision that this branch shares a commit with, so no file comes first.`,
        ]
      : [];
    for (const name of names) parts.push(this.aboutOne(name, asked, view, sources, names.length));
    if (to !== undefined) for (const name of names) parts.push(wayText(places, name, to));
    if (question !== undefined) {
      // > Every clone of a repository names the same remote, so they can share one index.
      const remote = await this.run(top, 'git', ['config', '--get', 'remote.origin.url'], options);
      const repository = remote.stdout.trim() || shared;
      parts.push(
        await this.aboutQuestion(question, names, { top, repository, sources, view, signal }),
      );
    }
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
    const nothing = definitions.length + found.places.length + found.elsewhere.length === 0;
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
        ...(close.length > 0 ? ['Places that share words with it:', ...close] : []),
        'Say what it does with question to search by meaning.',
      ].join('\n');
    }
    const text = aboutName(found, spellings, view, Math.floor(LISTS / count));
    const most = Math.floor(CODE / count);
    const own = definitions.filter(({ file }) => !isTest(file));
    const targets = code === 'none' ? [] : (own.length > 0 ? own : definitions).slice(0, 2);
    const users = code === 'callers' ? this.callers(view, targets) : [];
    const shown = [
      ...codeOf(view.places, targets, most),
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
      signal: AbortSignal;
    },
  ): Promise<string> {
    const { top, sources, view, signal } = repository;
    const patterns = names.map(patternOf);
    const named = (text: string) => patterns.some((pattern) => text.search(pattern) >= 0);
    const searched = sources.filter(({ file }) => view.allows(file, 0));
    const { best, how } = await this.similar.find(
      { place: top, repository: repository.repository, sources: searched },
      [...names, question].join('. '),
      {
        ...(names.length > 0 ? { named } : {}),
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

/** Tests a place against `paths` and `lines`. The line 0 asks for the file alone. */
function filterOf(places: Places, { paths, lines = [] }: Question): View['allows'] {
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
  const wanted = rules.filter(({ out }) => !out);
  const texts = new Map<string, string[]>();
  return (file, line) => {
    if (!inPath(file)) return false;
    if (rules.length === 0 || line === 0) return true;
    const own = texts.get(file) ?? places.textOf(file).split('\n');
    texts.set(file, own);
    const text = (own[line - 1] ?? '').slice(0, 2_000);
    const fits = ({ pattern }: { pattern: RegExp }) => matches(pattern, text);
    return (
      !rules.some((rule) => rule.out && fits(rule)) && (wanted.length === 0 || wanted.some(fits))
    );
  };
}

const sandbox = createContext({});
/** Some expressions would run for hours on a short text, and nothing else could answer meanwhile. */
function matches(pattern: RegExp, text: string): boolean {
  sandbox.pattern = pattern;
  sandbox.text = text;
  try {
    return runInContext('pattern.test(text)', sandbox, { timeout: 1_000 }) as boolean;
  } catch {
    throw new Refusal(
      `lines: ${pattern.source} takes too long. Write it without nested repetition.`,
    );
  }
}

function wayText(places: Places, from: string, to: string): string {
  const [start, end] = [from, to].map((name) => places.definitionsOf(name));
  const missing = [from, to].filter((_, at) => [start, end][at]!.length === 0);
  if (missing.length > 0)
    return `No way from ${from} to ${to}: nothing declares ${missing.join(' or ')}.`;
  const forth = places.way(start!, end!, FARTHEST);
  const way = forth ?? places.way(end!, start!, FARTHEST);
  if (!way)
    return `No calls lead from ${from} to ${to} or back within ${FARTHEST} steps. A call through a variable or a framework is not seen.`;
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
  return [
    ...(users.length > 0
      ? [
          `  called by ${shown(users.map(({ file, block }) => `${block?.path ?? 'top level'} ${file}`))}`,
        ]
      : []),
    ...(calls.length > 0
      ? [`  calls ${shown(calls.map(({ file, block }) => `${block.path} ${file}:${block.start}`))}`]
      : []),
  ];
}
