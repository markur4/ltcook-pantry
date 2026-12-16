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
  /** The names that were left out, because they could belong to a value. */
  unclear: number;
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
  const empty: VariableFile = { file, kind, names: [], steps: [], unclear: 0 };
  const where = hostPath(root, file);
  try {
    const found = await stat(where);
    if (found.isDirectory()) return undefined; // < Such as a Python environment called `.env`.
    // !! A password manager can offer `.env` as a pipe, and reading it would ask a person.
    if (!found.isFile()) return { ...empty, problem: 'not a regular file' };
    if (found.size > largestFile) return { ...empty, problem: 'too large' };
    const text = await readFile(where, 'utf8');
    const direnv = isDirenv(file);
    const steps = direnv ? await shownSteps(root, file, stepsIn(text)) : [];
    return { ...empty, ...namesIn(text, direnv), steps };
  } catch {
    return { ...empty, problem: 'not readable' };
  }
}

/**
 * The variables that a file sets. Some programs read an `.env` file as a list of settings, and
 * Bash reads it as a script. Where a quote makes the two differ, a name for one of them is a part
 * of a value for the other, so only a name that both see is returned.
 */
export function namesIn(text: string, script: boolean): { names: string[]; unclear: number } {
  const commands = namesOn(commandLines(text), script);
  if (script) return { names: commands, unclear: 0 };
  const settings = namesOn(settingLines(text), script);
  const names = settings.filter((name) => commands.includes(name));
  return { names, unclear: settings.length - names.length };
}

/** The names that these lines set. In a script, only an exported one reaches a program. */
function namesOn(lines: readonly string[], script: boolean): string[] {
  const names = new Set<string>();
  for (const line of lines) {
    const exported = /^\s*export\s+([A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*)\s*(?:#.*)?$/.exec(line);
    if (exported) for (const name of exported[1]!.split(/\s+/)) names.add(name);
    const set = /^\s*(export\s+)?([A-Za-z_]\w*)\s*=/.exec(line);
    if (set && (!script || set[1]) && isName(set[2]!)) names.add(set[2]!);
  }
  return [...names];
}

/** Where a reader of a shell script stands between two lines. */
interface Reading {
  /** The quotes and brackets that are still open, the innermost last. `"{` is `${` in quotes. */
  open: string[];
  /** The line ended with a backslash. Whether a word can start where the next one goes on. */
  continued?: { wordStart: boolean };
  /** The texts that follow the line, each up to the line with its marker. */
  heredocs: { marker: string; indented: boolean }[];
}

/**
 * The lines of a shell script on which a command starts. A value, a list or a heredoc can go on
 * over several lines, and its text can be a secret. Neither a name nor a step may come from it.
 */
function commandLines(text: string): string[] {
  const starts: string[] = [];
  let reading: Reading = { open: [], heredocs: [] };
  // > Bash keeps the `\r` of a Windows line ending, also in the marker of a heredoc.
  for (const line of text.split('\n')) {
    const { open, continued, heredocs } = reading;
    const here = isCode(open.at(-1)) && !continued ? heredocs[0] : undefined;
    if (here) {
      if ((here.indented ? line.replace(/^\t+/, '') : line) === here.marker) heredocs.shift();
      continue;
    }
    if (open.length === 0 && !continued) starts.push(line.replace(/\r$/, ''));
    reading = readLine(line, reading);
  }
  return starts;
}

/** Whether commands stand directly inside this, and not a text. */
const isCode = (inside = '') => ['', '(', '$(', '`'].includes(inside);

/** `<<` with its marker, of which any part can stand in quotes. */
const heredoc = /^<<(?!<)(-?)[ \t]*((?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^ \t"'<>|&;()\\])+)/s;

/** Follows the quotes, brackets, comments and heredocs of one line as Bash reads them. */
function readLine(line: string, { open: before, continued, heredocs }: Reading): Reading {
  const open = [...before];
  const found = [...heredocs];
  let next = continued?.wordStart ?? true; // < Whether a word can start here, such as a comment.
  for (let at = 0; at < line.length; at += 1) {
    const inside = open.at(-1) ?? '';
    const quoted = inside.startsWith('"');
    const char = line[at]!;
    const pair = line.slice(at, at + 2);
    const wordStart = next;
    next = false;
    if (inside === "'") {
      if (char === "'") open.pop();
    } else if (char === '\\') {
      at += 1;
      if (at === line.length) return { open, continued: { wordStart }, heredocs: found };
    } else if (inside === "$'") {
      if (char === "'") open.pop();
    } else if (char === '"') {
      if (inside === char) open.pop();
      else open.push(char);
    } else if (char === '`') {
      if (inside === char) open.pop();
      else next = open.push(char) > 0;
    } else if (pair === '$(') {
      at += 1;
      next = open.push(pair) > 0;
    } else if (pair === '${' || pair === '$$' || (pair === "$'" && !quoted)) {
      at += 1;
      if (pair === '${') open.push(quoted ? '"{' : '{');
      if (pair === "$'") open.push(pair);
    } else if (char === '}' && inside.endsWith('{')) {
      open.pop();
    } else if (char === "'" && !quoted) {
      open.push(char);
    } else if (char === ')' && inside.endsWith('(')) {
      next = open.pop() === '('; // < After `$(a)` the same word goes on.
    } else if (isCode(inside)) {
      if (char === '#' && wordStart) break;
      if (char === '(') open.push(char);
      const marker = heredoc.exec(line.slice(at));
      if (marker) {
        // > `<<E"ND"` and `<<\END` both end at a line `END`.
        const word = marker[2]!.replace(
          /"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/gs,
          (_, double, single, plain) =>
            double === undefined ? (single ?? plain) : double.replace(/\\(["\\$`])/g, '$1'),
        );
        found.push({ marker: word, indented: marker[1] === '-' });
        at += marker[0].length - 1;
      } else if (line.startsWith('<<<', at)) at += 2;
      next = !marker && /[ \t;&|()<>]/.test(char); // < A `\r` is part of a word.
    }
  }
  return { open, heredocs: found };
}

/**
 * The lines of an `.env` file on which a setting starts. Only a value that begins with a quote,
 * and a key in PEM form, go on over several lines there.
 */
function settingLines(text: string): string[] {
  const starts: string[] = [];
  let until: RegExp | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (until) {
      if (until.test(line)) until = undefined;
      continue;
    }
    starts.push(line);
    const value = /^[^=]*=\s*(.*)$/.exec(line)?.[1] ?? '';
    const opened = /^\$?(["'`])/.exec(value);
    if (/-----BEGIN /.test(line)) until = /-----END /.test(line) ? undefined : /-----END /;
    else if (opened) {
      const closes = new RegExp(`(?:^|[^\\\\])(?:\\\\\\\\)*${opened[1]}`);
      if (!closes.test(value.slice(opened[0].length))) until = closes;
    }
  }
  return starts;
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
  /**
   * The first argument as written, `…` when it is not a plain word, and empty without one.
   * !! It can be a secret until `shownSteps` has looked at it.
   */
  given: string;
}

/** The commands of direnv that load something. */
export function stepsIn(text: string): Step[] {
  const step =
    /^\s*(layout(?:_\w+)?|use(?:_\w+)?|source_env(?:_if_exists)?|source_up(?:_if_exists)?|dotenv(?:_if_exists)?|PATH_add|source|\.)(?:\s+(.*))?$/;
  const lines = commandLines(text);
  return lines.flatMap((line) => {
    const [, command, rest = ''] = step.exec(line) ?? [];
    // > Only a whole argument counts, and not the part of one before a space or a quote.
    const [, , whole = '…'] = /^(["']?)([^\s"']+)\1(?=[\s;]|$)/.exec(rest) ?? [];
    const given = /^(?:$|[#;&|])/.test(rest) ? '' : whole;
    if (!command) return [];
    // > `layout_uv` is often defined outside the repository. Any other name has to be defined here.
    const [, kind, name] = /^(layout|use)_(\w+)$/.exec(command) ?? [];
    const defined = lines.some((other) =>
      new RegExp(`^\\s*(?:function\\s+)?${command}\\s*\\(\\)`).test(other),
    );
    return [
      { command: !name || environments.test(name) || defined ? command : `${kind}_…`, given },
    ];
  });
}

/** What `layout` and `use` can load, in direnv's own library and in common additions. */
const environments =
  /^(?:anaconda|asdf|bun|conda|deno|devenv|flake|go|guix|java|julia|micromamba|mise|nix|node|nvm|perl|php|pipenv|pixi|pnpm|poetry|pyenv|python[23]?|rbenv|ruby|rust|rvm|uv|venv|volta)$/;

/**
 * The steps as text. An argument is shown only when it is known, or a path inside the checkout
 * that is there. A command that loads any other file is left out, because it says nothing then.
 */
async function shownSteps(root: Place, file: string, steps: readonly Step[]): Promise<string[]> {
  const exists = async (given: string) => {
    const target = path.posix.join(path.posix.dirname(file), given); // < As seen from the root.
    if (!/^[\w.@+-][\w./@+-]*$/.test(given) || target.startsWith('..')) return false;
    return access(hostPath(root, target)).then(
      () => true,
      () => false,
    );
  };
  const shown = await Promise.all(
    steps.map(async ({ command, given }) => {
      if (/^(?:layout|use)/.test(command))
        return !command.includes('_') && environments.test(given) ? `${command} ${given}` : command;
      if (!given) return command;
      return (await exists(given)) ? `${command} ${given}` : [];
    }),
  );
  return [...new Set(shown.flat())];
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
  const lines = files.flatMap(({ file, kind, names, steps, unclear, problem }) => {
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
    const left = unclear ? ` (${unclear} left out, because a quote is unclear)` : '';
    return names.length || does.length || unclear
      ? [`${file}: ${shown.length ? list(shown, wanted, most) : 'no variables'}${left}`, ...does]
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
