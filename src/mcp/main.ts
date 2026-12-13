/**
 * The pantry's entry point. Without an argument it is the MCP server, which the harness
 * starts over standard input and output. With `session-start` it prints the dev workflows
 * for a session-start hook.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import manifest from '../../package.json' with { type: 'json' };
import { createDeliverEngine } from '../deliver/engine.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { createRun, excerpt, locate } from '../place/run.js';
import { listWorkflows } from '../workflows/list.js';
import { createWorkflowsTool } from '../workflows/tool.js';
import { instructions } from './instructions.js';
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

if (process.argv[2] === 'session-start') await printWorkflows();
else {
  const server = createPantryServer({
    tools: [
      ...createDeliverTools({
        engine: createDeliverEngine({ run, workspace }),
        host: harness,
        onUnexpectedError,
      }),
      createWorkflowsTool(run),
    ],
    workspace,
    version: manifest.version,
    instructions,
    onUnexpectedError,
  });
  await server.connect(new StdioServerTransport());
}

/**
 * Prints the workflows of the directory that the hook names on standard input.
 * A hook must not hold up or fail a session, so every problem ends in silence.
 */
async function printWorkflows(): Promise<void> {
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
    const list = await listWorkflows({
      run,
      place: locate(directory),
      signal: AbortSignal.timeout(12_000),
    });
    if (list)
      console.log(`${list.text}\nRefresh or filter this list with the workflows_list tool.`);
  } catch {
    // > The session starts without the list.
  }
}
