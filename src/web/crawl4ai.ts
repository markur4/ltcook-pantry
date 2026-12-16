/**
 * Crawl4AI reads the pages that plain HTTP cannot, such as those that need JavaScript. It runs in
 * a container of the pantry's own, from an image less than a quarter as large as the official one. The first
 * page that needs it builds the image and starts the container.
 */
import { randomBytes } from 'node:crypto';
import type { Run } from '../place/run.js';
import { createLocalService } from './container.js';
import containerfile from './crawl4ai.Containerfile' with { type: 'text' };

/** Raise the last number with every change to the Containerfile, so that computers build it anew
 * and replace their container. */
export const CRAWL4AI_IMAGE = 'localhost/pantry-crawl4ai:0.9.6-1';
export const CRAWL4AI_CONTAINER = 'pantry-crawl4ai';
/** Not LTCook's 11235, so that both can run. */
export const CRAWL4AI_PORT = 11_236;
/** Names a Crawl4AI instance, or turns Crawl4AI off with `off`. The pantry then starts nothing. */
export const CRAWL4AI_VARIABLE = 'PANTRY_CRAWL4AI_URL';

export interface Crawl4ai {
  /** The address that pages are sent to. Nothing needs to answer there yet. */
  url: string;
  /** Set for an instance that the user named. */
  token?: string;
  /** Starts the pantry's own container, or says why it cannot. */
  start?(
    workspace: string,
    signal: AbortSignal,
  ): Promise<{ token: string | undefined } | { problem: string }>;
}

export interface Crawl4aiOptions {
  run: Run;
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  waitSeconds?: number;
  /** How long a page waits for the container. Building the image goes on after that. */
  patienceSeconds?: number;
  /** Where the container answers. Tests name a stand-in. */
  local?: string;
}

/** Undefined when the user turned Crawl4AI off. */
export function createCrawl4ai({
  run,
  environment = process.env,
  platform = process.platform,
  waitSeconds = 90,
  patienceSeconds = 50,
  local = `http://127.0.0.1:${CRAWL4AI_PORT}`,
}: Crawl4aiOptions): Crawl4ai | undefined {
  const configured = environment[CRAWL4AI_VARIABLE]?.trim().replace(/\/+$/, '');
  if (configured?.toLowerCase() === 'off') return undefined;
  if (configured) return { url: configured, token: environment.CRAWL4AI_API_TOKEN };

  const service = createLocalService({
    ...{ run, platform, local, waitSeconds, containerfile },
    title: 'Crawl4AI',
    container: CRAWL4AI_CONTAINER,
    image: CRAWL4AI_IMAGE,
    health: '/health',
    options: () => {
      // !! Without a token, Crawl4AI answers only inside its container.
      const token = randomBytes(24).toString('hex');
      return [
        ...['--publish', `127.0.0.1:${CRAWL4AI_PORT}:11235`],
        ...['--env', `CRAWL4AI_API_TOKEN=${token}`, '--env', `SECRET_KEY=${token}`],
      ];
    },
    instead: `or set ${CRAWL4AI_VARIABLE} to a Crawl4AI instance, or to off.`,
  });

  return {
    url: local,
    async start(workspace, signal) {
      const patience = AbortSignal.timeout(patienceSeconds * 1000);
      let address;
      try {
        address = await service.address(workspace, AbortSignal.any([signal, patience]));
      } catch (error) {
        signal.throwIfAborted();
        if (!patience.aborted) throw error;
        return {
          problem:
            'Crawl4AI, which can read such pages, is still being prepared. The first time builds ' +
            'its image, which takes a few minutes. Fetch the page again then.',
        };
      }
      if ('problem' in address) return address;
      // > A container outlives the server, so its token is read from it and kept nowhere else.
      return { token: await service.variable('CRAWL4AI_API_TOKEN', workspace, signal) };
    },
  };
}
