/** One line for a hook that runs after a search: one call of `code_trace` can take over. */
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CodeReader, readSources } from '../code/repository.js';
import { checkoutRoot } from '../place/root.js';
import { hostPath, locate, type Run } from '../place/run.js';
import { event, hasCalled, setMark } from '../tools/once.js';
import { whatRan } from '../tools/ran.js';
import { Places } from './places.js';

const SEARCH = /^(?:git\s+grep|grep|rg)\s/;
/** Only so many words of a search are looked up. */
const MOST_WORDS = 12;
/** So many names the line gives. */
const MOST_NAMES = 8;

/**
 * The line for a search that looks for two or more things which the repository declares. A session
 * gets it at most once, and never after the agent has called `code_trace`.
 * @param marks The folder that remembers the sessions.
 * @param workspace The folder whose repository `code_trace` reads unless it is told another one.
 */
export async function searchHint(
  run: Run,
  input: string,
  {
    signal,
    marks = tmpdir(),
    workspace,
  }: { signal: AbortSignal; marks?: string; workspace?: string },
): Promise<string | undefined> {
  const { cwd, session_id, transcript_path, tool_name, tool_input } = event.parse(
    JSON.parse(input),
  );
  const searched =
    tool_name === 'Grep'
      ? { folder: path.resolve(cwd, tool_input.path ?? ''), words: wordsOf(tool_input.pattern) }
      : searchIn(tool_input.command ?? '', cwd);
  if (!searched || !isWorthwhile(searched.words)) return undefined;
  const mark = path.join(marks, `pantry-search-hint-${session_id}`);
  if (existsSync(mark)) return undefined;
  if (transcript_path && hasCalled(transcript_path, 'code_trace')) {
    setMark(mark);
    return undefined;
  }
  // > Outside of a repository this would read a whole folder, such as a home folder, at each search.
  const place = locate(searched.folder);
  // > From a folder that is gone, the way up would lead to another repository.
  if (!existsSync(hostPath(place))) return undefined;
  const home = locate(workspace ?? cwd);
  const [root, own] = await Promise.all([checkoutRoot(place), checkoutRoot(home)]);
  if (!root) return undefined;
  const sources = await readSources(run, root, signal);
  if ('problem' in sources) return undefined;
  const places = new Places(sources, new CodeReader(), root.directory);
  const isDeclared = (word: string) =>
    places
      .definitionsOf(word)
      .some(({ file, block }) => !places.isTest(file) && block.kind !== 'field');
  // > `open` and `next` are declared somewhere too, but a search for them mostly means the words.
  const names = searched.words
    .filter((word) => isCompound(word) && isDeclared(word))
    .slice(0, MOST_NAMES);
  if (names.length < 2 || !setMark(mark)) return undefined;
  const isOther = root.directory !== own?.directory || root.distro !== own.distro;
  const checkout = home.distro === root.distro ? root.directory : hostPath(root);
  return (
    `${names.join(', ')} are declared in this repository. To understand how they work together, one ` +
    `call of the code_trace tool with names: ${JSON.stringify(names)}, code: "whole"` +
    `${isOther ? `, checkout: ${JSON.stringify(checkout)}` : ''} and your question ` +
    'as `question` returns their whole code, who calls them, what they call, and a list of the ' +
    'functions around them. It can take the place of the next searches and reads.'
  );
}

/**
 * The names that a shell command looks for, and where. The pattern of a search mostly stands in
 * quotes. With `cd` the command may search several folders, and the first one with enough names counts.
 */
function searchIn(command: string, cwd: string): { folder: string; words: string[] } | undefined {
  const ran = whatRan(command, cwd);
  const patterns = new Map<string, string[]>();
  for (const { words, folder } of ran.commands) {
    const isSearch = SEARCH.test(words.map(({ text }) => text).join(' '));
    // > `grep -v` takes lines out of an output.
    if (!isSearch || folder === undefined || words.some(({ text }) => /^-\w*v/.test(text)))
      continue;
    const quoted = words.filter(({ isQuoted }) => isQuoted).map(({ text }) => text);
    patterns.set(folder, [...(patterns.get(folder) ?? []), ...quoted]);
  }
  for (const [folder, texts] of patterns) {
    const words = wordsOf(texts.join('|'));
    if (isWorthwhile(words)) return { folder: path.resolve(ran.cwd, folder), words };
  }
  return undefined;
}

const isWorthwhile = (words: string[]) => words.filter(isCompound).length > 1;

/** The names in a pattern, without escapes such as `\b`. */
const wordsOf = (pattern = '') =>
  [...new Set(pattern.replace(/\\[a-zA-Z]/g, ' ').match(/[A-Za-z_$][\w$]{3,}/g) ?? [])].slice(
    0,
    MOST_WORDS,
  );

/** `saveOrder` is the name of something. `build` and `test` stand in many other searches too. */
export const isCompound = (word: string) => /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(word);
