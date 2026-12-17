/** One line for a hook that runs after a shell command: one call of `file_inspect` can take over. */
import { existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hostPath, locate } from '../place/run.js';
import { event, hasCalled, setMark } from '../tools/once.js';
import { whatRan, type Ran } from '../tools/ran.js';
import { withAlternatives } from './search.js';

/** So many files the example names. */
const MOST_FILES = 6;
/** A longer pattern would fill the line. */
const LONGEST_PATTERN = 80;

const SEARCHES = /^(?:git\s+grep|grep|rg)\s/;
const READS = /^(?:cat|head|sed\s+-n|wc)\s/;
/** `file_inspect` reads such a file by its paths, and not by its lines. */
const DATA = /\.(?:jsonl?|ndjson|ya?ml|toml|xml|csv|lock)$/i;
/**
 * The line for a command that searches a file, or reads two or more, with the call that does the same.
 * A session gets it at most once, and never after the agent has called `file_inspect`.
 * @param marks The folder that remembers the sessions.
 * @param workspace The folder from which `file_inspect` reads a path. The command may have run in another.
 */
export function readHint(
  input: string,
  { marks = tmpdir(), workspace }: { marks?: string; workspace?: string } = {},
): string | undefined {
  const { session_id, transcript_path, tool_name, tool_input, ...sent } = event.parse(
    JSON.parse(input),
  );
  if (tool_name !== 'Bash') return undefined;
  const { cwd, commands } = whatRan(tool_input.command ?? '', sent.cwd);
  const files = filesOf(commands, cwd);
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
    .map(({ file, part }) => seenFrom(workspace ?? sent.cwd, cwd, file) + part);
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

/** How a file of the command is named in another folder. */
function seenFrom(workspace: string, cwd: string, file: string): string {
  const whole = path.resolve(cwd, file);
  // > `file_inspect` knows a Linux path only from a folder of the same distribution.
  if (file.startsWith('/')) return locate(workspace).distro === locate(cwd).distro ? file : whole;
  const near = path.relative(workspace, whole);
  return near.startsWith('..') || path.isAbsolute(near) ? whole : near.split(path.sep).join('/');
}

/** Whether a search takes the old kind of expressions, in which only `\\(` opens a group. */
const isBasic = (command: string) =>
  /^(?:git\s+)?grep\s/.test(command) && !/\s(?:-\w*[EPF]|--(?:extended|perl|fixed))/.test(command);

/** `^(fail)` looks for the brackets themselves there, and `^\(fail\)` for a group. */
const fromBasic = (pattern: string) =>
  pattern.replace(/\\([(){}+?])|[(){}+?]/g, (all, escaped?: string) => escaped ?? `\\${all}`);

/** The files that a command names, each with the part it looks for, as `file_inspect` takes them. */
function filesOf(commands: Ran[], cwd: string): { file: string; part: string }[] {
  const found: { file: string; part: string }[] = [];
  for (const { words, folder } of commands) {
    if (folder === undefined) continue;
    const own = words.map(({ text }) => text).join(' ');
    const isSearch = SEARCHES.test(own);
    if (!isSearch && !READS.test(own)) continue;
    // > A command that changes a file, such as `cat > menu.md`, reads nothing.
    const isInPlace = !isSearch && words.some(({ text }) => /^(?:-i|--in-place)/.test(text));
    const isRedirected = words.some(
      ({ text, isQuoted }) => !isQuoted && />(?!&|\/dev\/null)/.test(text),
    );
    if (isInPlace || isRedirected) continue;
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
          ? `?${withAlternatives(isBasic(own) ? fromBasic(pattern) : pattern)}`
          : `:${pattern[1]}-${pattern[2]}`;
    for (const { text, isQuoted } of words.slice(1)) {
      if (text === pattern || text.startsWith('-') || (isQuoted && !/[./]/.test(text))) continue;
      const file = text.startsWith('/') ? text : path.posix.join(folder, text);
      const isLinesOfData = part.startsWith(':') && DATA.test(file);
      if (isFile(hostPath(locate(path.resolve(cwd, file)))))
        found.push({ file, part: isLinesOfData ? '' : part });
    }
  }
  return found;
}

const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};
