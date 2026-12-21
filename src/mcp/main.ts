/**
 * The pantry's entry point. Without an argument it is the MCP server, which the harness
 * starts over standard input and output. With `session-start` it prints the overview and the
 * state of the repository for a session-start hook. With `worktree-hook create` or `worktree-hook remove`
 * it answers Claude Code's WorktreeCreate or WorktreeRemove hook. With `search-hint` it answers the
 * PostToolUse hook after a search or a read.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../../package.json' with { type: 'json' };
import { createCodeTraceTool } from '../code-trace/tool.js';
import { createTurns } from '../git/turns.js';
import { createDeliverEngine } from '../deliver/engine.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { createFileInspectTool } from '../files/tool.js';
import { createImageDiffTool } from '../images/diff.js';
import { createPythonEnvironment, dataFolder, findUv } from '../images/environment.js';
import { createImageMontageTool } from '../images/montage.js';
import { createImageWorker } from '../images/worker.js';
import { overviewText, readOverview, SKIP_VARIABLE, skippedParts } from '../overview/overview.js';
import { insideWsl, wslInstruction } from '../overview/system.js';
import { createOverviewTool } from '../overview/tool.js';
import { createRun, locate } from '../place/run.js';
import { repositoryState } from '../repository/state.js';
import { worktreeHook } from '../worktree/hook.js';
import { createBrowser } from '../web/browser.js';
import { createLightpanda } from '../web/lightpanda.js';
import { createWebReader } from '../web/reader.js';
import { createSearxng, webAvailable } from '../web/searxng.js';
import { createWebStore } from '../web/pages.js';
import { createPublicCodeTools } from '../web/public-code/tools.js';
import { createWebTools } from '../web/tools.js';
import { createWorktreeTools } from '../worktree/tools.js';
import {
  endInTime,
  HOOK_SECONDS,
  hookInput,
  logError,
  printSearchHint,
  workspace,
} from './hooks.js';
import { imageInstructions, instructions, webInstructions } from './instructions.js';
import { createPantryServer } from './server.js';

// > The harness decides before it calls a tool, so a call that arrives is already permitted.
const harness: DeliverHost<undefined> = {
  authorize: async () => ({ allowed: true, scopeId: 'harness', scope: undefined }),
};

const run = createRun();

/**
 * The most characters for a session start. Claude Code takes 10,000 from a hook, and Codex about
 * 2,500 tokens. Every session pays for them.
 */
const MOST = { overview: 7_000, together: 9_500 };

if (process.argv[2] === 'session-start') await printSessionStart();
else if (process.argv[2] === 'search-hint') await printSearchHint();
else if (process.argv[2] === 'worktree-hook') await answerWorktreeHook(process.argv[3]);
else {
  // > The packaged server runs from plugin/server/, and the plugin ships its icon in plugin/assets/.
  const icon = readFileSync(new URL('../assets/icon-128.png', import.meta.url));
  const inTurn = createTurns();
  const web = webAvailable();
  // > Without uv, the image tools would fail in every session.
  const uv = findUv();
  const server = createPantryServer({
    tools: [
      ...createDeliverTools({
        engine: createDeliverEngine({ run, inTurn, onUnexpectedError: logError }),
        host: harness,
        onUnexpectedError: logError,
      }),
      ...createWorktreeTools({ run, inTurn }),
      createOverviewTool(run, process.env, logError),
      createFileInspectTool({ run }),
      createCodeTraceTool(run),
      ...(uv ? imageTools(uv) : []),
      // > Without an address or a container engine, the web tools would fail in every session.
      ...(web ? webTools() : []),
    ],
    workspace,
    version: manifest.version,
    icons: [
      {
        src: `data:image/png;base64,${icon.toString('base64')}`,
        mimeType: 'image/png',
        sizes: ['128x128'],
      },
    ],
    // > The system comes first, because a harness may shorten the text.
    instructions: [
      ...(insideWsl() ? [wslInstruction] : []),
      instructions,
      ...(uv ? [imageInstructions] : []),
      ...(web ? [webInstructions] : []),
    ].join('\n'),
    onUnexpectedError: logError,
  });
  await server.connect(new StdioServerTransport());
}

function imageTools(uv: string) {
  const data = dataFolder();
  const environment = createPythonEnvironment({ uv, data });
  // > One worker, so that its limit of two image calls at once holds across both tools.
  const worker = createImageWorker({ environment });
  return [
    createImageDiffTool({ worker }),
    createImageMontageTool({ worker, pages: path.join(data, 'pages') }),
  ];
}

function webTools() {
  const allowRanges = process.env.PANTRY_WEB_ALLOW_RANGES;
  const reader = createWebReader({
    launcher: {
      command: process.execPath,
      entrypoint: fileURLToPath(new URL('./web.mjs', import.meta.url)),
    },
    browser: createBrowser(createLightpanda({ run, allowRanges })),
    allowRanges,
  });
  // > The web program and its folder must not outlive the server. The harness closes standard
  // > input first. A running commit or push still ends on its own.
  process.stdin.once('end', () => void reader.close().catch(() => {}));
  process.once('SIGTERM', () => process.exit(143));
  process.once('SIGINT', () => process.exit(130));
  const store = createWebStore();
  return [
    ...createWebTools(createSearxng({ run }), reader, store),
    ...createPublicCodeTools(run, store),
  ];
}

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
