/**
 * The pantry's entry point. Without an argument it is the MCP server, which the harness
 * starts over standard input and output. With `session-start` it prints the dev routines
 * for a session-start hook. With `worktree-hook create` or `worktree-hook remove` it answers
 * Claude Code's WorktreeCreate or WorktreeRemove hook.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import manifest from '../../package.json' with { type: 'json' };
import { createTurns } from '../deliver/checkout.js';
import { createDeliverEngine } from '../deliver/engine.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { listDevRoutines } from '../dev-routines/list.js';
import { createDevRoutinesTool } from '../dev-routines/tool.js';
import { createFileInspectTool } from '../files/tool.js';
import { createRun, excerpt, locate } from '../place/run.js';
import { worktreeHook } from '../worktree/hook.js';
import { createSearxng, webAvailable } from '../web/searxng.js';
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

if (process.argv[2] === 'session-start') await printDevRoutines();
else if (process.argv[2] === 'worktree-hook') await answerWorktreeHook(process.argv[3]);
else {
  // > The packaged server runs from plugin/server/, and the plugin ships its icon in plugin/assets/.
  const icon = readFileSync(new URL('../assets/icon-128.png', import.meta.url));
  const inTurn = createTurns();
  const web = webAvailable();
  const server = createPantryServer({
    tools: [
      ...createDeliverTools({
        engine: createDeliverEngine({ run, workspace, inTurn }),
        host: harness,
        onUnexpectedError,
      }),
      ...createWorktreeTools({ run, inTurn }),
      createDevRoutinesTool(run),
      createFileInspectTool(),
      // > Without an address or a container engine, the web tools would fail in every session.
      ...(web ? createWebTools(createSearxng({ run })) : []),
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

/**
 * Prints the dev routines of the directory that the hook names on standard input.
 * A hook must not hold up or fail a session, so every problem ends in silence.
 */
async function printDevRoutines(): Promise<void> {
  setTimeout(() => process.exit(0), 12_000).unref();
  try {
    let input = '';
    if (!process.stdin.isTTY)
      for await (const text of process.stdin.setEncoding('utf8')) input += text;
    let directory = workspace;
    try {
      const { cwd } = JSON.parse(input) as { cwd?: unknown };
      if (typeof cwd === 'string' && cwd) directory = cwd;
    } catch {
      // > Started by hand, without the hook's input.
    }
    const list = await listDevRoutines({
      run,
      place: locate(directory),
      signal: AbortSignal.timeout(12_000),
    });
    if (list)
      console.log(`${list.text}\nRefresh or filter this list with the dev_routines_list tool.`);
  } catch {
    // > The session starts without the list.
  }
}

/** Creates or removes a worktree for Claude Code's WorktreeCreate or WorktreeRemove hook. */
async function answerWorktreeHook(event: string | undefined): Promise<void> {
  let input = '';
  for await (const text of process.stdin.setEncoding('utf8')) input += text;
  // > A removal refuses the folder that this process runs in, as git_worktree_remove refuses the session's.
  const { code, stdout, stderr } = await worktreeHook(run, event, input, locate(process.cwd()));
  process.stderr.write(stderr);
  process.stdout.write(stdout);
  process.exitCode = code;
}
