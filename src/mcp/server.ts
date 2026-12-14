import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Implementation,
} from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod';
import type { Tool } from '../tools/tool.js';

/** Offer pantry tools over MCP. The caller connects the transport. */
export function createPantryServer({
  tools,
  workspace,
  version,
  icons,
  instructions,
  onUnexpectedError,
}: {
  tools: readonly Tool[];
  workspace: string;
  version: string;
  /** Images that a harness may show for the server. */
  icons?: Implementation['icons'];
  /** Tells the model when to use the tools. The harness shows it in every session. */
  instructions?: string;
  /** Receives errors the client only sees as a general message. */
  onUnexpectedError?: (error: unknown) => void;
}): Server {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  if (byName.size !== tools.length) throw new Error('Pantry tools must have unique names.');
  const server = new Server(
    { name: 'pantry', version, icons },
    { capabilities: { tools: {} }, instructions },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map(({ name, description, inputSchema, readOnly }) => ({
      name,
      description,
      inputSchema,
      annotations: { readOnlyHint: readOnly },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const tool = byName.get(params.name);
    if (!tool) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${params.name}`);
    try {
      const result = await tool.invoke(params.arguments ?? {}, { workspace, signal });
      const text = typeof result === 'string' ? result : JSON.stringify(result);
      return { content: [{ type: 'text', text }] };
    } catch (error) {
      // > Input errors help the agent correct its call. Other errors can contain credentials.
      if (error instanceof z.ZodError)
        return { isError: true, content: [{ type: 'text', text: z.prettifyError(error) }] };
      onUnexpectedError?.(error);
      return { isError: true, content: [{ type: 'text', text: 'The tool failed unexpectedly.' }] };
    }
  });
  return server;
}
