/** Reads which commands a line of shell runs and in which folder, also inside WSL from Windows. */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { locate, windowsDrive } from '../place/run.js';

export interface Word {
  text: string;
  isQuoted: boolean;
}

/** One command, and the folder in which it ran as far as the `cd` before it tell. */
export interface Ran {
  words: Word[];
  /**
   * As the command names it, so a relative one starts in the folder of `whatRan`. It is missing after
   * a `cd` that only the shell understands, such as `cd ~/menu`.
   */
  folder?: string;
}

/** The text after `<<` is written somewhere, and is no command. */
const HERE_TEXT = /<<-?\s*['"\\]?\w/;
const SHELL = String.raw`\b(?:ba|da|k|z)?sh\s+(?:-\w+\s+)*`;
/** Where a shell starts `wsl`. In `grep wsl menu.md` it is only a word. */
const WSL =
  /(?:^|[\n;&|(])[ \t]*(?:\w+=(?:"[^"\n]*"|'[^'\n]*'|[^\s"';&|]*)[ \t]+|timeout[ \t]+\S+[ \t]+)*(?:[\w:.\\/-]*[\\/])?wsl(?:\.exe)?(?=\s)/g;
/** An option of `wsl` itself. What follows `--`, `-e` or `--exec` belongs to the command inside. */
const OPTION =
  /\s+(?:(-d|--distribution|-u|--user|--shell-type|--cd)\s+(?:"([^"]*)"|'([^']*)'|(\S+))|(--exec|--|-e)(?=\s)|--?[\w-]+)/y;
/** One command up to its end, which a quoted `;` or line break is not. */
const ONE_COMMAND = /(?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|[^\n;|&'"\\]|&(?!&))*/y;
/** More calls of `wsl` in one command would take time and hardly tell more. */
const MOST_CALLS = 20;
/** A longer script is hardly a search. */
const LONGEST_SCRIPT = 64 * 1024;

/**
 * The commands of a shell call in their order. From Windows, agents reach a repository inside WSL
 * with `wsl`, so there the commands are those that run inside. What runs on Windows beside them, or in a
 * second distribution, is left out.
 * @param cwd The folder of the shell.
 * @returns The folder from which the folders of the commands are seen, and the commands.
 */
export function whatRan(
  command: string,
  cwd: string,
  platform = process.platform,
): { cwd: string; commands: Ran[] } {
  const text = withVariables(command);
  const calls = platform === 'win32' ? callsOfWsl(text) : [];
  if (calls.length === 0) return { cwd, commands: commandsOf(text, '') };
  const home = locate(cwd, undefined, platform).distro;
  const distro = calls[0]!.distro ?? home;
  if (!distro) return { cwd, commands: [] };
  return {
    cwd: home === distro ? cwd : `\\\\wsl.localhost\\${distro}\\`,
    commands: calls
      .filter((call) => (call.distro ?? home) === distro)
      .flatMap((call) =>
        commandsOf(call.command, call.folder ?? startOf(call.before, cwd, distro)),
      ),
  };
}

/**
 * The folder in which `wsl` starts: that of the shell, also after a `cd` there. It finds a drive of
 * Windows below `/mnt`. An empty answer means the folder of the session, and none means unknown.
 */
function startOf(before: string, cwd: string, distro: string): string | undefined {
  const folder = commandsOf(`${before}\n:`, '').at(-1)!.folder;
  if (folder === undefined) return undefined;
  const isAbsolute = /^(?:\/|[a-z]:)/i.test(folder);
  const whole = (isAbsolute ? folder : [cwd, folder].filter(Boolean).join('/')).replaceAll(
    '\\',
    '/',
  );
  const [, drive, below = ''] = /^\/?([a-z])(?::\/*|\/|$)(.*)$/i.exec(whole) ?? [];
  if (drive) return path.posix.join(`/mnt/${drive.toLowerCase()}`, below);
  // > Git Bash joins the two slashes of a share when they stand in a longer path.
  const share = locate(whole.replace(/^\/{1,2}(?=wsl[.$])/i, '//'), undefined, 'win32');
  if (share.distro !== distro) return undefined;
  return isAbsolute ? share.directory : folder;
}

interface WslCall {
  /** The shell text that runs inside. */
  command: string;
  distro?: string;
  folder?: string;
  /** What the shell on Windows ran before it, without the texts after `<<`. */
  before: string;
}

function callsOfWsl(text: string): WslCall[] {
  const calls: WslCall[] = [];
  const written = hereTexts(text);
  let end = 0;
  for (const found of text.matchAll(WSL)) {
    // > A `wsl` in the text that an earlier one runs belongs to that text.
    if (calls.length === MOST_CALLS) break;
    if (found.index < end) continue;
    if (written.some(({ from, to }) => found.index >= from && found.index < to)) continue;
    end = found.index + found[0].length;
    const before = written
      .filter(({ to }) => to <= found.index)
      .reduceRight(
        (rest, { start, to }) => rest.slice(0, start) + rest.slice(to),
        text.slice(0, found.index),
      );
    const call: WslCall = { command: '', before };
    for (;;) {
      OPTION.lastIndex = end;
      const [all, name = '', double, single, plain, isLast] = OPTION.exec(text) ?? [];
      if (all === undefined) break;
      end += all.length;
      const value = double ?? single ?? plain;
      if (/^-(?:d|-distribution)$/.test(name)) call.distro = value;
      if (name === '--cd') call.folder = value;
      if (isLast) break;
    }
    ONE_COMMAND.lastIndex = end;
    const [line = ''] = ONE_COMMAND.exec(text) ?? [];
    end += line.length;
    call.command = shellTextOf(line, text, end);
    calls.push(call);
  }
  return calls;
}

/** What a shell in this command runs: the text after `-c`, a script, or the text after `<<`. */
function shellTextOf(line: string, whole: string, end: number): string {
  const [, single, double] =
    new RegExp(`${SHELL}-\\w*c\\s+(?:'((?:[^']|'\\\\'')*)'|"((?:[^"\\\\]|\\\\.)*)")`).exec(line) ??
    [];
  const inner =
    single?.replaceAll("'\\''", "'") ?? double?.replace(/\\(["\\$`])/g, '$1') ?? line.trim();
  const script = new RegExp(`${SHELL}["']?([^\\s'"]+\\.(?:sh|zsh|bash))(?=["'\\s]|$)`).exec(inner);
  if (script) return withVariables(scriptOf(script[1]!, whole));
  if (new RegExp(`${SHELL.slice(0, -String.raw`\s+(?:-\w+\s+)*`.length)}\\b`).test(inner)) {
    const here = hereTexts(whole).find(({ start }) => start >= end - line.length && start <= end);
    if (here) return here.body;
  }
  return withVariables(inner);
}

/** The text of a script, which the same command has often just written. */
function scriptOf(file: string, whole: string): string {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const written = hereTexts(whole).find(({ line }) => line.split(/[\s"'/\\>]+/).includes(name));
  if (written) return written.body;
  try {
    const here = process.platform === 'win32' ? windowsDrive(file) : file;
    return here && statSync(here).size <= LONGEST_SCRIPT ? readFileSync(here, 'utf8') : '';
  } catch {
    return '';
  }
}

/** The texts after `<<`, each with its line and the place of the `<<`. */
const hereTexts = (text: string) =>
  [
    ...text.matchAll(/^(.*)<<-?[ \t]*(['"\\]?)(\w+)\2(.*)\r?\n([\s\S]*?)\r?\n[ \t]*\3[ \t]*$/gm),
  ].map((found) => ({
    line: `${found[1]} ${found[4]}`,
    start: found.index + found[1]!.length,
    from: found.index + found[0].indexOf('\n'),
    to: found.index + found[0].length,
    body: found[5]!,
  }));

/** Puts in the folders that the command names first, as in `W=/home/cook/menu; cd $W`. */
function withVariables(command: string): string {
  let text = command;
  for (const [, name, folder] of command.matchAll(/(?:^|[\s;&])(\w+)=["']?(\/[^\s"';&]*)/g))
    text = text.replace(new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, 'g'), () => folder!);
  return text;
}

/** @param start The folder of the first command, or `undefined` when it is not known. */
function commandsOf(command: string, start: string | undefined): Ran[] {
  const [text = ''] = command.replace(/^\s*#.*$/gm, '').split(HERE_TEXT);
  const found: Ran[] = [];
  const after = (folder: string | undefined, to: string) => {
    if (/^[~-]|[$`]/.test(to)) return undefined;
    if (/^(?:\/|[a-z]:[\\/])/i.test(to)) return to;
    return folder === undefined ? undefined : path.posix.join(folder, to);
  };
  let folder = start === '' ? '' : after('', start ?? '~');
  for (const words of commandsIn(text)) {
    if (words[0]?.text === 'cd') folder = after(folder, words[1]?.text ?? '~');
    else found.push({ words, folder });
  }
  return found;
}

/** The words of each command in a line of shell. It knows quotes, and no other rule of a shell. */
function commandsIn(line: string): Word[][] {
  const commands: Word[][] = [[]];
  for (const [, single, double, end, word] of line.matchAll(
    /'([^']*)'|"((?:[^"\\]|\\.)*)"|(&&|\|\||[;|\n()])|((?:[^\s'";|&()\\]|\\.|&(?!&))+)/g,
  )) {
    if (end) commands.push([]);
    else {
      const text = single ?? double ?? word!;
      commands.at(-1)!.push({ text, isQuoted: word === undefined });
    }
  }
  return commands.filter((words) => words.length > 0);
}
