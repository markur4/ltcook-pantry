import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Implementation,
} from '@modelcontextprotocol/sdk/types.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod';
import { UNEXPECTED } from '../tools/outcome.js';
import { ImageAnswer, Refusal, type Tool } from '../tools/tool.js';

/**
 * Codex starts a plugin's server in the plugin's own folder. A server that announces this
 * capability is told with every call in which folder the session works.
 */
const codexSession = 'codex/sandbox-state-meta';
const codexCall = z.object({ [codexSession]: z.object({ sandboxCwd: z.string() }) });

function sessionFolder(meta: unknown): string | undefined {
  const call = codexCall.safeParse(meta);
  if (!call.success) return undefined;
  try {
    return fileURLToPath(call.data[codexSession]!.sandboxCwd);
  } catch {
    return undefined; // < Such as a Linux folder that Codex names on Windows.
  }
}

/**
 * The input of a call to a server that runs in its own folder. A relative `checkout` there would
 * name a folder of the pantry, so it starts from the folder of the session.
 */
function awayFromHome(input: Record<string, unknown>, folder: string | undefined) {
  const { checkout } = input;
  // > The rules of Windows also know `/home/cook`, so both kinds of paths count on every system.
  const isRelative = typeof checkout === 'string' && !path.win32.isAbsolute(checkout);
  if (!folder && (!checkout || isRelative))
    throw new Refusal(
      'The pantry was not told in which folder this session works. Name it with `checkout`, as an absolute path.',
    );
  return folder && checkout && isRelative
    ? { ...input, checkout: path.resolve(folder, checkout) }
    : input;
}

/** With the mark, a harness can count the call as failed without reading the text. */
const failed = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });

/** Offer pantry tools over MCP. The caller connects the transport. */
export function createPantryServer({
  name = 'pantry',
  tools,
  workspace,
  workspaceIsOwn = false,
  version,
  icons,
  instructions,
  onUnexpectedError,
}: {
  /** The name that the server gives itself. */
  name?: string;
  tools: readonly Tool[];
  /** The checkout for calls with which the harness names no folder. */
  workspace: string;
  /** `workspace` belongs to the pantry and is no project, so such a call has to name its checkout. */
  workspaceIsOwn?: boolean;
  version: string;
  /** Images that a harness may show for the server. */
  icons?: Implementation['icons'];
  /** Tells the model when to use the tools. The harness shows it in every session. */
  instructions?: string;
  /** Receives errors the client only sees as a general message, with the name of the tool. */
  onUnexpectedError?: (error: unknown, tool: string) => void;
}): Server {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  if (byName.size !== tools.length) throw new Error('Pantry tools must have unique names.');
  const server = new Server(
    { name, version, icons },
    { capabilities: { tools: {}, experimental: { [codexSession]: {} } }, instructions },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map(({ name, description, inputSchema, readOnly, addsOnly, alwaysVisible }) => ({
      name,
      description,
      inputSchema,
      annotations: {
        readOnlyHint: readOnly,
        ...(addsOnly && { destructiveHint: false, openWorldHint: false }),
      },
      // > Claude Code otherwise shows only the name until the model looks the tool up.
      ...(alwaysVisible ? { _meta: { 'anthropic/alwaysLoad': true } } : {}),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const tool = byName.get(params.name);
    if (!tool) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${params.name}`);
    try {
      const folder = sessionFolder(params._meta);
      const input = params.arguments ?? {};
      const takesCheckout = 'checkout' in ((tool.inputSchema.properties as object) ?? {});
      const sent = workspaceIsOwn && takesCheckout ? awayFromHome(input, folder) : input;
      const result = await tool.invoke(sent, {
        workspace: folder ?? workspace,
        signal,
      });
      if (result instanceof ImageAnswer) {
        return {
          content: [
            { type: 'text' as const, text: result.text },
            ...result.images.map(({ data, mimeType }) => ({
              type: 'image' as const,
              data: Buffer.from(data).toString('base64'),
              mimeType,
            })),
          ],
        };
      }
      const text = typeof result === 'string' ? result : JSON.stringify(result);
      return tool.hasFailed?.(result) ? failed(text) : { content: [{ type: 'text', text }] };
    } catch (error) {
      // > These two help the agent correct its call. Other errors can contain credentials.
      if (error instanceof Refusal) return failed(error.message);
      if (error instanceof z.ZodError) return failed(z.prettifyError(error));
      if (!signal.aborted) onUnexpectedError?.(error, tool.name);
      return failed(UNEXPECTED);
    }
  });
  return server;
}
