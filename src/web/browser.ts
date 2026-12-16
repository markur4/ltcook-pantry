/**
 * The browser behind `web_fetch`: Lightpanda, or a Crawl4AI of the user's own. LTCook's web
 * program knows how to ask Crawl4AI. So Lightpanda answers it in the same way, on an address that
 * only this computer reaches and only with a token, and the program needs no change.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Lightpanda } from './lightpanda.js';

/** Names the user's own Crawl4AI, or turns the browser off with `off`. */
export const CRAWL4AI_VARIABLE = 'PANTRY_CRAWL4AI_URL';

export interface Browser {
  name: 'Lightpanda' | 'Crawl4AI';
  /** Where the web program sends pages, and the token it needs there. */
  address(workspace: string): Promise<{ url: string; token?: string }>;
  close(): void;
}

/** Undefined when the user turned the browser off. */
export function createBrowser(
  lightpanda: Lightpanda,
  environment: NodeJS.ProcessEnv = process.env,
): Browser | undefined {
  const configured = environment[CRAWL4AI_VARIABLE]?.trim().replace(/\/+$/, '');
  if (configured?.toLowerCase() === 'off') return undefined;
  if (configured)
    return {
      name: 'Crawl4AI',
      address: async () => ({ url: configured, token: environment.CRAWL4AI_API_TOKEN }),
      close() {},
    };

  const token = randomBytes(24).toString('hex');
  // > It only says where to look for podman on Windows, so the latest one will do.
  let workspace = '';
  let server: Server | undefined;
  let listening: Promise<string> | undefined;

  async function answer(request: IncomingMessage, signal: AbortSignal): Promise<[number, object]> {
    if (request.headers.authorization !== `Bearer ${token}`) return [401, { error: 'No token.' }];
    if (request.method !== 'POST' || request.url !== '/md') return [404, { error: 'Not here.' }];
    let text = '';
    for await (const part of request.setEncoding('utf8')) text += part;
    const { url } = JSON.parse(text) as { url: string };
    const page = await lightpanda.read(url, workspace, signal);
    if ('problem' in page)
      return [200, { success: false, error: page.problem.replace(/\s+/g, ' ') }];
    // > The program takes the title from the first heading.
    const headed = /^[ \t]*#[ \t]+\S/m.test(page.markdown) || !page.title;
    const markdown = headed ? page.markdown : `# ${page.title}\n\n${page.markdown}`;
    return [200, { success: true, markdown }];
  }

  function listen(): Promise<string> {
    return new Promise((resolve, reject) => {
      server = createServer((request, response) => {
        // > A caller that gives up ends the container too.
        const gone = new AbortController();
        response.on('close', () => gone.abort());
        void answer(request, gone.signal)
          .catch((error: unknown): [number, object] => [
            200,
            { success: false, error: error instanceof Error ? error.message : String(error) },
          ])
          .then(([status, body]) => {
            if (response.destroyed) return;
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(body));
          });
      });
      // > An error after the start, such as a failed accept, must not end the pantry's server.
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () =>
        resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`),
      );
      server.unref(); // < It must not keep the pantry's server alive.
    });
  }

  return {
    name: 'Lightpanda',
    async address(from) {
      workspace = from;
      listening ??= listen();
      return { url: await listening, token };
    },
    close() {
      server?.close();
      server?.closeAllConnections();
      listening = undefined;
    },
  };
}
