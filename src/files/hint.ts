/** One line for a hook that runs after a shell command: one call of `file_inspect` can take over. */
import { existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { event, hasCalled, setMark } from '../tools/once.js';

/** So many files the example names. */
const MOST_FILES = 6;
/** A longer pattern would fill the line. */
const LONGEST_PATTERN = 80;

const SEARCHES = /^(?:git\s+grep|grep|rg)\s/;
const READS = /^(?:cat|head|sed\s+-n|wc)\s/;

/**
 * The line for a command that searches a file, or reads two or more, with the call that does the same.
 * A session gets it at most once, and never after the agent has called `file_inspect`.
 * @param marks The folder that remembers the sessions.
 */
export function readHint(
  input: string,
  { marks = tmpdir() }: { marks?: string } = {},
): string | undefined {
  const { cwd, session_id, transcript_path, tool_name, tool_input } = event.parse(
    JSON.parse(input),
  );
  if (tool_name !== 'Bash') return undefined;
  const files = filesOf(tool_input.command ?? '', cwd);
  const isSearch = files.some(({ part }) => part.startsWith('?'));
  if (!isSearch && new Set(files.map(({ file }) => file)).size < 2) return undefined;
  const mark = path.join(marks, `pantry-read-hint-${session_id}`);
  if (existsSync(mark)) return undefined;
  if (transcript_path && hasCalled(transcript_path, 'file_inspect')) {
    setMark(mark);
    return undefined;
  }
  if (!setMark(mark)) return undefined;
  const named = files
    .filter(({ file, part }) => part || !files.some((each) => each.file === file && each.part))
    .map(({ file, part }) => file + part);
  const file = [...new Set(named)].slice(0, MOST_FILES);
  const call = isSearch ? { file } : { file, question: 'what you want to know about them' };
  return (
    `Next call: file_inspect with ${JSON.stringify(call)}. ` +
    (isSearch
      ? 'It searches and reads up to 12 files at once, and around each match it returns the whole function or section. '
      : 'It returns the functions and sections of all these files that fit the question. ') +
    'So one call takes the place of the next `grep`, `cat` and `sed -n`. After `?` you can write any pattern.'
  );
}

/** The files that a command names, each with the part it looks for, as `file_inspect` takes them. */
function filesOf(command: string, cwd: string): { file: string; part: string }[] {
  const found: { file: string; part: string }[] = [];
  let folder = '';
  for (const words of commandsIn(command)) {
    const own = words.map(({ text }) => text).join(' ');
    if (words[0]?.text === 'cd' && words[1]) {
      folder = path.posix.join(folder, words[1].text);
      if (words[1].text.startsWith('/')) folder = words[1].text;
      continue;
    }
    const isSearch = SEARCHES.test(own);
    if (!isSearch && !READS.test(own)) continue;
    // > A command that changes a file, such as `cat > menu.md`, reads nothing.
    if (words.some(({ text, isQuoted }) => !isQuoted && /^\d*>(?!&|\/dev\/null)/.test(text)))
      continue;
    const pattern = isSearch
      ? (
          words.find(({ isQuoted }) => isQuoted) ??
          words.slice(own.startsWith('git') ? 2 : 1).find(({ text }) => !/^-|^\d+$/.test(text))
        )?.text
      : words.map(({ text }) => /^(\d+),(\d+)p$/.exec(text)).find(Boolean);
    const isShort = typeof pattern !== 'string' || pattern.length <= LONGEST_PATTERN;
    const part =
      !pattern || !isShort
        ? ''
        : typeof pattern === 'string'
          ? `?${pattern.replaceAll('\\|', '|')}`
          : `:${pattern[1]}-${pattern[2]}`;
    for (const { text, isQuoted } of words.slice(1)) {
      if (text === pattern || text.startsWith('-') || (isQuoted && !/[./]/.test(text))) continue;
      const file = text.startsWith('/') ? text : path.posix.join(folder, text);
      if (isFile(path.resolve(cwd, file))) found.push({ file, part });
    }
  }
  return found;
}

interface Word {
  text: string;
  isQuoted: boolean;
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

const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};
