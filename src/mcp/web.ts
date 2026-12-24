/** The entry point of the `pantry-web` server: the web tools and the public code tools. */
import { fileURLToPath } from 'node:url';
import { createRun } from '../place/run.js';
import { createBrowser } from '../web/browser.js';
import { createLightpanda } from '../web/lightpanda.js';
import { createWebStore } from '../web/pages.js';
import { createPublicCodeTools } from '../web/public-code/tools.js';
import { createWebReader } from '../web/reader.js';
import { createSearxng, webAvailable } from '../web/searxng.js';
import { createWebTools } from '../web/tools.js';
import { webInstructions } from './instructions.js';
import { serve } from './serve.js';

const run = createRun();

await serve({
  name: 'pantry-web',
  // > Without an address or a container engine, the web tools would fail in every session.
  tools: webAvailable() ? webTools() : [],
  instructions: webInstructions,
});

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
