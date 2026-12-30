/** How each of the pantry's MCP servers starts, on standard input and output. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../../package.json' with { type: 'json' };
import type { Tool } from '../tools/tool.js';
import { logError, workspace } from './hooks.js';
import { createPantryServer } from './server.js';

/**
 * Whether the server was started in the plugin's own folder. Codex does that, and there the folder
 * lies in a clone of the pantry. Without this check, the tools would take that clone for the project.
 */
function startedAtHome(): boolean {
  if (process.env.CLAUDE_PROJECT_DIR) return false;
  const real = (folder: string) => {
    try {
      return realpathSync(folder);
    } catch {
      return folder; // < A folder that cannot be resolved must not stop the server.
    }
  };
  // > The packaged server runs from plugin/server/.
  const home = real(fileURLToPath(new URL('..', import.meta.url)));
  const inside = path.relative(home, real(workspace));
  return !path.isAbsolute(inside) && inside.split(path.sep)[0] !== '..';
}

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
  // > The plugin ships its icon in plugin/assets/.
  const icon = readFileSync(new URL('../assets/icon-128.png', import.meta.url));
  const server = createPantryServer({
    name,
    tools,
    workspace,
    workspaceIsOwn: startedAtHome(),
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
