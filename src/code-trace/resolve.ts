/** Finds what a name in the code means, across imports, classes and variables of a known class. */
import { posix } from 'node:path';
import { blockAt, type Block, type Code, type Local, type Use } from '../code/code.js';
import type { Packages } from './packages.js';

/** Something in the repository: a declaration, or a whole file when there is no block. */
export interface Target {
  file: string;
  block?: Block;
}

/** `elsewhere` is something outside of the repository, or a variable of the same name. */
export type Meaning = Target | 'elsewhere' | 'unknown';

export const sameTarget = (a: Target, b: Target) =>
  a.file === b.file && a.block?.start === b.block?.start && a.block?.path === b.block?.path;

interface Scope {
  start: number;
  end: number;
}

/** How many imports, base classes and the like are followed one after the other. */
const DEEPEST = 12;

export class Resolver {
  private readonly files: ReadonlySet<string>;
  /** The files of Python by the last part of their module, such as `store` for `app/store.py`. */
  private readonly modules = new Map<string, string[]>();

  constructor(
    files: readonly string[],
    private readonly codeOf: (file: string) => Code | undefined,
    private readonly packages: Packages,
  ) {
    this.files = new Set(files);
    for (const file of files) {
      const name = moduleParts(file).at(-1);
      if (name !== undefined) this.modules.set(name, [...(this.modules.get(name) ?? []), file]);
    }
  }

  /** What a name at one place of a file means. */
  meaningOf(file: string, { name, of, line, kind }: Use): Meaning {
    const code = this.codeOf(file);
    if (!code || code.read === 'lines') return 'unknown';
    if (kind === 'import') return this.imported(file, code, name) ?? 'unknown';
    if (of === undefined) return this.plain(file, code, name, line);
    const owner = this.owner(file, code, of, line, 0);
    if (owner === 'elsewhere' || owner === 'unknown') return owner;
    return this.member(owner, name, 0) ?? 'unknown';
  }

  /** What a file offers under a name: its own declaration, or one that it imports. */
  exported(file: string, name: string, depth = 0): Meaning | undefined {
    const code = this.codeOf(file);
    if (!code || depth > DEEPEST) return undefined;
    const own = code.blocks.find(({ path }) => path === name);
    if (own) return { file, block: own };
    const renamed = code.renames.find(({ as }) => as === name);
    if (renamed && renamed.name !== name) return this.exported(file, renamed.name, depth + 1);
    const direct = code.imports.find(({ local }) => local === name);
    if (direct) return this.follow(file, direct, depth);
    for (const { local, module } of code.imports) {
      if (local !== '*') continue;
      const from = this.module(file, module);
      const found = from && this.exported(from, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  private follow(
    file: string,
    { name, module }: Code['imports'][number],
    depth: number,
  ): Meaning | undefined {
    const from = this.module(file, module);
    if (name === '*') return from ? { file: from } : this.outside(file, module);
    const found = from && this.exported(from, name, depth + 1);
    if (found) return found;
    const submodule = this.moduleInside(file, module, name);
    if (submodule) return { file: submodule };
    return from ? undefined : this.outside(file, module);
  }

  /** `from app import store` can also mean the file `app/store.py`. */
  private moduleInside(file: string, module: string, name: string): string | undefined {
    if (!isPython(file)) return undefined;
    return this.module(file, module.endsWith('.') ? module + name : `${module}.${name}`);
  }

  /** The file that an import statement names, before anything that it passes on is followed. */
  fileOf(file: string, { name, module }: Code['imports'][number]): string | undefined {
    const from = this.module(file, module);
    if (name === '*' || (from && this.exported(from, name))) return from;
    return this.moduleInside(file, module, name) ?? from;
  }

  /** A path or a package of this repository whose file was not found stays an open question. */
  private outside(file: string, module: string): Meaning | undefined {
    const own = isPython(file)
      ? module.startsWith('.')
      : /^(?:\.|[@~]\/|#)/.test(module) || this.packages.find(file, module).length > 0;
    return own ? undefined : 'elsewhere';
  }

  /** An import statement names what another file has, under its name there or its name here. */
  private imported(file: string, code: Code, name: string): Meaning | undefined {
    const entry =
      code.imports.find((each) => each.name === name) ??
      code.imports.find((each) => each.local === name);
    return entry && this.follow(file, entry, 0);
  }

  private plain(file: string, code: Code, name: string, line: number, depth = 0): Meaning {
    const known = this.local(file, code, name, line, depth);
    if (known === 'variable') return 'elsewhere';
    return known ?? this.exported(file, name, depth) ?? 'unknown';
  }

  /** What a name means that is only known inside a function. A variable can hold anything. */
  private local(
    file: string,
    code: Code,
    name: string,
    line: number,
    depth: number,
  ): Meaning | 'variable' | undefined {
    let local: Local | undefined;
    for (const each of code.locals)
      if (each.name === name && within(each, line) && !(local && lengthOf(local) < lengthOf(each)))
        local = each;
    if (!local) return undefined;
    // > A method of an object that stands in the same function is no plain name there.
    const { start, end, line: set } = local;
    const own = code.blocks.findLast(
      (each) =>
        each.name === name &&
        each.kind !== 'field' &&
        within(each, set) &&
        each.start >= start &&
        each.end <= end &&
        // > A function can hold a variable of its own name.
        (each.start > start || each.end < end),
    );
    if (own) return { file, block: own };
    if (!local.from) return local.taken ? 'unknown' : 'variable';
    const owner = this.owner(file, code, local.from.of, line, depth + 1);
    if (owner === 'elsewhere' || owner === 'unknown') return owner;
    return this.member(owner, local.from.name, depth + 1) ?? 'unknown';
  }

  /** The class, type or function that a declaration stands in. */
  parentOf(code: Code, { path, name, start }: Block): Block | undefined {
    const around = path.slice(0, -name.length - 1);
    return code.blocks.findLast(
      (block) => block.path === around && block.start <= start && block.end >= start,
    );
  }

  /** What stands before the dot. */
  private owner(file: string, code: Code, of: string, line: number, depth: number): Meaning {
    if (of === '' || depth > DEEPEST) return 'unknown';
    if (of === 'literal') return 'elsewhere';
    const own = /^(this|self|cls|super)(?:\(\))?$/.exec(of)?.[1];
    if (own) {
      const around = blockAt(code, line, ({ kind }) => kind === 'class');
      if (!around) return this.holder(file, code, line);
      if (own !== 'super') return { file, block: around };
      return this.baseOf({ file, block: around }, depth) ?? 'unknown';
    }
    const known = code.types.findLast((type) => type.name === of && within(type, line));
    if (known) return this.made(file, code, known.type, line, depth + 1);
    const made = /^(.+)\(\)$/.exec(of)?.[1];
    if (made) return this.made(file, code, made, line, depth + 1);
    const module = code.imports.find(({ local, name }) => local === of && name === '*');
    if (module) return this.follow(file, module, depth) ?? 'unknown';
    const dot = of.lastIndexOf('.');
    if (dot < 0) {
      const local = this.local(file, code, of, line, depth);
      if (local) return local === 'variable' ? 'unknown' : local;
      return this.exported(file, of, depth) ?? 'unknown';
    }
    const owner = this.owner(file, code, of.slice(0, dot), line, depth + 1);
    if (owner === 'elsewhere' || owner === 'unknown') return owner;
    return this.member(owner, of.slice(dot + 1), depth + 1) ?? 'unknown';
  }

  /** `this` in an object that holds functions means that object. */
  private holder(file: string, code: Code, line: number): Meaning {
    const method = blockAt(
      code,
      line,
      ({ kind, path }) => kind === 'function' && path.includes('.'),
    );
    const block = method && this.parentOf(code, method);
    return block ? { file, block } : 'unknown';
  }

  /** The class of a variable. A function that made the value stands for its own inner functions. */
  private made(file: string, code: Code, type: string, line: number, depth: number): Meaning {
    if (type === 'literal') return 'elsewhere';
    const dot = type.lastIndexOf('.');
    if (dot < 0) {
      const found = this.plain(file, code, type, line, depth);
      return found === 'unknown' && ofLanguage.has(type) ? 'elsewhere' : found;
    }
    const owner = this.owner(file, code, type.slice(0, dot), line, depth);
    // > What a list or a map holds can come from here.
    if (owner === 'elsewhere' && taking.has(type.slice(dot + 1))) return 'unknown';
    if (owner === 'elsewhere' || owner === 'unknown') return owner;
    const found = this.member(owner, type.slice(dot + 1), depth);
    // > `Store.open()` mostly returns a `Store`, but `store.open()` can return anything.
    const ofClass =
      owner.block?.kind === 'class' && type.slice(0, dot).split('.').at(-1) === owner.block.name;
    return found && found !== 'unknown' && ofClass ? owner : (found ?? 'unknown');
  }

  /** A part of a file, a class, an object or a function, also from what a class extends. */
  private member(owner: Target, name: string, depth: number): Meaning | undefined {
    const { file, block } = owner;
    if (!block) return this.exported(file, name, depth) ?? this.submodule(file, name);
    const path = `${block.path}.${name}`;
    const own = this.codeOf(file)?.blocks.find(
      (each) => each.path === path && each.start >= block.start && each.end <= block.end,
    );
    if (own) return { file, block: own };
    const base = depth < DEEPEST ? this.baseOf(owner, depth + 1) : undefined;
    if (base === undefined || base === 'elsewhere' || base === 'unknown') return undefined;
    return this.member(base, name, depth + 1);
  }

  private submodule(file: string, name: string): Target | undefined {
    if (!/(?:^|\/)__init__\.pyi?$/.test(file)) return undefined;
    const folder = posix.dirname(file);
    const found = [`${folder}/${name}.py`, `${folder}/${name}/__init__.py`].find((each) =>
      this.files.has(each),
    );
    return found ? { file: found } : undefined;
  }

  private baseOf({ file, block }: Target, depth: number): Meaning | undefined {
    const code = this.codeOf(file);
    if (!code || !block) return undefined;
    const bases = block.bases.map((base) => this.made(file, code, base, block.start, depth + 1));
    return bases.find((base) => typeof base === 'object') ?? bases[0];
  }

  // -- Modules

  /** The file that an import names, when it is part of the repository. */
  module(from: string, module: string): string | undefined {
    return isPython(from) ? this.pythonModule(from, module) : this.scriptModule(from, module);
  }

  /** LTCook followed relative imports by the same rules. */
  private scriptModule(from: string, module: string): string | undefined {
    if (module.startsWith('.'))
      return this.scriptFile(posix.join(posix.dirname(from), module)) ?? undefined;
    for (const path of this.packages.find(from, module)) {
      const found = this.scriptFile(path);
      if (found) return found;
    }
    // > `@/store` and `~/store` mostly start at `src`, also where no settings say so.
    const alias = /^[@~]\/(.+)$/.exec(module)?.[1];
    if (!alias) return undefined;
    for (let folder = posix.dirname(from); ; folder = posix.dirname(folder)) {
      const found =
        this.scriptFile(posix.join(folder, alias)) ??
        this.scriptFile(posix.join(folder, 'src', alias));
      if (found || folder === '.' || folder === '/') return found;
    }
  }

  private scriptFile(base: string): string | undefined {
    const extension = posix.extname(base);
    const stem = base.slice(0, base.length - extension.length);
    const sources: Record<string, string[]> = {
      '.js': ['.ts', '.tsx'],
      '.jsx': ['.tsx'],
      '.mjs': ['.mts'],
      '.cjs': ['.cts'],
    };
    const all = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs', '.d.ts', '.vue'];
    return [
      base,
      ...(sources[extension] ?? []).map((each) => stem + each),
      ...all.map((each) => base + each),
      ...all.map((each) => posix.join(base, `index${each}`)),
    ].find((file) => this.files.has(file));
  }

  private pythonModule(from: string, module: string): string | undefined {
    const [, dots = '', rest = ''] = /^(\.*)(.*)$/.exec(module) ?? [];
    const parts = rest.split('.').filter(Boolean);
    if (dots) {
      let folder = posix.dirname(from);
      for (let up = 1; up < dots.length; up++) folder = posix.dirname(folder);
      const base = posix.join(folder, ...parts);
      return [`${base}.py`, `${base}.pyi`, posix.join(base, '__init__.py')].find((file) =>
        this.files.has(file),
      );
    }
    const found = (this.modules.get(parts.at(-1)!) ?? []).filter((file) => {
      const own = moduleParts(file);
      const root = file
        .split('/')
        .slice(0, own.length - parts.length)
        .join('/');
      // > `import json` does not mean the file `json.py` inside of a package.
      const inside = this.files.has(posix.join(root, '__init__.py')) && own.length > parts.length;
      return !inside && parts.every((part, at) => own[own.length - parts.length + at] === part);
    });
    if (found.length < 2) return found[0];
    // > Several packages can have a module of this name. The one nearest to the import counts.
    const near = (file: string) => {
      const [a, b] = [file.split('/'), from.split('/')];
      const differs = a.findIndex((part, at) => part !== b[at]);
      return differs < 0 ? a.length : differs;
    };
    return found.toSorted(
      (a, b) =>
        near(b) - near(a) ||
        Number(a.endsWith('.pyi')) - Number(b.endsWith('.pyi')) ||
        a.length - b.length,
    )[0];
  }
}

/** Classes and types that the languages have themselves. */
const ofLanguage = new Set(
  (
    'Array ReadonlyArray Map ReadonlyMap WeakMap Set ReadonlySet WeakSet Date RegExp Error URL Buffer ' +
    'URLSearchParams AbortSignal AbortController Uint8Array Record Iterable Iterator Generator ' +
    'string number boolean bigint String Number Boolean BigInt Symbol ' +
    'str int float bool bytes bytearray list dict set tuple frozenset List Dict Tuple FrozenSet ' +
    'open len range enumerate zip sorted reversed map filter sum min max repr'
  ).split(' '),
);

/** Methods that return what a list or a map holds. */
const taking = new Set('get find findLast at pop shift next setdefault popitem'.split(' '));

const lengthOf = ({ start, end }: Scope) => end - start;

const isPython = (file: string) => /\.pyi?$/.test(file);
const within = ({ start, end }: Scope, line: number) => start <= line && line <= end;

/** `app`, `store` for `app/store.py`, and `app` for `app/__init__.py`. */
function moduleParts(file: string): string[] {
  if (!isPython(file)) return [];
  const parts = file.replace(/\.pyi?$/, '').split('/');
  return parts.at(-1) === '__init__' ? parts.slice(0, -1) : parts;
}
