/**
 * The pantry's entry point. Without an argument it is the `pantry` MCP server, which the harness
 * starts over standard input and output. With `session-start` it prints the overview and the
 * state of the repository for a session-start hook. With `worktree-hook create` or `worktree-hook remove`
 * it answers Claude Code's WorktreeCreate or WorktreeRemove hook. With `search-hint` it answers the
 * PostToolUse hook after a search or a read. The other servers have entry points of their own:
 * `git.ts`, `images.ts` and `web.ts`.
 */
import { homedir } from 'node:os';
import { createCodeTraceTool } from '../code-trace/tool.js';
import { createFileInspectTool } from '../files/tool.js';
import { overviewText, readOverview, SKIP_VARIABLE, skippedParts } from '../overview/overview.js';
import { insideWsl } from '../overview/system.js';
import { createOverviewTool } from '../overview/tool.js';
import { createRun, locate } from '../place/run.js';
import { repositoryState } from '../repository/state.js';
import { worktreeHook } from '../worktree/hook.js';
import {
  endInTime,
  HOOK_SECONDS,
  hookInput,
  logError,
  printSearchHint,
  workspace,
} from './hooks.js';
import { pantryInstructions } from './instructions.js';
import { serve } from './serve.js';

const run = createRun();

/**
 * The most characters for a session start. Claude Code takes 10,000 from a hook, and Codex about
 * 2,500 tokens. Every session pays for them.
 */
const MOST = { overview: 7_000, together: 9_500 };

if (process.argv[2] === 'session-start') await printSessionStart();
else if (process.argv[2] === 'search-hint') await printSearchHint();
else if (process.argv[2] === 'worktree-hook') await answerWorktreeHook(process.argv[3]);
else
  await serve({
    name: 'pantry',
    tools: [
      createOverviewTool(run, process.env, logError),
      createFileInspectTool({ run }),
      createCodeTraceTool(run),
    ],
    instructions: pantryInstructions(insideWsl()),
  });

/**
 * Prints the overview and the repository's state for the directory that the hook names on
 * standard input. A hook must not hold up or fail a session, so a problem only goes to the log.
 */
async function printSessionStart(): Promise<void> {
  endInTime('session-start');
  const seconds = HOOK_SECONDS['session-start'];
  const without = (part: string) => (error: unknown) => logError(error, `session-start, ${part}`);
  try {
    const input = await hookInput();
    let directory = workspace;
    let session: string | undefined;
    try {
      const { cwd, session_id } = JSON.parse(input) as { cwd?: unknown; session_id?: unknown };
      if (typeof cwd === 'string' && cwd) directory = cwd;
      if (typeof session_id === 'string') session = session_id;
    } catch {
      // > Started by hand, without the hook's input.
    }
    const place = locate(directory);
    const { skip } = skippedParts(process.env[SKIP_VARIABLE]);
    const signal = AbortSignal.timeout(seconds.work * 1000);
    // > The state waits for the network. The overview must not be lost with it.
    const state = skip.has('state')
      ? undefined
      : within(
          seconds.state,
          repositoryState({
            ...{ run, place, session, signal },
            onUnexpectedError: (error) => logError(error, 'session-start, state'),
          }),
        ).catch(without('state'));
    const [overview, stateText] = await Promise.all([
      readOverview({ run, place, signal, skip }).catch(without('overview')),
      state,
    ]);
    if (overview) {
      const budget = Math.min(MOST.overview, MOST.together - (stateText?.length ?? 0));
      const { text, shortened } = overviewText(overview, { budget });
      console.log(
        `${text}\n\n${shortened ? 'This overview is shortened. The repo_env_overview tool shows more, above all when you name the `parts` that you need.' : 'Refresh or filter this overview, or only some `parts` of it, with the repo_env_overview tool.'}`,
      );
    }
    if (stateText) console.log(overview ? `\n${stateText}` : stateText);
  } catch (error) {
    logError(error, 'session-start'); // < The session starts without what is missing.
  }
}

/** Creates or removes a worktree for Claude Code's WorktreeCreate or WorktreeRemove hook. */
async function answerWorktreeHook(event: string | undefined): Promise<void> {
  const input = await hookInput();
  // !! Claude Code starts this command in the worktree that it asks to remove. Windows deletes no
  // !! folder in which a program runs.
  if (event === 'remove') process.chdir(homedir());
  const { code, stdout, stderr } = await worktreeHook(run, event, input, {
    onUnexpectedError: logError,
  });
  process.stderr.write(stderr);
  process.stdout.write(stdout);
  process.exitCode = code;
}

async function within<T>(seconds: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    const fail = () => reject(new Error(`It did not finish within ${seconds} seconds.`));
    timer = setTimeout(fail, seconds * 1000).unref();
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
