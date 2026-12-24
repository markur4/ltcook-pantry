/** How each of the pantry's MCP servers starts, on standard input and output. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import manifest from '../../package.json' with { type: 'json' };
import type { Tool } from '../tools/tool.js';
import { logError, workspace } from './hooks.js';
import { createPantryServer } from './server.js';

export async function serve({
  name,
  tools,
  instructions,
}: {
  /** The server's name, which is also its key in the plugin's MCP files. */
  name: string;
  /** None where what they need is missing. The server still starts. */
  tools: readonly Tool[];
  instructions: string;
}): Promise<void> {
  // > The packaged server runs from plugin/server/, and the plugin ships its icon in plugin/assets/.
  const icon = readFileSync(new URL('../assets/icon-128.png', import.meta.url));
  const server = createPantryServer({
    name,
    tools,
    workspace,
    version: manifest.version,
    icons: [
      {
        src: `data:image/png;base64,${icon.toString('base64')}`,
        mimeType: 'image/png',
        sizes: ['128x128'],
      },
    ],
    // > Without tools, the text would name what the server does not offer.
    instructions: tools.length > 0 ? instructions : undefined,
    onUnexpectedError: logError,
  });
  await server.connect(new StdioServerTransport());
}
