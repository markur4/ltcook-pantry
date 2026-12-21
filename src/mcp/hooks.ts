/** What the server and the small program for the hint share. It must stay light to load. */
import { searchHint } from '../code-trace/hint.js';
import { readHint } from '../files/hint.js';
import { createQuickRun, excerpt } from '../place/run.js';
import { readEvent } from '../tools/once.js';

export const workspace = process.env.CLAUDE_PROJECT_DIR || process.cwd();

/** Standard error is the log. Claude Code keeps it in its debug log, also that of a hook. */
export const logError = (error: unknown, where: string) => {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`${where}: ${excerpt({ stdout: '', stderr: text })}`);
};

/**
 * Seconds that a hook may take. The programs that it starts get `work`, and the hook itself ends after
 * `whole`. Both must stay below its `timeout` in `plugin/hooks/hooks.json`, where Claude Code kills it
 * and nothing reaches the log.
 */
export const HOOK_SECONDS = {
  /** `state` ends the wait for the network, so that the overview is printed also without the state. */
  'session-start': { work: 10.5, state: 11, whole: 13 },
  // > A slow disk must not hold up the agent for long.
  'search-hint': { work: 3.5, whole: 4 },
};

/** Ends a hook that takes too long, as if it had nothing to say. */
export function endInTime(hook: keyof typeof HOOK_SECONDS): void {
  const seconds = HOOK_SECONDS[hook].whole;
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
  endInTime('search-hint');
  try {
    const sent = readEvent(await hookInput());
    const signal = AbortSignal.timeout(HOOK_SECONDS['search-hint'].work * 1000);
    const additionalContext =
      (await searchHint(createQuickRun(), sent, { signal, workspace })) ??
      readHint(sent, { workspace });
    if (additionalContext)
      console.log(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }),
      );
  } catch (error) {
    logError(error, 'search-hint'); // < The search is complete without the hint.
  }
}
