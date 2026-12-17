/** What the server and the small program for the hint share. It must stay light to load. */
import { searchHint } from '../code-trace/hint.js';
import { readHint } from '../files/hint.js';
import { createRun, excerpt } from '../place/run.js';

export const workspace = process.env.CLAUDE_PROJECT_DIR || process.cwd();

/** Standard error is the log. Claude Code keeps it in its debug log, also that of a hook. */
export const logError = (error: unknown, where: string) => {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`${where}: ${excerpt({ stdout: '', stderr: text })}`);
};

/** Ends a hook that takes too long, as if it had nothing to say. */
export function endAfter(seconds: number, hook: string): void {
  setTimeout(() => {
    logError(`It did not finish within ${seconds} seconds.`, hook);
    process.exit(0);
  }, seconds * 1000).unref();
}

/** What a hook sends. Nothing in a terminal, where somebody started the command by hand. */
export async function hookInput(): Promise<string> {
  let input = '';
  if (!process.stdin.isTTY)
    for await (const text of process.stdin.setEncoding('utf8')) input += text;
  return input;
}

/** Tells an agent that searches for several names about `code_trace`, or about `file_inspect`. */
export async function printSearchHint(): Promise<void> {
  endAfter(4, 'search-hint'); // < A slow disk must not hold up the agent for long.
  try {
    const input = await hookInput();
    const signal = AbortSignal.timeout(3_500);
    const additionalContext =
      (await searchHint(createRun(), input, { signal, workspace })) ??
      readHint(input, { workspace });
    if (additionalContext)
      console.log(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }),
      );
  } catch (error) {
    logError(error, 'search-hint'); // < The search is complete without the hint.
  }
}
