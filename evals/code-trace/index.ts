/**
 * Asks code_trace one question and waits for ColGREP's index, so that the next question finds
 * it complete.
 *
 * Usage: bun evals/code-trace/index.ts <checkout>
 */
import { createColgrep } from '../../src/code-trace/colgrep.js';
import { createCodeTraceTool } from '../../src/code-trace/tool.js';
import { createRun } from '../../src/place/run.js';

const directory = process.argv[2];
if (!directory) throw new Error('Name the checkout.');
const run = createRun();
const colgrep = createColgrep(run, { patience: 3_600 });
const context = { workspace: directory, signal: AbortSignal.timeout(3_600_000) };
const answer = await createCodeTraceTool(run, colgrep).invoke({ question: 'index' }, context);
const problem = /because (ColGREP .*?)\)/.exec(String(answer));
if (problem) throw new Error(problem[1]);
