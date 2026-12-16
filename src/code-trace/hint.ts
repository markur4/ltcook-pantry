/** One line for a hook that runs after a search: one call of `code_trace` can take over. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as z from 'zod';
import { CodeReader, isTest, readSources } from '../code/repository.js';
import { locate, type Run } from '../place/run.js';
import { Places } from './places.js';

/** What Claude Code sends to a PostToolUse hook, as far as it is needed here. */
const event = z.object({
  cwd: z.string().min(1),
  session_id: z.string().regex(/^[\w-]+$/),
  transcript_path: z.string().optional(),
  tool_name: z.string(),
  tool_input: z.object({ pattern: z.string().optional(), command: z.string().optional() }),
});

/** A shell command that runs a search: at the start, or after `;`, `&&`, `|` or `(`. */
const SEARCH = /(?:^\s*|[;&|(]\s*)(?:git\s+grep|grep|rg)\s/;
/** Only so many words of a search are looked up. */
const MOST_WORDS = 12;
/** So many names the line gives. */
const MOST_NAMES = 8;

/**
 * The line for a search that looks for two or more things which the repository declares. A session
 * gets it at most once, and never after the agent has called `code_trace`.
 * @param marks The folder that remembers the sessions.
 */
export async function searchHint(
  run: Run,
  input: string,
  { signal, marks = tmpdir() }: { signal: AbortSignal; marks?: string },
): Promise<string | undefined> {
  const { cwd, session_id, transcript_path, tool_name, tool_input } = event.parse(
    JSON.parse(input),
  );
  const command = tool_input.command ?? '';
  // > A Bash command counts only when it runs a search, not when it merely prints a name.
  if (tool_name !== 'Grep' && !SEARCH.test(command)) return undefined;
  const words = wordsOf(tool_name === 'Grep' ? tool_input.pattern : quoted(command));
  if (words.length < 2 || !words.some(isCompound)) return undefined;
  const mark = path.join(marks, `pantry-search-hint-${session_id}`);
  if (existsSync(mark)) return undefined;
  if (transcript_path && hasCalled(transcript_path)) {
    setMark(mark);
    return undefined;
  }
  // > Outside of a repository this would read a whole folder, such as a home folder, at each search.
  const sources = await readSources(run, locate(cwd), signal);
  if ('problem' in sources) return undefined;
  const places = new Places(sources, new CodeReader(), cwd);
  const declared = words.filter((word) =>
    places.definitionsOf(word).some(({ file, block }) => !isTest(file) && block.kind !== 'field'),
  );
  if (declared.length < 2 || !setMark(mark)) return undefined;
  const names = declared.slice(0, MOST_NAMES);
  return (
    `${names.join(', ')} are declared in this repository. To understand how they work together, one ` +
    `call of the code_trace tool with names: ${JSON.stringify(names)}, code: "whole" and your question ` +
    'as `question` returns their whole code, who calls them, what they call, and a list of the ' +
    'functions around them. It can take the place of the next searches and reads.'
  );
}

/** The texts in quotes, because the pattern of a command mostly stands in some. */
const quoted = (command = '') =>
  [...command.matchAll(/'([^']*)'|"([^"]*)"/g)].map(([, a, b]) => a ?? b).join('|');

/** The names in a pattern, without escapes such as `\b`. */
const wordsOf = (pattern = '') =>
  [...new Set(pattern.replace(/\\[a-zA-Z]/g, ' ').match(/[A-Za-z_$][\w$]{3,}/g) ?? [])].slice(
    0,
    MOST_WORDS,
  );

/** `saveOrder` is the name of something. `build` and `test` stand in many other searches too. */
const isCompound = (word: string) => /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(word);

/** !! The record also holds the description of every tool, so only a call counts. */
const hasCalled = (transcript: string) =>
  /"type":"tool_use","id":"[^"]*","name":"[^"]*code_trace"/.test(readFileSync(transcript, 'utf8'));

/** Two searches can end at the same moment, so only the one that creates the file gets the line. */
function setMark(mark: string): boolean {
  try {
    writeFileSync(mark, '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
