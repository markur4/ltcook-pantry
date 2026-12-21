/**
 * Lightpanda is a small browser without windows. It reads the pages that plain HTTP cannot, such
 * as those that need JavaScript. Every page gets a container of its own that is gone afterwards,
 * so nothing runs between two pages and no page sees what another one left behind.
 */
import { randomBytes } from 'node:crypto';
import { excerpt, type Place, type Run } from '../place/run.js';
import { engineHome, engines, untilAborted } from './container.js';

/** Lightpanda 1.0.9, for Intel and Arm. */
export const LIGHTPANDA_IMAGE =
  'docker.io/lightpanda/browser@sha256:fcb78f955450b80cf8cdf4fbf8687bfebd8fcc4ace6b887805b1fdd0502e1b3d';

export type Reading = { title: string; markdown: string } | { problem: string };

export interface Lightpanda {
  read(url: string, workspace: string, signal: AbortSignal): Promise<Reading>;
}

export interface LightpandaOptions {
  run: Run;
  platform?: NodeJS.Platform;
  /** Private address ranges that pages may be read from, separated by commas. */
  allowRanges?: string;
  /** How long a page waits for the download of the image, which goes on after that. */
  patienceSeconds?: number;
}

/** What the container may do: a page runs the code of strangers. */
const locked = [
  ...['--cap-drop', 'all', '--security-opt', 'no-new-privileges', '--read-only'],
  ...['--memory', '512m', '--pids-limit', '256'],
  // !! Lightpanda reports its use to its makers unless this is set.
  ...['--env', 'LIGHTPANDA_DISABLE_TELEMETRY=true'],
];
const instead = 'or set PANTRY_CRAWL4AI_URL to a Crawl4AI instance, or to off.';
/** Pages read at once. Others wait, so that several agents together do not fill the memory. */
const AT_ONCE = 4;
/** Below this many characters a page may still be filling itself. */
const SHORT = 500;

type Engine = { place: Place; engine: string };

export function createLightpanda({
  run,
  platform = process.platform,
  allowRanges = '',
  patienceSeconds = 30,
}: LightpandaOptions): Lightpanda {
  const allowed = allowRanges
    .split(',')
    .map((range) => range.trim())
    .filter(Boolean)
    .flatMap((range) => ['--block-cidrs', `-${range}`]);

  // > Pages that arrive during the download wait for the same one.
  let preparing: Promise<Engine | { problem: string }> | undefined;

  async function prepare(workspace: string): Promise<Engine | { problem: string }> {
    const signal = AbortSignal.timeout(30 * 60_000);
    const place = await engineHome(
      { run, platform, title: 'Lightpanda', instead },
      workspace,
      signal,
    );
    if ('problem' in place) return place;
    const where = place.distro ? ` in WSL (${place.distro})` : '';
    for (const engine of engines) {
      const present = await run(place, engine, ['image', 'inspect', LIGHTPANDA_IMAGE], {
        signal,
        timeoutSeconds: 60,
      });
      if (present.code === 127) continue;
      if (present.code === 0) return { place, engine };
      const pulled = await run(place, engine, ['pull', LIGHTPANDA_IMAGE], {
        signal,
        timeoutSeconds: 1_500,
      });
      if (pulled.code === 0) {
        // > Version 0.25.0 read such pages with a container of Crawl4AI, which would run forever.
        const limits = { signal, timeoutSeconds: 60 };
        await run(place, engine, ['rm', '--force', 'pantry-crawl4ai'], limits);
        await run(place, engine, ['rmi', 'localhost/pantry-crawl4ai:0.9.6-1'], limits);
        return { place, engine };
      }
      return {
        problem: `${engine} could not download Lightpanda${where}: ${excerpt(pulled)}\nFix that, ${instead}`,
      };
    }
    return {
      problem: `neither podman nor docker was found${where}. Install one of them, ${instead}`,
    };
  }

  async function prepared(
    workspace: string,
    signal: AbortSignal,
  ): Promise<Engine | { problem: string }> {
    preparing ??= prepare(workspace)
      .catch((error: unknown) => ({
        problem: error instanceof Error ? error.message : String(error),
      }))
      .then((found) => {
        // > A problem may be gone with the next page.
        if ('problem' in found) preparing = undefined;
        return found;
      });
    const patience = AbortSignal.timeout(patienceSeconds * 1000);
    try {
      return await untilAborted(preparing, AbortSignal.any([signal, patience]));
    } catch (error) {
      signal.throwIfAborted();
      if (!patience.aborted) throw error;
      return {
        problem:
          'its image of 60 MB is still being downloaded. Fetch the page again in a minute. Later pages come at once.',
      };
    }
  }

  let reading = 0;
  const waiting: (() => void)[] = [];
  async function inTurn<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    if (reading >= AT_ONCE) await new Promise<void>((begin) => waiting.push(begin));
    else reading++;
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      // > A page that waits takes this turn over, so the count stays.
      const next = waiting.shift();
      if (next) next();
      else reading--;
    }
  }

  async function open(
    { place, engine }: Engine,
    url: string,
    until: 'networkidle' | 'done',
    signal: AbortSignal,
  ): Promise<Reading> {
    const name = `pantry-lightpanda-${randomBytes(4).toString('hex')}`;
    // !! Lightpanda ignores the signal that ends a command, and would go on to its own limit.
    const end = () => {
      const limits = { signal: AbortSignal.timeout(30_000), timeoutSeconds: 20 };
      run(place, engine, ['kill', name], limits).catch(() => {});
    };
    signal.addEventListener('abort', end, { once: true });
    const shown = await run(
      place,
      engine,
      [
        ...['run', '--rm', '--name', name, ...locked, LIGHTPANDA_IMAGE],
        ...['/bin/lightpanda', 'fetch'],
        ...['--json', '--dump', 'markdown', '--dump-max-bytes', '3000000'],
        // > `shell` leaves out menus, headers and footers, unless that would take most of the text.
        ...['js', 'css', 'shell'].flatMap((part) => ['--strip-mode', part]),
        // > With a selector, Lightpanda reads the page itself. Without one, it asks the site for
        // > ready Markdown, which plain HTTP already did.
        ...['--wait-until', until, '--wait-selector', 'body'],
        ...['--wait-ms', '12000', '--terminate-ms', '25000'],
        // > Some sites, such as arxiv.org, refuse the name Lightpanda.
        ...['--user-agent', 'ltcook-pantry', '--log-level', 'fatal'],
        ...['--block-private-networks', ...allowed],
        url,
      ],
      { signal, timeoutSeconds: 45 },
    ).finally(() => signal.removeEventListener('abort', end));
    if (shown.timedOut) return { problem: 'the page did not finish within 45 seconds.' };
    let page: Page;
    try {
      page = JSON.parse(shown.stdout) as Page;
    } catch {
      return { problem: `${engine} could not run it: ${excerpt(shown) || `code ${shown.code}`}` };
    }
    if (page.bot_challenge || page.error === 'BotChallenge')
      return { problem: 'the site lets only people in.' };
    // > Then the content is only Lightpanda's own note about it.
    if (page.http_status === 0)
      return { problem: `it could not open the address (${page.error ?? 'no answer'}).` };
    if (page.http_status >= 400) return { problem: `the site answered HTTP ${page.http_status}.` };
    const markdown = (page.content ?? '').trim();
    if (!markdown) return { problem: 'the page shows no text.' };
    return { title: (page.title ?? '').trim(), markdown };
  }

  return {
    async read(url, workspace, signal) {
      // > The address becomes the last argument of the engine, so only a web address may pass.
      const target = URL.parse(url);
      if (!target || !/^https?:$/.test(target.protocol))
        return { problem: 'the address is not an http or https address.' };
      const engine = await prepared(workspace, signal);
      if ('problem' in engine) return engine;
      return inTurn(signal, async () => {
        const started = Date.now();
        const first = await open(engine, target.href, 'networkidle', signal);
        if ('problem' in first || first.markdown.length >= SHORT) return first;
        if (Date.now() - started > 10_000) return first;
        // > This waits for timers too, and takes up to 12 seconds.
        const second = await open(engine, target.href, 'done', signal);
        if ('problem' in second) return first;
        return second.markdown.length > first.markdown.length ? second : first;
      });
    },
  };
}

/** What `lightpanda fetch --json` prints, as far as the pantry uses it. */
interface Page {
  http_status: number;
  title?: string | null;
  content?: string | null;
  error?: string | null;
  bot_challenge?: string | null;
}
