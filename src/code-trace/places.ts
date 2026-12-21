/** Finds every place of a name, and tells which of them belong to which declaration. */
import { posix } from 'node:path';
import { blockAt, languageOf, lineCounter, type Block, type Code } from '../code/code.js';
import { linesIn } from '../code/outline.js';
import {
  holdsSecrets,
  isExample,
  isGenerated,
  isTest,
  type CodeReader,
  type Source,
} from '../code/sources.js';
import { Kinds } from './kinds.js';
import { Packages } from './packages.js';
import { Resolver, sameTarget, type Target } from './resolve.js';

/** A declaration in a file. */
export interface Definition extends Target {
  block: Block;
}

/** A line that has the name, in code or in text. */
export interface Mention {
  file: string;
  line: number;
  /** `string` is a text in code that contains the name of something declared, `text` any other. */
  kind: 'call' | 'use' | 'import' | 'string' | 'text';
  /** The function, class, test or value around it. */
  inside?: Block | undefined;
  /** The declaration that it means, by its position in the list. Nothing when that is open. */
  of?: number | undefined;
  /** The name that stands there, when it is another one. */
  as?: string | undefined;
  /** Whether it sets a part of a new object, as in `{ save: 1 }`. */
  sets?: boolean;
  /** Whether it stands behind a dot, as in `x.save`. */
  dotted?: boolean;
}

export interface Found {
  name: string;
  definitions: Definition[];
  /** Places that mean the name, or may mean it. */
  places: Mention[];
  /** Places of something else with the same name. */
  elsewhere: Mention[];
  /** Files that a program wrote, with how many of their lines have the name. */
  generated: Map<string, number>;
}

/** A function that calls or uses something, or that is called, with the lines of the calls. */
export interface Link {
  file: string;
  /** Nothing at the top of a file. */
  block?: Block | undefined;
  lines: number[];
  sure: boolean;
}

/** One thing can have several names, as in `import { save as keep }`. This many are followed. */
const MOST_NAMES = 8;
/** With more names than this, the next question starts afresh, so a long session does not fill the memory. */
const KEPT_NAMES = 500;

export class Places {
  readonly resolver: Resolver;
  readonly kinds: Kinds;
  private readonly byFile: ReadonlyMap<string, Source>;
  private readonly found = new Map<string, Found>();
  private readonly defined = new Map<string, Definition[]>();
  private readonly lines = new Map<Source, (index: number) => number>();

  /** Files that a person wrote. */
  private readonly written: readonly Source[];

  constructor(
    private readonly sources: readonly Source[],
    private readonly reader: CodeReader,
    /** What tells this checkout from another one with the same files. */
    private readonly checkout: string,
  ) {
    this.byFile = new Map(sources.map((source) => [source.file, source]));
    this.written = sources.filter((source) => !isGenerated(source));
    this.kinds = new Kinds(this.written, (file) => this.code(file));
    this.resolver = new Resolver(
      this.written.map(({ file }) => file),
      (file) => this.code(file),
      new Packages(this.written),
    );
  }

  /** Whether it holds too much to be kept for another question. */
  get isFull(): boolean {
    return this.found.size > KEPT_NAMES || this.defined.size > KEPT_NAMES;
  }

  private lineCounterOf(source: Source): (index: number) => number {
    const known = this.lines.get(source) ?? lineCounter(source.text);
    this.lines.set(source, known);
    return known;
  }

  /** The structure of a file. Nothing for one that may hold secrets, as `const key = '…'` shows one. */
  code(file: string): Code | undefined {
    const source = this.byFile.get(file);
    return source && !holdsSecrets(file) ? this.reader.read(this.checkout, source) : undefined;
  }

  /** The text of a file. Empty for one that may hold secrets, so that no answer can show it. */
  textOf(file: string): string {
    return holdsSecrets(file) ? '' : (this.byFile.get(file)?.text ?? '');
  }

  /** How many lines a file has, also one whose text is not shown. */
  linesOf(file: string): number {
    return linesIn(this.byFile.get(file)?.text ?? '');
  }

  isTest(file: string): boolean {
    return isTest(file, this.textOf(file));
  }

  isExample(file: string): boolean {
    return isExample(file, this.textOf(file));
  }

  /** The test files in the language of a file. */
  testsBeside(file: string): string[] {
    return this.written
      .filter((each) => language(each.file) === language(file) && this.isTest(each.file))
      .map((each) => each.file);
  }

  /** The file with this path, or the only one whose path ends like it. */
  fileNamed(name: string): string | undefined {
    const own = name.replace(/^\.\//, '');
    if (this.byFile.has(own)) return own;
    if (!/\.\w+$/.test(own)) return undefined;
    const [only, ...more] = this.sources.filter(({ file }) => file.endsWith(`/${own}`));
    return more.length === 0 ? only?.file : undefined;
  }

  /** The imports between files: what each file takes from which other one, with the lines. */
  imports(): { from: string; to: string; name: string; line: number }[] {
    return this.written.flatMap(({ file }) =>
      (this.code(file)?.imports ?? []).flatMap((each) => {
        const to = this.resolver.fileOf(file, each);
        return to && to !== file ? [{ from: file, to, name: each.name, line: each.line }] : [];
      }),
    );
  }

  /** Every line that a search of its own found, with the function around it. */
  matching(linesIn: (file: string) => readonly number[]): Pick<Found, 'places' | 'generated'> {
    const generated = new Map<string, number>();
    const places: Mention[] = [];
    const written = new Set(this.written);
    for (const source of this.sources) {
      const { file } = source;
      const lines = linesIn(file);
      if (lines.length === 0) continue;
      if (!written.has(source)) {
        generated.set(file, lines.length);
        continue;
      }
      const code = this.code(file);
      for (const line of lines)
        places.push({ file, line, kind: 'use', inside: code && insideOf(code, line) });
    }
    return { places, generated };
  }

  /** Everything that declares a name such as `save` or `Order.save`. */
  definitionsOf(name: string): Definition[] {
    const known = this.defined.get(name);
    if (known) return known;
    const own = name.split('.').at(-1)!;
    const around = name.slice(0, -own.length - 1);
    const definitions = this.written.flatMap(({ file, text }) => {
      if (!own || !text.includes(own)) return [];
      // > `store.save` also means the function `save` of the file `store.py`.
      const isModule = posix.basename(file, posix.extname(file)) === around.split('.').at(-1);
      return (this.code(file)?.blocks ?? [])
        .filter(
          ({ kind, name: each, path }) =>
            each === own &&
            kind !== 'test' &&
            (!around || path === name || path.endsWith(`.${name}`) || (isModule && path === own)),
        )
        .map((block) => ({ file, block }));
    });
    // > The code that people look for comes before its stand-ins in tests and descriptions.
    const rank = ({ file }: Target) =>
      this.isTest(file) ? 3 : this.isExample(file) ? 2 : /\.(?:d\.ts|pyi)$/.test(file) ? 1 : 0;
    const sorted = definitions.toSorted((a, b) => rank(a) - rank(b));
    this.defined.set(name, sorted);
    return sorted;
  }

  find(name: string): Found {
    const known = this.found.get(name);
    if (known) return known;
    const isName = /^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)*$/u.test(name);
    const definitions = isName ? this.definitionsOf(name) : [];
    const found: Found = {
      ...{ name, definitions, places: [], elsewhere: [] },
      generated: new Map(),
    };
    // > What nothing declares is a text as it stands, such as a route or `web.timeout`.
    const own = definitions[0]?.block.name ?? name;
    this.search(found, own);
    if (definitions.length > 0) this.otherNames(found, own);
    for (const [of, definition] of definitions.entries()) this.madeBy(found, definition, of);
    const at = new Map(this.sources.map(({ file }, index) => [file, index]));
    found.places.sort((a, b) => at.get(a.file)! - at.get(b.file)! || a.line - b.line);
    this.found.set(name, found);
    return found;
  }

  private search(found: Found, own: string): void {
    const pattern = wholePattern(own);
    // > Only an object that got it under its name makes `x.save` mean the function `save`.
    const members = found.definitions.some(({ block }) => block.path.includes('.'));
    const parsed = found.definitions.every(({ file }) => this.code(file)?.read === 'parsed');
    const loose = new Set<Mention>();
    let held = members || !parsed || found.definitions.length === 0;
    const written = new Set(this.written);
    for (const source of this.sources) {
      const { file, text } = source;
      if (!text.includes(own)) continue;
      const lineAt = this.lineCounterOf(source);
      if (!written.has(source)) {
        const lines = new Set([...text.matchAll(pattern)].map(({ index }) => lineAt(index)));
        if (lines.size > 0) found.generated.set(file, lines.size);
        continue;
      }
      const code = this.code(file);
      const inLine = new Map<number, Mention>();
      for (const { index } of text.matchAll(pattern)) {
        const line = lineAt(index);
        const place = this.placeAt(found, { file, text, code, index, line });
        if (!place) continue;
        if (place.kind === 'elsewhere') {
          found.elsewhere.push({ ...place, kind: 'use' });
          continue;
        }
        // > A line counts once, with what says most about it.
        const other = inLine.get(line);
        const use = code?.uses.get(index);
        if (use?.held && place.of !== undefined) held = true;
        if (other && weight(place) <= weight(other)) continue;
        inLine.set(line, place as Mention);
        if (use?.of !== undefined && place.of === undefined && code?.read === 'parsed')
          loose.add(place as Mention);
      }
      found.places.push(...inLine.values());
    }
    if (held) return;
    found.places = found.places.filter((each) => !loose.has(each));
    found.elsewhere.push(...loose);
  }

  /** Returns nothing for one of the declarations, which the answer lists anyway. */
  private placeAt(
    { definitions }: Found,
    at: { file: string; text: string; code: Code | undefined; index: number; line: number },
  ): (Omit<Mention, 'kind'> & { kind: Mention['kind'] | 'elsewhere' }) | undefined {
    const { file, text, code, index, line } = at;
    if (!code) return { file, line, kind: 'text' };
    const place = { file, line, inside: insideOf(code, line) };
    if (code.comments.some(([start, end]) => start <= index && index < end))
      return { ...place, kind: 'text' };
    const quoted = /["'`#]/.test(text[index - 1] ?? '');
    const use = code.uses.get(index) ?? (quoted ? code.uses.get(index - 1) : undefined);
    const declares = use?.kind === 'definition';
    const usedAs = !use || use.kind === 'definition' || use.kind === 'key' ? 'use' : use.kind;
    if (
      declares &&
      definitions.some(
        (each) => each.file === file && around(each.block, line) && each.block.name === use.name,
      )
    )
      return undefined;
    if (code.read === 'lines') {
      const called = /^[\p{L}\p{N}_$]+[!?]?\s*\(/u.test(text.slice(index, index + 200));
      return { ...place, kind: called && !declares ? 'call' : 'use' };
    }
    if (!use) return { ...place, kind: definitions.length > 0 ? 'string' : 'use' };
    if (definitions.length === 0) return { ...place, kind: usedAs };
    if (use.kind === 'key')
      return {
        ...place,
        sets: true,
        kind: definitions.some(({ block }) => block.kind === 'field') ? 'use' : 'elsewhere',
      };
    const meaning = this.resolver.meaningOf(file, use);
    if (meaning === 'unknown') {
      // > A plain name never means a method or a field, except as in `const { save } = store`.
      const plain = use.of === undefined && usedAs !== 'import';
      const members = definitions.every(({ block }) => block.path.includes('.'));
      const taken = code.locals.some(
        (each) => each.taken && each.name === use.name && around(each, line),
      );
      const dotted = use.of !== undefined || taken;
      return { ...place, dotted, kind: plain && members && !taken ? 'elsewhere' : usedAs };
    }
    const of = definitions.findIndex(
      (each) => typeof meaning === 'object' && sameTarget(each, meaning),
    );
    if (of >= 0) return { ...place, kind: usedAs, of };
    // > Who calls what an interface names can mean each declaration that fulfils it.
    const open = typeof meaning === 'object' && !declares && this.isPromise(meaning);
    return { ...place, kind: open ? usedAs : 'elsewhere' };
  }

  /** Whether something only names what others implement, as a part of an interface does. */
  private isPromise({ file, block }: Target): boolean {
    const code = block && this.code(file);
    const parent = code && this.resolver.parentOf(code, block);
    return (
      parent !== undefined &&
      (parent.kind === 'type' ||
        parent.bases.some((each) => /(?:^|\.)(?:Protocol|ABC)$/.test(each)))
    );
  }

  /** The one function that an open place can mean. Nothing when there are several. */
  private keeper(name: string, dotted: boolean): Definition | undefined {
    const all = this.definitionsOf(name).filter(
      (each) => each.block.kind !== 'field' && !this.isTest(each.file) && !this.isPromise(each),
    );
    // > `x.save` means a method before it means a function that some object got.
    const own = all.filter(({ block }) => block.path.includes('.') === dotted);
    const [only, ...more] = own.length > 0 ? own : all;
    return more.length === 0 ? only : undefined;
  }

  /** Who calls a constructor names its class. */
  private madeBy(found: Found, { file, block }: Definition, of: number): void {
    const made = this.classOf({ file, block });
    if (!made || found.name === block.name) return;
    const { definitions, places } = this.find(made.block.path);
    const own = definitions.findIndex((each) => sameTarget(each, made));
    for (const place of places)
      if (place.kind === 'call' && place.of === own)
        found.places.push({ ...place, of, as: place.as ?? made.block.name });
  }

  /** The class of a constructor. */
  private classOf({ file, block }: Definition): Definition | undefined {
    if (!/^(?:constructor|__init__)$/.test(block.name)) return undefined;
    const path = block.path.slice(0, -block.name.length - 1);
    const owner = this.code(file)?.blocks.find((each) => each.path === path);
    return owner && { file, block: owner };
  }

  /** Adds the places that call a declaration by another name, which no text search finds. */
  private otherNames(found: Found, own: string): void {
    const names = new Set([own]);
    for (const { file, block } of found.definitions)
      for (const { name, as } of this.code(file)?.renames ?? [])
        if (name === own && block.path === own) names.add(as);
    // > The list grows while it is read, because an import can rename what was renamed before.
    for (const as of names) {
      if (names.size > MOST_NAMES) return;
      // > Who imports a default export names it freely.
      if (as === 'default') this.defaultImports(found, own);
      else if (as !== own) this.placesOf(found, as, this.written);
      for (const { file, kind } of found.places) {
        if (kind !== 'import') continue;
        for (const { name, local } of this.code(file)?.imports ?? [])
          if (name === as && local !== as) names.add(local);
      }
    }
  }

  private defaultImports(found: Found, own: string): void {
    const stems = found.definitions.map(({ file }) => {
      const stem = posix.basename(file).replace(/\..*$/, '');
      return stem === 'index' ? posix.basename(posix.dirname(file)) : stem;
    });
    for (const source of this.written) {
      if (!stems.some((stem) => source.text.includes(stem))) continue;
      for (const { name, local } of this.code(source.file)?.imports ?? [])
        if (name === 'default' && local !== own && local !== 'default')
          this.placesOf(found, local, [source]);
    }
  }

  /** The places of another name that surely mean one of the declarations. */
  private placesOf(found: Found, as: string, sources: readonly Source[]): void {
    for (const { file, text } of sources) {
      const code = text.includes(as) ? this.code(file) : undefined;
      if (code?.read !== 'parsed') continue;
      const lines = new Set<number>();
      for (const use of code.uses.values()) {
        if (
          use.name !== as ||
          use.kind === 'definition' ||
          use.kind === 'key' ||
          lines.has(use.line)
        )
          continue;
        const meaning = this.resolver.meaningOf(file, use);
        const of = found.definitions.findIndex(
          (each) => typeof meaning === 'object' && sameTarget(each, meaning),
        );
        if (of < 0) continue;
        lines.add(use.line);
        // > The import itself has the first name too, when it stands in the same line.
        if (found.places.some((each) => each.file === file && each.line === use.line)) continue;
        const { line, kind } = use;
        found.places.push({ file, line, kind, inside: insideOf(code, line), of, as });
      }
    }
  }

  // -- Links between functions

  /** What calls or uses a declaration, in tests only when that is asked for. */
  usersOf(declared: Definition, { withTests = false } = {}): Link[] {
    const target = this.classOf(declared) ?? declared;
    const found = this.find(target.block.name);
    const own = found.definitions.findIndex((each) => sameTarget(each, target));
    const [single, ...more] = found.definitions;
    const only = (dotted: boolean) =>
      more.length === 0 ? single : this.keeper(target.block.name, dotted);
    const links = new Map<string, Link>();
    for (const { file, line, kind, inside, of, sets, dotted = false } of found.places) {
      if ((kind !== 'call' && kind !== 'use') || (!withTests && this.isTest(file))) continue;
      if (sets && target.block.kind !== 'field') continue;
      // > `set` in a shell script is no call of a method in Python.
      if (language(file) !== language(target.file)) continue;
      const sure = of === own;
      // > An open place may mean this one only when nothing else can be meant.
      const open = of === undefined || this.isPromise(found.definitions[of]!);
      const meant = !sure && open ? only(dotted) : undefined;
      if (!sure && !(meant && sameTarget(meant, target))) continue;
      if (inside && sameTarget({ file, block: inside }, target)) continue; // < It calls itself.
      const key = `${file}\0${inside?.path ?? ''}\0${inside?.start ?? ''}`;
      const link = links.get(key) ?? { file, block: inside, lines: [], sure: false };
      links.set(key, { ...link, lines: [...link.lines, line], sure: link.sure || sure });
    }
    return [...links.values()];
  }

  /** What a declaration calls in this repository. */
  callsOf({ file, block }: Definition): (Link & { block: Block })[] {
    const links = new Map<string, Link & { block: Block }>();
    for (const use of this.code(file)?.uses.values() ?? []) {
      if (use.kind !== 'call' || !around(block, use.line)) continue;
      const meaning = this.resolver.meaningOf(file, use);
      let target = typeof meaning === 'object' ? meaning : undefined;
      let sure = target !== undefined;
      if (target ? this.isPromise(target) : meaning === 'unknown' && !builtIn.has(use.name)) {
        const keeper = this.keeper(use.name, use.of !== undefined);
        if (keeper) [target, sure] = [keeper, false];
      }
      if (!target?.block || sameTarget(target, { file, block })) continue;
      // > Its own inner functions are in its code.
      if (target.file === file && target.block.path.startsWith(`${block.path}.`)) continue;
      const key = `${target.file}\0${target.block.path}\0${target.block.start}`;
      const link = links.get(key) ?? {
        file: target.file,
        block: target.block,
        lines: [],
        sure: false,
      };
      const lines = [...link.lines, use.line];
      links.set(key, { ...link, lines, sure: link.sure || sure });
    }
    return [...links.values()];
  }

  /**
   * The shortest way on which one declaration reaches another by calls. `cut` says that the
   * search stopped after too many declarations, so that a longer way may exist.
   */
  way(
    from: readonly Definition[],
    to: readonly Definition[],
    most: number,
  ): Link[] | 'cut' | undefined {
    const ways: { at: Definition; way: Link[] }[] = to.map((at) => ({
      at,
      way: [{ file: at.file, block: at.block, lines: [], sure: true }],
    }));
    const seen = new Set<string>();
    let cut = false;
    for (const { at, way } of ways) {
      if (way.length > most) break;
      for (const user of this.usersOf(at)) {
        const { file, block } = user;
        if (!block) continue;
        const next = [user, ...way];
        const reached = from.some(
          (start) =>
            start.file === file && start.block.start <= block.start && start.block.end >= block.end,
        );
        if (reached) return next;
        const key = `${file}\0${block.path}\0${block.start}`;
        if (seen.has(key)) continue;
        if (seen.size > 400) {
          cut = true;
          continue;
        }
        seen.add(key);
        ways.push({ at: { file, block }, way: next });
      }
    }
    return cut ? 'cut' : undefined;
  }
}

/** The function, class or value around a line. Inside of a test it is the test. */
const insideOf = (code: Code, line: number) =>
  blockAt(code, line, ({ kind }) => kind === 'test') ??
  blockAt(code, line, ({ kind }) => kind !== 'field');
/** Methods of the languages themselves. An unknown object with one of them is mostly a list or a text. */
const builtIn = new Set([
  ...[Array, String, Map, Set, Promise, RegExp, Function, Object, Number, Date].flatMap((each) => [
    ...Object.getOwnPropertyNames(each.prototype),
    ...Object.getOwnPropertyNames(each),
  ]),
  ...(
    'append extend insert remove pop clear index count sort reverse copy get items update setdefault ' +
    'popitem format strip lstrip rstrip lower upper title startswith endswith find encode decode ' +
    'splitlines isdigit union difference intersection discard read write close readline readlines seek ' +
    'flush log error warn info debug print parse stringify next send on once emit'
  ).split(' '),
]);

const language = (file: string) => languageOf(file) ?? 'other';
const around = ({ start, end }: Pick<Block, 'start' | 'end'>, line: number) =>
  start <= line && line <= end;

const weight = ({ kind, of }: { kind: string; of?: number | undefined }) =>
  ['text', 'string', 'import', 'use', 'call'].indexOf(kind) * 2 + (of === undefined ? 0 : 1);

const word = '[\\p{L}\\p{N}_$]';

/** Matches a text where it does not go on as a longer name. */
export function wholePattern(text: string): RegExp {
  const edge = new RegExp(word, 'u');
  const before = edge.test(text[0]!) ? `(?<!${word})` : '';
  const after = edge.test(text.at(-1)!) ? `(?!${word})` : '';
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${before}${escaped}${after}`, 'gu');
}
