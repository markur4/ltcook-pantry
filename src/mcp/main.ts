/** The pantry's MCP server, started by the harness over standard input and output. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import manifest from '../../package.json' with { type: 'json' };
import { createDeliverEngine } from '../deliver/engine.js';
import { createRun, excerpt } from '../place/run.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { createWorkflowsTool } from '../workflows/tool.js';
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
  onUnexpectedError,
});
await server.connect(new StdioServerTransport());
