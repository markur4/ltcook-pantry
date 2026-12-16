/** Dev routines that are files of their own, and the commands that a Python project installs. */
import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { hostPath, type Place } from '../place/run.js';
import { isMissing } from '../place/root.js';
import { type Entry, inFolder, type Source } from './list.js';

/** The text of a script. It is empty for a larger file, which is a program or data. */
async function textOf(where: string): Promise<string> {
  const small = await stat(where).then(
    ({ size }) => size <= 256 * 1024,
    () => false,
  );
  return small ? readFile(where, 'utf8').catch(() => '') : '';
}

/** Scripts that agents keep for recurring procedures. */
export async function agentSource(root: Place, folder: string): Promise<Source | undefined> {
  const title = folder ? `${folder}/agents/dev/` : 'agents/dev/';
  let files: Dirent[];
  try {
    files = await readdir(hostPath(root, title), { withFileTypes: true });
  } catch (error) {
    return isMissing(error) ? undefined : { title, entries: [], problem: 'It cannot be read.' };
  }
  const scripts = files
    .filter((file) => file.isFile() && !/^\.|\.(?:md|txt|json|ya?ml|toml|lock)$/i.test(file.name))
    .map(({ name }) => name)
    .sort();
  if (scripts.length === 0) return undefined;
  const entries = await Promise.all(
    scripts.map(async (name): Promise<Entry> => {
      const text = await textOf(hostPath(root, title, name));
      return { kind: 'devRoutine', depth: 1, name, signature: name, comment: firstComment(text) };
    }),
  );
  return { title, runWith: `agents/dev/<file>${inFolder(folder)}`, entries };
}

// ===============================================================
// == Script folders

const scriptFolders = ['scripts', 'script', 'tools', 'bin', 'dev', 'maintenance'];
const mostScripts = 60;

/** How a Python project starts its programs. */
export interface Python {
  /** What stands before a script, such as `uv run`. */
  script: string;
  /** What stands before an installed command. */
  command: string;
}

export function pythonOf(files: readonly string[], pyproject: string): Python {
  if (files.includes('uv.lock') || /^\s*\[tool\.uv\b/m.test(pyproject))
    return { script: 'uv run ', command: 'uv run ' };
  for (const name of ['poetry', 'pdm'])
    if (files.includes(`${name}.lock`))
      return { script: `${name} run python `, command: `${name} run ` };
  return { script: 'python3 ', command: '' };
}

/**
 * The scripts in the usual folders, by file type. `callers` is the text of the recipes and
 * package scripts: what one of them starts is a dev routine already, and is left out here.
 */
export async function scriptSources(
  root: Place,
  folder: string,
  { python, manager, callers }: { python: Python; manager: string; callers: string },
): Promise<Source[]> {
  const starts: Record<string, string> = {
    ...{ '.sh': 'bash ', '.bash': 'bash ', '.zsh': 'zsh ', '.fish': 'fish ', '': '' },
    ...{ '.py': python.script, '.rb': 'ruby ', '.pl': 'perl ', '.R': 'Rscript ' },
    ...{ '.js': 'node ', '.mjs': 'node ', '.cjs': 'node ', '.ps1': 'pwsh ' },
    ...{ '.ts': manager === 'bun' ? 'bun ' : 'node ' },
  };
  const perFolder = await Promise.all(
    scriptFolders.map(async (name): Promise<Source[]> => {
      const here = folder ? `${folder}/${name}` : name;
      const files = await readdir(hostPath(root, here), { withFileTypes: true }).catch(() => []);
      const candidates = files
        .filter((file) => file.isFile() && starts[extension(file.name)] !== undefined)
        .map((file) => file.name)
        .filter((file) => !/^[._]|^test_|[._](?:test|spec)\./.test(file))
        .filter((file) => !callers.includes(`${name}/${file}`))
        .sort();
      const read = await Promise.all(
        candidates.slice(0, mostScripts).map(async (file) => {
          const text = await textOf(hostPath(root, here, file));
          return { file, type: extension(file), text };
        }),
      );
      const scripts = read.filter(({ type, text }) => isProgram(type, text));
      const types = [...new Set(scripts.map(({ type }) => type))];
      return types.map((type) => ({
        title: `${here}/${type && `*${type}`}`,
        runWith: `${starts[type]}${name}/<file>${inFolder(folder)}`,
        entries: scripts
          .filter((script) => script.type === type)
          .map(({ file, text }) => ({
            ...{ kind: 'devRoutine', depth: 1, name: file, signature: file },
            comment: firstComment(text),
          })),
      }));
    }),
  );
  return perFolder.flat();
}

const extension = (file: string) => /\.[^.]+$/.exec(file)?.[0] ?? '';

/** Whether a file is made to be started, and not only to be imported by others. */
function isProgram(type: string, text: string): boolean {
  if (text.startsWith('#!')) return true;
  if (type === '.py') return /^if __name__ == ["']__main__["']/m.test(text);
  if (/^\.[cm]?[jt]s$/.test(type)) return !/^(?:export\b|module\.exports\b)/m.test(text);
  return type !== '' && text !== '';
}

/** What a script says about itself before its code starts. */
function firstComment(text: string): string | undefined {
  let metadata = false; // < A `# /// script` block lists dependencies and describes nothing.
  for (const raw of text.slice(0, 2000).split('\n').slice(0, 20)) {
    const line = raw.trim();
    if (/^#\s*\/\/\//.test(line)) metadata = !metadata;
    if (!line || metadata || /^#(?:!|\s*\/\/\/|.*\bcoding[:=])/.test(line)) continue;
    const comment = /^(?:#+|\/\/+|\/\*+|\*|"""|'''|--|<#)\s*(.*?)\s*(?:\*\/|"""|''')?$/.exec(line);
    if (!comment) return undefined;
    if (comment[1]) return comment[1];
  }
  return undefined;
}

// ===============================================================
// == Python projects

/** The commands that the project installs, and the tasks of the task runners Poe and PDM. */
export function pythonSources(folder: string, pyproject: string, python: Python): Source[] {
  const tables = [
    { table: 'project.scripts', runWith: `${python.command}<command>` },
    { table: 'tool.poetry.scripts', runWith: `${python.command}<command>` },
    { table: 'tool.poe.tasks', runWith: `${python.command}poe <task>` },
    { table: 'tool.pdm.scripts', runWith: 'pdm run <script>' },
  ];
  return tables.flatMap(({ table, runWith }) => {
    const entries = tableEntries(pyproject, table).map(([name, value]): Entry => ({
      ...{ kind: 'devRoutine', depth: 1, name, signature: name },
      comment: /^["']([\w.]+:[\w.]+)["']/.exec(value)?.[1],
    }));
    const title = `${folder ? `${folder}/` : ''}pyproject.toml [${table}]`;
    return entries.length ? [{ title, runWith: runWith + inFolder(folder), entries }] : [];
  });
}

/** The keys of one TOML table and the start of their values. Tasks may have tables of their own. */
function tableEntries(text: string, table: string): [string, string][] {
  const found = new Map<string, string>();
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^[\]]+)\]\s*(?:#.*)?$/.exec(line)?.[1]?.trim();
    if (header) {
      inside = header === table;
      const own = header.startsWith(`${table}.`) && header.slice(table.length + 1);
      if (own) found.set(own.split('.')[0]!.replace(/["']/g, ''), '');
      continue;
    }
    const entry =
      inside && /^(?:"([^"]+)"|'([^']+)'|([\w-]+))(?:\.[\w.-]+)?\s*=\s*(.*)$/.exec(line);
    if (entry) found.set((entry[1] ?? entry[2] ?? entry[3])!, entry[4]!);
  }
  return [...found];
}
