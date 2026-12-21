/** One line for a hook that runs after a search: one call of `code_trace` can take over. */
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isCompound } from '../code/names.js';
import { checkoutRoot } from '../place/root.js';
import { hostPath, locate, type Run } from '../place/run.js';
import { isFirst, markOf, SEARCH, type HookEvent } from '../tools/once.js';
import { whatRan } from '../tools/ran.js';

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
  sent: HookEvent,
  {
    signal,
    marks = tmpdir(),
    workspace,
  }: { signal: AbortSignal; marks?: string; workspace?: string },
): Promise<string | undefined> {
  const { cwd, tool_name, tool_input } = sent;
  const searched =
    tool_name === 'Grep'
      ? { folder: path.resolve(cwd, tool_input.path ?? ''), words: wordsOf(tool_input.pattern) }
      : searchIn(tool_input.command ?? '', cwd);
  if (!searched || !isWorthwhile(searched.words)) return undefined;
  const mark = markOf(marks, 'pantry-search-hint', sent);
  if (!mark) return undefined;
  // > Outside of a repository this would read a whole folder, such as a home folder, at each search.
  const place = locate(searched.folder);
  // > From a folder that is gone, the way up would lead to another repository.
  if (!existsSync(hostPath(place))) return undefined;
  const home = locate(workspace ?? cwd);
  const [root, own] = await Promise.all([checkoutRoot(place), checkoutRoot(home)]);
  if (!root) return undefined;
  // > `open` and `next` are declared somewhere too, but a search for them mostly means the words.
  const asked = searched.words.filter(isCompound);
  // > Most calls end above, and the agent waits for each of them. So the parsers are loaded only here.
  const [{ CodeReader, filesWith, readSources }, { Places }] = await Promise.all([
    import('../code/sources.js'),
    import('./places.js'),
  ]);
  // > To read a whole repository takes much longer than to ask for the files with these names.
  const paths = await filesWith(run, root, asked, signal);
  if (!paths) return undefined;
  const sources = await readSources(run, root, signal, { paths });
  if ('problem' in sources) return undefined;
  const places = new Places(sources, new CodeReader(), root.directory);
  const isDeclared = (word: string) =>
    places
      .definitionsOf(word)
      .some(({ file, block }) => !places.isTest(file) && block.kind !== 'field');
  const names = asked.filter(isDeclared).slice(0, MOST_NAMES);
  if (names.length < 2 || !isFirst(mark, sent, 'code_trace')) return undefined;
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
