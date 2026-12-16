/**
 * The environment variables that a repository names in its `.envrc` and `.env` files.
 *
 * !! Only names leave this module. A value can be a password, also one that spans several lines.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { hostPath, type Place } from '../place/run.js';

interface VariableFile {
  /** As seen from the root. */
  file: string;
  kind: 'direnv' | 'values' | 'example';
  names: string[];
  /** What an `.envrc` does apart from setting variables, such as `layout_uv`. */
  steps: string[];
  problem?: string;
}

const mostNames = 40;
const largestFile = 256 * 1024;

/** The files in some folders of the checkout. The empty name is the root. */
export async function readVariables(
  root: Place,
  folders: readonly string[],
): Promise<VariableFile[]> {
  const files = await Promise.all(
    folders.map(async (folder) => {
      const names = await readdir(hostPath(root, folder)).catch(() => []);
      return names
        .filter((name) => /^\.env(?:rc)?(?:\.[\w.-]+)?$/.test(name) && !/\.(?:swp|bak)$/.test(name))
        .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
        .map((name) => (folder ? `${folder}/${name}` : name));
    }),
  );
  const read = await Promise.all(files.flat().map((file) => readOne(root, file)));
  return read.filter((file) => file !== undefined);
}

const isDirenv = (file: string) => /(?:^|\/)\.envrc(?:\.|$)/.test(file);
const isExample = (file: string) => /\.(?:example|sample|template|dist)$/.test(file);
/** direnv's files load the others, and an example is compared with all of them. */
const rank = (file: string) => (isExample(file) ? 2 : isDirenv(file) ? 0 : 1);

async function readOne(root: Place, file: string): Promise<VariableFile | undefined> {
  const kind = isExample(file) ? 'example' : isDirenv(file) ? 'direnv' : 'values';
  const empty = { file, kind, names: [], steps: [] } as const;
  const where = hostPath(root, file);
  try {
    const found = await stat(where);
    if (found.isDirectory()) return undefined; // < Such as a Python environment called `.env`.
    // !! A password manager can offer `.env` as a pipe, and reading it would ask a person.
    if (!found.isFile()) return { ...empty, names: [], steps: [], problem: 'not a regular file' };
    if (found.size > largestFile) return { ...empty, names: [], steps: [], problem: 'too large' };
    const text = await readFile(where, 'utf8');
    const direnv = isDirenv(file);
    return { file, kind, names: namesIn(text, direnv), steps: direnv ? stepsIn(text) : [] };
  } catch {
    return { ...empty, names: [], steps: [], problem: 'not readable' };
  }
}

/** The variables that a file sets. In a script, only an exported one reaches a program. */
export function namesIn(text: string, script: boolean): string[] {
  const names = new Set<string>();
  let until: RegExp | undefined; // < The end of a value or text that spans several lines.
  for (const line of text.split(/\r?\n/)) {
    if (until) {
      if (until.test(line)) until = undefined;
      continue;
    }
    const exported = /^\s*export\s+([A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*)\s*(?:#.*)?$/.exec(line);
    if (exported) for (const name of exported[1]!.split(/\s+/)) names.add(name);
    const set = /^\s*(export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
    if (set && (!script || set[1]) && isName(set[2]!)) names.add(set[2]!);
    until = endOf(set ? set[3]! : line, set !== null);
  }
  return [...names];
}

/** What ends a text that goes on after this line, or undefined when the line completes it. */
function endOf(text: string, isValue: boolean): RegExp | undefined {
  if (/-----BEGIN /.test(text) && !/-----END /.test(text)) return /-----END /;
  const here = /<<-?\s*(["']?)(\w+)\1/.exec(text);
  if (here) return new RegExp(`^\\s*${here[2]}\\s*$`);
  const quote = isValue ? /^["'`]/.exec(text)?.[0] : undefined;
  if (!quote) return undefined;
  const closes = new RegExp(quote === '"' ? '(?:^|[^\\\\])(?:\\\\\\\\)*"' : quote);
  return closes.test(text.slice(1)) ? undefined : closes;
}

/** Whether this is written like a variable's name, and not like a piece of an encoded secret. */
function isName(name: string): boolean {
  return (
    (/^[A-Z_][A-Z\d_]*$/.test(name) || /^[a-z_][a-z\d_]*$/.test(name)) &&
    name.length <= (name.includes('_') ? 80 : 24)
  );
}

/** The commands of direnv that load something, with their arguments when these are plain paths. */
export function stepsIn(text: string): string[] {
  const command =
    /^\s*(layout(?:_\w+)?|use(?:_\w+)?|source_env(?:_if_exists)?|source_up(?:_if_exists)?|dotenv(?:_if_exists)?|PATH_add|source|\.)(?:\s+(.*))?$/;
  const steps = text.split(/\r?\n/).flatMap((line) => {
    const [, name, rest = ''] = command.exec(line) ?? [];
    if (!name) return [];
    const given = rest
      .replace(/\s#.*$/, '')
      .replace(/["']/g, '')
      .trim();
    return [
      /^[\w ./~@${}+-]*$/.test(given) && given.length < 80 ? `${name} ${given}`.trim() : name,
    ];
  });
  return [...new Set(steps)];
}

// ===============================================================
// == Text

export function variableLines(
  files: readonly VariableFile[],
  { wanted, direnv }: { wanted?: string; direnv?: boolean } = {},
): string[] {
  const set = new Set(files.flatMap(({ kind, names }) => (kind === 'example' ? [] : names)));
  const lines = files.flatMap(({ file, kind, names, steps, problem }) => {
    if (problem) return wanted && !file.includes(wanted) ? [] : [`${file}: not read, ${problem}.`];
    // > An example mostly repeats the other files. What they lack is the news in it.
    const lacking = kind === 'example' ? names.filter((name) => !set.has(name)) : names;
    const whole = !wanted || file.includes(wanted);
    const shown = whole ? lacking : names.filter((name) => name.toLowerCase().includes(wanted));
    if (!whole) return shown.length ? [`${file}: ${shown.join(', ')}`] : [];
    const does = steps.length ? [`    runs ${steps.join('; ')}`] : [];
    if (kind === 'example' && names.length)
      return [
        shown.length
          ? `${file} also names ${list(shown, wanted)}. No file above sets ${shown.length === 1 ? 'it' : 'them'}.`
          : `${file}: the files above set everything that it names.`,
      ];
    return names.length || does.length
      ? [`${file}: ${shown.length ? list(shown, wanted) : 'no variables'}`, ...does]
      : [];
  });
  if (!lines.length) return [];
  return [
    'Environment variables by file. Values are left out, because they can be secret. Do not print these files.',
    ...lines,
    ...(files.some(({ kind }) => kind === 'direnv') ? [loading(direnv)] : []),
  ];
}

const list = (names: readonly string[], wanted: string | undefined) =>
  wanted || names.length <= mostNames
    ? names.join(', ')
    : `${names.slice(0, mostNames).join(', ')} and ${names.length - mostNames} more`;

/** In one repository, plain `bash` ran another Python than the shell that had loaded `.envrc`. */
function loading(direnv: boolean | undefined): string {
  return direnv === false
    ? 'direnv would load .envrc, but it was not found here.'
    : 'direnv loads .envrc, but `bash -c` does not. To run a command with it, use this at the root: direnv exec . <command>. If direnv calls the file blocked, leave `direnv allow` to the user.';
}
