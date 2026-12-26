/** Reads several files in one answer, or finds the parts of them that fit a question. */
import { partsFor, type Searched } from './search.js';
import { shareRoom } from '../code/outline.js';
import { notSearched } from './code.js';
import type { Explorer } from './explorer.js';
import {
  CODE_TOKENS,
  given,
  isSearch,
  LEAST_TOKENS,
  MATCH_TOKENS,
  PART_TOKENS,
  SEVERAL_TOKENS,
  type Entry,
  type Input,
} from './input.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import { withShared, type Call } from './parts.js';
import { Refusal, reasonOf } from '../tools/tool.js';

/** So many files of one call are read at once. More would only wait in the queue. */
const AT_ONCE = 4;

/**
 * Does the same for each entry, a few at once, and returns the results in the order of the entries.
 * After an error, such as that of a call that was given up, it begins no further entry.
 */
async function sideBySide<Entry, Result>(
  entries: readonly Entry[],
  work: (entry: Entry) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  const goOn = async () => {
    while (next < entries.length) {
      const at = next++;
      results[at] = await work(entries[at]!);
    }
  };
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, goOn));
  } finally {
    next = entries.length;
  }
  return results;
}

/** What a call gets from files: the answer to its question, or what it names in each of them. */
export function readOrAnswer(
  explorer: Explorer,
  entries: readonly Entry[],
  question: string | undefined,
  request: Omit<Input, 'file'>,
  call: Call,
): Promise<string> {
  return question === undefined
    ? exploreAll(explorer, entries, request, call)
    : answer(explorer, entries, question, request, call);
}

/**
 * A file that cannot be read says so in its place, and the others are still answered. Only when none
 * can be read is the whole call refused.
 */
async function exploreAll(
  explorer: Explorer,
  entries: readonly Entry[],
  { maxOutputTokens = SEVERAL_TOKENS, ...shared }: Omit<Input, 'file'>,
  call: Call,
): Promise<string> {
  if (shared.cursor !== undefined)
    throw new Refusal('A `cursor` belongs to one file. Name only that one, and repeat its inputs.');
  const headOf = ({ file }: Input) => `=== ${file}\n`;
  const refused = new Set<Input>();
  const read = async (request: Input, share?: number) => {
    const answer = await explorer.explore(request, call, share).catch((error: unknown) => {
      refused.add(request);
      return reasonOf(error);
    });
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
    return headOf(request) + text.trimEnd();
  };
  const each = await Promise.all(entries.map((entry) => withShared(entry, shared, call)));
  const requests = each.map(({ request }) => request);
  const answers = await sideBySide(requests, (request) =>
    read(request, isSearch(request) ? MATCH_TOKENS.several : undefined),
  );
  // > What a short answer leaves over goes to the longer ones. Only those are read again.
  const lengths = answers.map(({ length }) => length);
  for (const share of shareRoom(lengths, estimateCharacters(maxOutputTokens))) {
    const { at, room, used } = share;
    if (used <= room) continue;
    const request = requests[at]!;
    const tokens = Math.floor((room - headOf(request).length) / estimateCharacters(1));
    answers[at] = await read(request, Math.max(LEAST_TOKENS, tokens));
    share.used = answers[at]!.length;
  }
  if (refused.size === requests.length) throw new Refusal(answers.join('\n\n'));
  const left = new Set(each.flatMap(({ unused }) => unused));
  const own = new Set(each.flatMap(({ request, unused }) => (unused.length ? [request.file] : [])));
  if (left.size > 0)
    answers.push(
      `${[...left].join(' and ')} had no effect on ${[...own].join(', ')}, because ${own.size > 1 ? 'each of them' : 'it'} names its own part.`,
    );
  return answers.join('\n\n');
}

/**
 * The functions and sections that fit a question. A file that names its own part gives that part,
 * and the question goes to the others.
 */
async function answer(
  explorer: Explorer,
  entries: readonly Entry[],
  question: string,
  request: Omit<Input, 'file'>,
  call: Call,
): Promise<string> {
  const { mode, fields, cursor, options, names, around, lines, section, match } = request;
  const wrong = given({
    mode: mode === 'auto' ? undefined : mode,
    fields,
    cursor,
    options,
  });
  if (wrong.length > 0)
    throw new Refusal(`A question goes to code and documents. Leave out ${wrong.join(', ')}.`);
  const shared = given({ names, around, lines, section, match });
  const own = entries.filter((entry) => shared.length > 0 || Object.keys(entry).length > 1);
  const open = entries.filter((entry) => !own.includes(entry));
  const tokens = request.maxOutputTokens ?? (entries.length > 1 ? PART_TOKENS : CODE_TOKENS);
  const maxOutputTokens = Math.ceil(own.length > 0 && open.length > 0 ? tokens / 2 : tokens);
  const answers: string[] = [];
  let isAnswered = own.length > 0;
  if (own.length > 0)
    answers.push(
      await exploreAll(explorer, own, { ...request, maxOutputTokens }, call).catch(
        (error: unknown) => {
          isAnswered = false;
          return reasonOf(error);
        },
      ),
    );
  const sources: Searched[] = [];
  const folders: string[] = [];
  let others = 0;
  for (const { file } of open)
    try {
      const found = await explorer.sourcesOf(file, request.paths, call);
      isAnswered = true;
      sources.push(...found.written);
      others += found.others;
      if (found.isFolder && found.written.some(({ code }) => code)) folders.push(file);
      if ('overview' in found) answers.push(found.overview);
      else if (found.written.length === 0)
        answers.push(`${file} has no text to search${request.paths ? ' in these paths' : ''}.`);
    } catch (error) {
      answers.push(reasonOf(error));
    }
  if (sources.length > 0)
    answers.push(partsFor(sources, question, estimateCharacters(maxOutputTokens)));
  else if (open.length === 0)
    answers.push(
      shared.length > 0
        ? `The question was not used, because ${shared.join(' and ')} already says what to read.`
        : 'Every file names its own part, so the question was not used.',
    );
  // > Agents who wanted all declarations of a folder asked a question too, and got only some parts.
  if (folders.length > 0) {
    const { checkout } = call;
    const next = { file: folders[0], ...(checkout === undefined ? {} : { checkout }) };
    answers.push(
      `For everything that a folder declares, call file_inspect without a question: \`${JSON.stringify(next)}\`.`,
    );
  }
  if (others > 0) answers.push(notSearched(others));
  if (!isAnswered) throw new Refusal(answers.join('\n\n'));
  return answers.join('\n\n');
}
