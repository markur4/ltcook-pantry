/** Reads which commands a line of shell runs and in which folder, also inside WSL from Windows. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { locate, windowsDrive } from '../place/run.js';

export interface Word {
  text: string;
  isQuoted: boolean;
}

/** One command, and the folder in which it ran as far as a `cd` before it tells. */
export interface Ran {
  words: Word[];
  /** As the command names it, so a relative one starts in the folder of `whatRan`. */
  folder: string;
}

/** The text after `<<` is written somewhere, and is no command. */
const HERE_TEXT = /<<-?\s*['"\\]?\w/;
const SCRIPT = String.raw`\.(?:sh|zsh|bash)\b`;
/** Where a shell starts `wsl`. In `grep wsl menu.md` it is only a word. */
const WSL = String.raw`(?:^|[\n;&|(])\s*(?:\w+=\S*\s+|timeout\s+\S+\s+)*wsl(?:\.exe)?(?=\s)`;
const OPTIONS = String.raw`((?:(?!\s(?:--|-e|--exec)\s).)*)`;
/** A longer script is hardly a search. */
const LONGEST_SCRIPT = 64 * 1024;

/**
 * The commands of a shell call in their order. From Windows, agents reach a repository inside WSL
 * with `wsl`, so there the commands are those that run inside.
 * @param cwd The folder of the shell.
 * @returns The folder where the first command started, and the commands.
 */
export function whatRan(
  command: string,
  cwd: string,
  platform = process.platform,
): { cwd: string; commands: Ran[] } {
  const inside = platform === 'win32' ? insideWsl(command) : undefined;
  if (!inside) return { cwd, commands: commandsOf(withVariables(command)) };
  const distro = inside.distro ?? locate(cwd, undefined, platform).distro;
  if (!distro) return { cwd, commands: [] };
  // > `wsl` starts in the folder of the shell, which has no short name inside for another distribution.
  const isHome = locate(cwd, undefined, platform).distro === distro;
  return {
    cwd: isHome ? cwd : `\\\\wsl.localhost\\${distro}\\`,
    commands: commandsOf(inside.command),
  };
}

/** The shell text that `wsl` runs: a script, the text after `-c`, or the words after `--`. */
function insideWsl(command: string): { command: string; distro?: string } | undefined {
  const call = new RegExp(`${WSL}(.*)`).exec(command);
  if (!call) return undefined;
  const distro = /(?:^|\s)(?:-d|--distribution)\s+["']?([\w.-]+)/.exec(call[1]!)?.[1];
  const text = withVariables(command);
  for (const [, before, , , after, body] of text.matchAll(
    /^(.*)<<-?\s*(['"\\]?)(\w+)\2(.*)\r?\n([\s\S]*?)\r?\n\s*\3\s*$/gm,
  ))
    if (new RegExp(`${SCRIPT}|\\b(?:ba|z)?sh\\b`).test(before! + after!))
      return { command: body!, distro };
  const [, options = '', rest = ''] =
    new RegExp(String.raw`${WSL}${OPTIONS}([\s\S]*)`).exec(text) ?? [];
  const run = rest || options.replace(/\s(?:-d|--distribution|-u|--user|--cd)\s+\S+/g, '');
  const file = new RegExp(String.raw`/mnt/[a-z]/[^\s'"]+${SCRIPT}`).exec(run)?.[0];
  if (file) return { command: withVariables(scriptIn(file)), distro };
  const [, single, double] =
    /\s-\w*c\s+(?:'((?:[^']|'\\'')*)'|"((?:[^"\\]|\\.)*)")/.exec(run) ?? [];
  if (single !== undefined)
    return { command: withVariables(single.replaceAll("'\\''", "'")), distro };
  if (double !== undefined)
    return { command: withVariables(double.replace(/\\(["\\$`])/g, '$1')), distro };
  return { command: run.replace(/^\s*(?:--exec|--|-e)\s/, ''), distro };
}

/** A script on a drive of Windows, as WSL names it. */
function scriptIn(file: string): string {
  try {
    const text = readFileSync(windowsDrive(file) ?? file, 'utf8');
    return text.length > LONGEST_SCRIPT ? '' : text;
  } catch {
    return '';
  }
}

/** Puts in the folders that the command names first, as in `W=/home/cook/menu; cd $W`. */
function withVariables(command: string): string {
  let text = command;
  for (const [, name, folder] of command.matchAll(/(?:^|[\s;&])(\w+)=["']?(\/[^\s"';&]*)/g))
    text = text.replace(new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, 'g'), () => folder!);
  return text;
}

function commandsOf(command: string): Ran[] {
  const [text = ''] = command.replace(/^\s*#.*$/gm, '').split(HERE_TEXT);
  const found: Ran[] = [];
  let folder = '';
  for (const words of commandsIn(text)) {
    if (words[0]?.text === 'cd' && words[1])
      folder = words[1].text.startsWith('/')
        ? words[1].text
        : path.posix.join(folder, words[1].text);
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
