/** Where an import leads that names no path: a package of the same repository, or an alias. */
import { posix } from 'node:path';
import type { Source } from '../code/repository.js';

/** A name with at most one `*`, and the paths that it stands for. */
interface Alias {
  /** Only files below this folder know the name. Every file knows the name of a package. */
  within?: string;
  name: string;
  paths: string[];
}

/** Reads the names that `package.json` and `tsconfig.json` files give to folders. */
export class Packages {
  private readonly aliases: Alias[] = [];

  constructor(sources: readonly Source[]) {
    for (const { file, text } of sources) {
      const kind = /(?:^|\/)(package|tsconfig[^/]*|jsconfig)\.json$/.exec(file)?.[1];
      if (!kind) continue;
      const settings = parsed(text);
      if (!settings) continue;
      const folder = posix.dirname(file);
      if (kind === 'package') this.addPackage(folder, settings);
      else this.addPaths(folder, settings);
    }
    // > The longest name is the most exact one.
    this.aliases.sort((a, b) => b.name.length - a.name.length);
  }

  /** Paths in the repository that an import may mean. None for a package from somewhere else. */
  find(from: string, module: string): string[] {
    return this.aliases.flatMap(({ within, name, paths }) => {
      if (within !== undefined && within !== '.' && !from.startsWith(`${within}/`)) return [];
      const [start, end] = name.split('*') as [string, string?];
      if (end === undefined) return module === name ? paths : [];
      if (!module.startsWith(start) || !module.endsWith(end)) return [];
      if (module.length < start.length + end.length) return [];
      const part = module.slice(start.length, module.length - end.length);
      return paths.map((each) => each.replaceAll('*', part));
    });
  }

  private addPackage(folder: string, settings: Record<string, unknown>): void {
    const { name, exports, imports, source, types, module, main } = settings;
    const add = (alias: string, targets: unknown[], within?: string) => {
      const paths = targets.flatMap(textsIn).flatMap((each) => {
        const target = posix.join(folder, each);
        // > The built file is not in Git. Its source mostly has the same place below `src`.
        return [
          target,
          ...['src/', ''].map((to) => target.replace(/\b(?:dist|build|lib|out)\//, to)),
        ];
      });
      this.aliases.push({ ...(within === undefined ? {} : { within }), name: alias, paths });
    };
    const entries = (value: unknown, prefix: string): [string, unknown][] =>
      isRecord(value) ? Object.entries(value).filter(([key]) => key.startsWith(prefix)) : [];
    for (const [alias, target] of entries(imports, '#')) add(alias, [target], folder);
    if (typeof name !== 'string' || !name) return;
    const parts = entries(exports, '.');
    for (const [part, target] of parts) add(posix.join(name, part), [target]);
    const whole = parts.length > 0 ? [] : [exports];
    add(name, [...whole, source, types, module, main, 'index', 'src/index']);
    add(`${name}/*`, ['*', 'src/*']);
  }

  private addPaths(folder: string, settings: Record<string, unknown>): void {
    const options = settings.compilerOptions;
    if (!isRecord(options) || !isRecord(options.paths)) return;
    const base = typeof options.baseUrl === 'string' ? options.baseUrl : '.';
    for (const [name, targets] of Object.entries(options.paths))
      this.aliases.push({
        ...{ within: folder, name },
        paths: textsIn(targets).map((each) => posix.join(folder, base, each)),
      });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every text in a value, such as the paths for each condition of an export. */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [];
}

/** Settings of TypeScript may hold comments and a comma after the last item. */
function parsed(text: string): Record<string, unknown> | undefined {
  const plain = text
    .replace(/("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1')
    .replace(/("(?:[^"\\\n]|\\.)*")|,(?=\s*[}\]])/g, '$1');
  try {
    const value: unknown = JSON.parse(plain);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
