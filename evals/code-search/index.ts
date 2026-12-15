/**
 * Asks code_search one question and waits for ColGREP's index, so that the next question finds
 * it complete.
 *
 * Usage: bun evals/code-search/index.ts <checkout>
 */
import { createColgrep } from '../../src/code-search/colgrep.js';
import { codeSearch } from '../../src/code-search/search.js';
import { createRun } from '../../src/place/run.js';

const directory = process.argv[2];
if (!directory) throw new Error('Name the checkout.');
const run = createRun();
const colgrep = createColgrep(run, { patience: 3_600 });
const signal = AbortSignal.timeout(3_600_000);
const answer = await codeSearch({ run, colgrep }, { directory }, { meaning: 'index' }, signal);
const problem = /because (ColGREP .*?)\)/.exec(answer);
if (problem) throw new Error(problem[1]);
