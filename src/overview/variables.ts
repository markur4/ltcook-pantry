/**
 * The environment variables that a repository names in its `.envrc` and `.env` files.
 *
 * !! Only names leave this module. A value can be a password, also one that spans several lines.
 */
import { access, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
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

/** How many names of a file are shown, from much space to little. */
export const variableLevels = [40, 12, 4] as const;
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
    const steps = direnv ? await shownSteps(root, file, stepsIn(text)) : [];
    return { file, kind, names: namesIn(text, direnv), steps };
  } catch {
    return { ...empty, names: [], steps: [], problem: 'not readable' };
  }
}

/** The variables that a file sets. In a script, only an exported one reaches a program. */
export function namesIn(text: string, script: boolean): string[] {
  const names = new Set<string>();
  for (const line of codeLines(text)) {
    const exported = /^\s*export\s+([A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*)\s*(?:#.*)?$/.exec(line);
    if (exported) for (const name of exported[1]!.split(/\s+/)) names.add(name);
    const set = /^\s*(export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
    if (set && (!script || set[1]) && isName(set[2]!)) names.add(set[2]!);
  }
  return [...names];
}

/**
 * The lines that are code. The rest of a value, a heredoc or a key that spans several lines is
 * left out, because its text can be a secret. Neither a name nor a step may come from it.
 */
function codeLines(text: string): string[] {
  const code: string[] = [];
  let until: RegExp | undefined; // < The end of a value or text that spans several lines.
  for (const line of text.split(/\r?\n/)) {
    if (until) {
      if (until.test(line)) until = undefined;
      continue;
    }
    code.push(line);
    const set = /^\s*(export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
    until = endOf(set ? set[3]! : line, set !== null);
  }
  return code;
}

/** What ends a text that goes on after this line, or undefined when the line completes it. */
function endOf(text: string, isValue: boolean): RegExp | undefined {
  if (/-----BEGIN /.test(text) && !/-----END /.test(text)) return /-----END /;
  const here = /<<-?\s*(["']?)([^\s"'<>|&;()]+)\1/.exec(text);
  if (here) {
    const marker = here[2]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // < Escaped, as regex text.
    return new RegExp(`^\\s*${marker}\\s*$`);
  }
  // > A value starts with a quote, or with `$'` as in `$'a` and a line break. A backslash escapes
  // > the quote, as in `"a\"b"`. In a plain `'` a backslash means nothing, but it is treated the
  // > same way here, which errs toward fewer names.
  const opened = isValue ? /^\$?(["'`])/.exec(text) : null;
  if (!opened) return undefined;
  const closes = new RegExp(`(?:^|[^\\\\])(?:\\\\\\\\)*${opened[1]}`);
  return closes.test(text.slice(opened[0].length)) ? undefined : closes;
}

/** Whether this is written like a variable's name, and not like a piece of an encoded secret. */
function isName(name: string): boolean {
  return (
    (/^[A-Z_][A-Z\d_]*$/.test(name) || /^[a-z_][a-z\d_]*$/.test(name)) &&
    name.length <= (name.includes('_') ? 80 : 24)
  );
}

interface Step {
  command: string;
  /** The first argument as written. !! It can be a secret until `shownSteps` has looked at it. */
  given: string;
}

/** The commands of direnv that load something. */
export function stepsIn(text: string): Step[] {
  const step =
    /^\s*(layout(?:_\w+)?|use(?:_\w+)?|source_env(?:_if_exists)?|source_up(?:_if_exists)?|dotenv(?:_if_exists)?|PATH_add|source|\.)(?:\s+(.*))?$/;
  return codeLines(text).flatMap((line) => {
    const [, command, rest = ''] = step.exec(line) ?? [];
    // > Only a whole argument counts, and not the part of one before a space or a quote.
    const [, , given = ''] = /^(["']?)([^\s"']+)\1(?=[\s;]|$)/.exec(rest) ?? [];
    return command ? [{ command, given }] : [];
  });
}

/** What `layout` and `use` can load, in direnv's own library and in common additions. */
const environments =
  /^(?:anaconda|asdf|bun|conda|deno|devenv|flake|go|guix|java|julia|micromamba|mise|nix|node|nvm|perl|php|pipenv|pixi|pnpm|poetry|pyenv|python[23]?|rbenv|ruby|rust|rvm|uv|venv|volta)$/;

/** The steps as text. An argument is shown only when it is known, or a path that is there. */
async function shownSteps(root: Place, file: string, steps: readonly Step[]): Promise<string[]> {
  // > As seen from the root. What lies outside the checkout is not looked for.
  const exists = async (given: string) => {
    const target = path.posix.join(path.posix.dirname(file), given);
    if (given.startsWith('/') || target.startsWith('..')) return false;
    return access(hostPath(root, target)).then(
      () => true,
      () => false,
    );
  };
  const shown = await Promise.all(
    steps.map(async ({ command, given }) => {
      const known = /^(?:layout|use)$/.test(command)
        ? environments.test(given)
        : !/^(?:layout|use)_/.test(command) && /^[\w./@+-]+$/.test(given) && (await exists(given));
      return known ? `${command} ${given}` : command;
    }),
  );
  return [...new Set(shown)];
}

// ===============================================================
// == Text

export function variableLines(
  files: readonly VariableFile[],
  {
    wanted,
    direnv,
    most = variableLevels[0],
  }: { wanted?: string; direnv?: boolean; most?: number } = {},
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
          ? `${file} also names ${list(shown, wanted, most)}. No file above sets ${shown.length === 1 ? 'it' : 'them'}.`
          : `${file}: the files above set everything that it names.`,
      ];
    return names.length || does.length
      ? [`${file}: ${shown.length ? list(shown, wanted, most) : 'no variables'}`, ...does]
      : [];
  });
  if (!lines.length) return [];
  return [
    'Environment variables by file. Values are left out, because they can be secret. Do not print these files.',
    ...lines,
    ...(files.some(({ kind }) => kind === 'direnv') ? [loading(direnv)] : []),
  ];
}

const list = (names: readonly string[], wanted: string | undefined, most: number) =>
  wanted || names.length <= most
    ? names.join(', ')
    : `${names.slice(0, most).join(', ')} and ${names.length - most} more`;

/** In one repository, plain `bash` ran another Python than the shell that had loaded `.envrc`. */
function loading(direnv: boolean | undefined): string {
  return direnv === false
    ? 'direnv would load .envrc, but it was not found here.'
    : 'direnv loads .envrc, but `bash -c` does not. To run a command with it, use this at the root: direnv exec . <command>. If direnv calls the file blocked, leave `direnv allow` to the user.';
}
