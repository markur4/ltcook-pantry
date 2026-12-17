/** Shows what changed in Git, beside the files that a call names too. */
import { readChanges } from './changes.js';
import type { Explorer } from './explorer.js';
import { CHANGES_TOKENS, given, LEAST_TOKENS, type Entry, type Input } from './input.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import type { Call } from './parts.js';
import type { Comparison } from './revision.js';
import { answer, exploreAll } from './several-files.js';
import { Refusal, reasonOf } from '../tools/tool.js';

/** What changed in Git first, and then the files that were named beside it. */
export async function withChanges(
  explorer: Explorer,
  comparisons: readonly Comparison[],
  entries: readonly Entry[],
  {
    question,
    checkout,
    ...request
  }: Omit<Input, 'file'> & { question?: string; checkout?: string },
  call: Call,
): Promise<string> {
  const { maxOutputTokens, mode, paths, ...others } = request;
  const isAlone = entries.length === 0;
  const tokens = (maxOutputTokens ?? CHANGES_TOKENS) / (isAlone || !maxOutputTokens ? 1 : 2);
  const most = Math.floor(estimateCharacters(tokens) / comparisons.length);
  const isShape = mode === 'structure';
  const answers: string[] = [];
  let refused = 0;
  const reason = (error: unknown) => {
    refused++;
    return reasonOf(error);
  };
  for (const comparison of comparisons) {
    // > Beside other files, `paths` can be meant for the data in them.
    const options = { most, isShape, checkout, ...(isAlone ? { paths } : {}) };
    const text = await readChanges(call.git, comparison, options).catch(reason);
    answers.push(isAlone && comparisons.length === 1 ? text : `=== ${comparison.name}\n${text}`);
  }
  if (!isAlone) {
    const used = answers.join('').length / estimateCharacters(1);
    const left = maxOutputTokens && Math.max(LEAST_TOKENS, Math.floor(maxOutputTokens - used));
    const rest = { ...request, ...(left ? { maxOutputTokens: left } : {}) };
    const beside =
      question === undefined
        ? exploreAll(explorer, entries, rest, call)
        : answer(explorer, entries, question, rest, call);
    answers.push(await beside.catch(reason));
    if (refused > comparisons.length) throw new Refusal(answers.join('\n\n'));
    return answers.join('\n\n');
  }
  const unused = given({
    question,
    mode: isShape || mode === 'auto' ? undefined : mode,
    ...others,
  });
  if (unused.length > 0)
    answers.push(
      `Without effect here: ${unused.join(', ')}. To search a file too, name it beside the changes, as in ["${comparisons[0]!.name}", "src/order.ts?retry|sleep"].`,
    );
  if (refused === comparisons.length) throw new Refusal(answers.join('\n\n'));
  return answers.join('\n\n');
}
