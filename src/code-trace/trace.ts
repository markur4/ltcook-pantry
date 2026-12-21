/** Answers a question about names, or about what code does, for one repository. */
import { posix } from 'node:path';
import { blockAt, oneLine } from '../code/code.js';
import {
  CodeReader,
  isTest,
  readSources,
  sameSources,
  type Problem,
  type Source,
} from '../code/sources.js';
import { gitReason } from '../git/reason.js';
import { readGit } from '../git/read.js';
import { Refusal } from '../tools/tool.js';
import { missingFolder } from '../place/paths.js';
import type { Place, Run, RunResult } from '../place/run.js';
import { aboutFile } from './file-answer.js';
import { aboutLines, aboutName, unsearched } from './answer.js';
import { codeOf } from './definitions.js';
import { choiceText } from './choice.js';
import type { Colgrep } from './colgrep.js';
import { filterOf, type Filter } from './filter.js';
import { firstOf, type View } from './place-lists.js';
import { Places, type Definition } from './places.js';
import { SimilarPlaces } from './similar.js';
import { patternOf, spellingsOf } from './spelling.js';
import { linksOf, wayText } from './way.js';
import { wholeText } from './whole.js';

export interface Question {
  names?: string[] | undefined;
  question?: string | undefined;
  steps?: number | undefined;
  follow?: 'callers' | 'calls' | undefined;
  to?: string | undefined;
  code?: 'definition' | 'callers' | 'none' | 'whole' | undefined;
  paths?: string[] | undefined;
  lines?: string[] | undefined;
  base?: string | undefined;
  limit?: number | undefined;
}

/** How long the lists and the code of an answer may be, together for all names. */
const LISTS = 9_000;
const CODE = 6_000;
/** How many places the list of other words for a name has, and for how many it names callers and calls. */
const SIMILAR = 12;
const WITH_LINKS = 4;

export class Tracer {
  private readonly reader = new CodeReader();
  private readonly similar: SimilarPlaces;
  /** What the last question found. It holds for the next one while no file has changed. */
  private last: { checkout: string; sources: readonly Source[]; places: Places } | undefined;

  constructor(
    private readonly run: Run,
    colgrep: Colgrep,
  ) {
    this.similar = new SimilarPlaces(colgrep);
  }

  async answer(place: Place, asked: Question, signal: AbortSignal): Promise<string> {
    const { top, shared, git } = await this.checkoutOf(place, signal);
    const { sources, view, holds, matching, changed } = await this.viewOf(
      place,
      top,
      asked,
      signal,
    );
    const { names = [], question, to } = asked;
    const parts: string[] = [];
    if ('problem' in changed)
      parts.push(
        git
          ? `${changed.problem}, so no file comes first.`
          : 'Outside of Git nothing is known about changes, so no file comes first.',
      );
    const whole = asked.code === 'whole';
    if (whole) parts.push(...this.aboutWhole(asked, view, sources));
    else parts.push(...this.aboutNames(names, asked, view, sources));
    if (to !== undefined) for (const name of names) parts.push(wayText(view.places, name, to));
    if (names.length === 0 && question === undefined)
      parts.push(aboutLines(asked.lines ?? [], view.places.matching(matching), view, LISTS));
    if (asked.lines && !whole) parts.push(...unsearched(sources, view, 'with `lines`'));
    if (question !== undefined && !whole) {
      const repository = await this.repositoryOf(top, shared, signal);
      const where = { top, repository, sources, view, holds, signal };
      parts.push(await this.aboutQuestion(question, names, where));
    }
    if (sources.some(({ file }) => file === '.gitmodules'))
      parts.push('Submodules are not read. Name one with checkout.');
    return parts.join('\n\n');
  }

  /** The root of the checkout that holds the place, and the folder that Git shares with clones. */
  private async checkoutOf(
    place: Place,
    signal: AbortSignal,
  ): Promise<{ top: Place; shared: string | undefined; git: boolean }> {
    const missing = await missingFolder(place);
    if (missing) throw new Refusal(missing);
    const options = { signal, timeoutSeconds: 60 };
    const folders = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'];
    const where = await readGit(this.run, place, folders, options);
    if (where.code === 127) throw new Refusal(`Git was not found. ${where.searched}`);
    const [root, shared] = where.stdout.trim().split('\n');
    // > Outside of a repository the folder is read as it is, as LTCook's search did.
    const top = where.code === 0 && root ? { ...place, directory: root } : place;
    return { top, shared, git: where.code === 0 };
  }

  /** Reads the sources of the checkout and builds the view that the filters and the order give. */
  private async viewOf(place: Place, top: Place, asked: Question, signal: AbortSignal) {
    const [read, changed] = await Promise.all([
      readSources(this.run, top, signal, { loose: true }),
      asked.base === undefined
        ? { files: new Set<string>() }
        : this.changedSince(top, asked.base, signal),
    ]);
    if ('problem' in read) throw new Refusal(read.problem);
    const { sources, places } = this.placesIn(`${place.distro ?? ''}\0${top.directory}`, read);
    const { allows, matching, holds } = filterOf(sources, asked);
    const view: View = {
      places,
      allows,
      changed: withTests(sources, 'problem' in changed ? new Set() : changed.files),
      steps: asked.steps ?? (asked.follow ? 2 : 1),
      follow: asked.follow ?? 'callers',
      limit: asked.limit ?? Infinity,
    };
    return { sources, view, holds, matching, changed };
  }

  /** The whole code of the names and of the question, as `code: "whole"` asks for it. */
  private aboutWhole(asked: Question, view: View, sources: readonly Source[]): string[] {
    const { names = [], question } = asked;
    const { places, allows } = view;
    const ranked = this.similar.functions(sources, (file) => places.code(file));
    const inPaths = (file: string) => allows(file, 0);
    const parts = [wholeText({ names, question, limit: view.limit, inPaths }, places, ranked)];
    const unused = (['steps', 'follow', 'lines'] as const).filter((each) => asked[each]);
    if (unused.length > 0)
      parts.push(
        `${unused.map((each) => `\`${each}\``).join(' and ')} had no effect, because \`code: "whole"\` does not use them.`,
      );
    return parts;
  }

  /** The answer about each name that the question gives. */
  private aboutNames(
    names: readonly string[],
    asked: Question,
    view: View,
    sources: readonly Source[],
  ): string[] {
    return names.map((name) => this.aboutOne(name, asked, view, sources, names.length));
  }

  /** What clones of a repository have in common, so that they can share one index. */
  private async repositoryOf(
    top: Place,
    shared: string | undefined,
    signal: AbortSignal,
  ): Promise<string> {
    const options = { signal, timeoutSeconds: 60 };
    const remote = await readGit(this.run, top, ['config', '--get', 'remote.origin.url'], options);
    return remote.stdout.trim() || shared || top.directory;
  }

  private placesIn(checkout: string, sources: readonly Source[]) {
    const { last } = this;
    if (last?.checkout === checkout && !last.places.isFull && sameSources(last.sources, sources))
      return last;
    return (this.last = {
      checkout,
      sources,
      places: new Places(sources, this.reader, checkout),
    });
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
    const own = definitions.filter(({ file }) => !view.places.isTest(file));
    const usable = own.length > 0 ? own : definitions;
    const inPaths = usable.filter(({ file }) => view.allows(file, 0));
    const ranked = code === 'none' ? [] : [...new Set([...inPaths, ...usable])];
    const targets = ranked.slice(0, 2);
    const users = code === 'callers' ? this.callers(view, targets) : [];
    const first = firstOf(users, view);
    const shown = [
      ...codeOf(view.places, targets, most, ranked.length),
      ...codeOf(view.places, first, Math.floor(LISTS / count), users.length),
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
    const searched = sources.filter(({ file }) => view.allows(file, 0));
    const where = { place: top, repository: repository.repository, sources: searched };
    if (names.length === 0) {
      const codeOf = (file: string) => view.places.code(file);
      const fitting = await this.similar.fitting(where, question, { holds, codeOf, signal });
      return choiceText(question, fitting, view.places, view.limit);
    }
    const patterns = names.map(patternOf);
    const { best, how } = await this.similar.find(where, [...names, question].join('. '), {
      named: (text) => patterns.some((pattern) => text.search(pattern) >= 0),
      holds,
      most: Math.min(view.limit, SIMILAR),
      signal,
    });
    if (best.length === 0) return `Nothing fits "${question}" (searched ${how}).`;
    const title = `Places that may belong to it without its name, the best one per file (found ${how}):`;
    const shown = best.map(({ piece, lines }, at) => {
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
      'These are guesses. If one uses another word for it, ask for that word with names.';
    return [title, ...shown, hint].join('\n');
  }

  /** The files that changed since a revision, also uncommitted ones and new ones. A `problem` says why they are not known. */
  private async changedSince(
    place: Place,
    base: string,
    signal: AbortSignal,
  ): Promise<{ files: Set<string> } | Problem> {
    const git = (...args: string[]) =>
      readGit(this.run, place, args, { signal, timeoutSeconds: 60 });
    const reason = (result: RunResult) => gitReason(result).replace(/\.$/, '');
    const start = await git('merge-base', '--end-of-options', base, 'HEAD');
    // > Without a common commit, Git answers 1 and prints nothing.
    if (start.code === 1 && !start.timedOut && !start.stderr.trim())
      return { problem: `This branch shares no commit with "${base}"` };
    if (start.timedOut || start.code !== 0)
      return { problem: `Git could not compare with "${base}": ${reason(start)}` };
    const lists = await Promise.all([
      git('diff', '--name-only', '-z', start.stdout.trim()),
      git('ls-files', '--others', '--exclude-standard', '-z'),
    ]);
    const failed = lists.find(({ code, timedOut }) => timedOut || code !== 0);
    if (failed)
      return {
        problem: `The files that changed since "${base}" are not known: ${reason(failed)}`,
      };
    const files = lists.flatMap(({ stdout }) => stdout.split('\0'));
    return { files: new Set(files.filter(Boolean)) };
  }
}

/** A test counts as changed with the file that it tests. LTCook went by the same names. */
function withTests(sources: readonly Source[], changed: ReadonlySet<string>): Set<string> {
  const stem = (file: string) =>
    posix.basename(file, posix.extname(file)).replace(/^test_|[._-](?:test|spec)$/, '');
  const all = sources.filter(({ file, text }) => isTest(file, text));
  const isOne = new Set(all.map(({ file }) => file));
  const stems = new Set([...changed].filter((file) => !isOne.has(file)).map(stem));
  const tests = all.filter(({ file }) => stems.has(stem(file)));
  return new Set([...changed, ...tests.map(({ file }) => file)]);
}
