import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Tool } from '../tools/tool.js';

/** Offer pantry tools over MCP. The caller connects the transport. */
export function createPantryServer({
  tools,
  workspace,
  version,
}: {
  tools: readonly Tool[];
  workspace: string;
  version: string;
}): Server {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  if (byName.size !== tools.length) throw new Error('Pantry tools must have unique names.');
  const server = new Server({ name: 'pantry', version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map(({ name, description, inputSchema, readOnly }) => ({
      name,
      description,
      inputSchema,
      annotations: { readOnlyHint: readOnly },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const tool = byName.get(params.name);
      if (!tool) throw new Error(`Unknown pantry tool: ${params.name}`);
      const result = await tool.invoke(params.arguments ?? {}, { workspace, signal });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      const text = error instanceof Error ? error.message : 'The tool failed.';
      return { isError: true, content: [{ type: 'text', text }] };
    }
  });
  return server;
}
