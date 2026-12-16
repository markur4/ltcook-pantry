/**
 * The pantry's entry point. Without an argument it is the MCP server, which the harness
 * starts over standard input and output. With `session-start` it prints the dev routines and
 * the state of the repository for a session-start hook. With `worktree-hook create` or `worktree-hook remove` it answers
 * Claude Code's WorktreeCreate or WorktreeRemove hook.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import manifest from '../../package.json' with { type: 'json' };
import { createTurns } from '../deliver/checkout.js';
import { createDeliverEngine } from '../deliver/engine.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { listDevRoutines } from '../dev-routines/list.js';
import { createDevRoutinesTool } from '../dev-routines/tool.js';
import { createFileInspectTool } from '../files/tool.js';
import { createRun, excerpt, locate } from '../place/run.js';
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
import { instructions, webInstructions } from './instructions.js';
import { createPantryServer } from './server.js';

// > The harness decides before it calls a tool, so a call that arrives is already permitted.
const harness: DeliverHost<undefined> = {
  authorize: async () => ({ allowed: true, scopeId: 'harness', scope: undefined }),
};

const workspace = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const onUnexpectedError = (error: unknown) => {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(excerpt({ stdout: '', stderr: text }));
};
const run = createRun();

if (process.argv[2] === 'session-start') await printSessionStart();
else if (process.argv[2] === 'worktree-hook') await answerWorktreeHook(process.argv[3]);
else {
  // > The packaged server runs from plugin/server/, and the plugin ships its icon in plugin/assets/.
  const icon = readFileSync(new URL('../assets/icon-128.png', import.meta.url));
  const inTurn = createTurns();
  const web = webAvailable();
  const server = createPantryServer({
    tools: [
      ...createDeliverTools({
        engine: createDeliverEngine({ run, inTurn }),
        host: harness,
        onUnexpectedError,
      }),
      ...createWorktreeTools({ run, inTurn }),
      createDevRoutinesTool(run),
      createFileInspectTool(),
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
    instructions: web ? `${instructions}\n${webInstructions}` : instructions,
    onUnexpectedError,
  });
  await server.connect(new StdioServerTransport());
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
 * Prints the dev routines and the repository's state for the directory that the hook names on
 * standard input. A hook must not hold up or fail a session, so every problem ends in silence.
 */
async function printSessionStart(): Promise<void> {
  setTimeout(() => process.exit(0), 12_000).unref();
  try {
    let input = '';
    if (!process.stdin.isTTY)
      for await (const text of process.stdin.setEncoding('utf8')) input += text;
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
    // > The state waits for the network, so it gets less time and comes second.
    const state = repositoryState({ run, place, session, signal: AbortSignal.timeout(9_000) });
    state.catch(() => {}); // < It may fail while the list is still being read.
    const list = await listDevRoutines({
      ...{ run, place },
      signal: AbortSignal.timeout(12_000),
    }).catch(() => undefined);
    if (list)
      console.log(`${list.text}\nRefresh or filter this list with the dev_routines_list tool.`);
    const text = await state;
    if (text) console.log(list ? `\n${text}` : text);
  } catch {
    // > The session starts without what is missing.
  }
}

/** Creates or removes a worktree for Claude Code's WorktreeCreate or WorktreeRemove hook. */
async function answerWorktreeHook(event: string | undefined): Promise<void> {
  let input = '';
  for await (const text of process.stdin.setEncoding('utf8')) input += text;
  // !! Claude Code starts this command in the worktree that it asks to remove. Windows deletes no
  // !! folder in which a program runs.
  if (event === 'remove') process.chdir(homedir());
  const { code, stdout, stderr } = await worktreeHook(run, event, input);
  process.stderr.write(stderr);
  process.stdout.write(stdout);
  process.exitCode = code;
}
