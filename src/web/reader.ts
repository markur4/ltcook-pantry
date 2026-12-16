/**
 * Asks LTCook's web program for sources and pages. It starts Crawl4AI once a page needs it, and
 * asks for that page again.
 */
import type { Crawl4ai } from './crawl4ai.js';
import {
  WebToolService,
  type QueryResult,
  type WebConfiguration,
  type WebPage,
} from './ltcook/web.js';

export interface SearchOptions {
  queries: string[];
  language: string;
  numResults: number;
  recencyFilter?: 'day' | 'week' | 'month' | 'year';
  domainFilter?: string[];
  includeContent?: boolean;
}

export interface WebReader {
  search(
    searxngUrl: string,
    options: SearchOptions,
    workspace: string,
    signal: AbortSignal,
  ): Promise<{ queries: QueryResult[]; pages: WebPage[] }>;
  read(
    urls: string[],
    mode: 'readable' | 'raw',
    workspace: string,
    signal: AbortSignal,
  ): Promise<WebPage[]>;
  close(): Promise<void>;
}

export interface ReaderOptions {
  /** The program that `bun run build` makes of `ltcook/web-mcp.mjs`, and the Node.js to run it. */
  launcher: { command: string; entrypoint: string };
  crawl4ai: Crawl4ai | undefined;
  /** Private address ranges that pages may be read from. */
  allowRanges?: string;
  environment?: NodeJS.ProcessEnv;
}

/** How pi-web-access begins its line about Crawl4AI. It asked only because plain HTTP failed. */
const CRAWL4AI_FAILED = 'Crawl4AI fallback failed: ';

export function createWebReader({
  launcher,
  crawl4ai,
  allowRanges,
  environment = process.env,
}: ReaderOptions): WebReader {
  let searxngUrl = '';
  let token = crawl4ai?.token;
  const configuration = (): WebConfiguration => ({
    searxngUrl,
    crawl4aiUrl: crawl4ai?.url,
    crawl4aiToken: token,
    allowRanges,
  });
  const service = new WebToolService(launcher, configuration, environment);

  // > A program reads its settings once. New settings get a new program under the next number,
  // > and the old one ends when its last call has returned.
  let generation = 0;
  const running = new Map<string, number>();
  async function call<T>(
    workspace: string,
    signal: AbortSignal,
    work: (context: { agentId: string; workspaceRoot: string; signal: AbortSignal }) => Promise<T>,
  ): Promise<T> {
    const agentId = String(generation);
    running.set(agentId, (running.get(agentId) ?? 0) + 1);
    try {
      return await work({ agentId, workspaceRoot: workspace, signal });
    } finally {
      const left = running.get(agentId)! - 1;
      running.set(agentId, left);
      if (left === 0 && agentId !== String(generation)) {
        running.delete(agentId);
        void service.disposeAgent(agentId).catch(() => {});
      }
    }
  }
  function renew(): void {
    const old = String(generation++);
    if (!running.get(old)) void service.disposeAgent(old).catch(() => {});
  }

  async function fetchPages(
    urls: string[],
    mode: 'readable' | 'raw',
    workspace: string,
    signal: AbortSignal,
  ): Promise<WebPage[]> {
    const groups: string[][] = [];
    for (let at = 0; at < urls.length; at += 5) groups.push(urls.slice(at, at + 5));
    const pages: WebPage[] = [];
    for (const group of groups) {
      const answer = await call(workspace, signal, (context) =>
        service.call(context, 'ltcook_web_fetch', { urls: group, mode, fullText: true }),
      );
      pages.push(...(answer.pages ?? []));
    }
    return pages;
  }

  /** Reads the pages that plain HTTP could not read again, once Crawl4AI runs. */
  async function withCrawl4ai(
    pages: WebPage[],
    mode: 'readable' | 'raw',
    workspace: string,
    signal: AbortSignal,
  ): Promise<WebPage[]> {
    const waiting = pages.filter((page) => page.error?.includes(CRAWL4AI_FAILED));
    // > An answer from Crawl4AI, such as a page that blocks robots, is final.
    const unreachable = waiting.filter(
      (page) => !/Crawl4AI md (?!error (?:401|503))/.test(page.error!),
    );
    if (unreachable.length === 0 || !crawl4ai?.start) return pages;
    const started = await crawl4ai.start(workspace, signal);
    if ('problem' in started)
      return pages.map((page) =>
        unreachable.includes(page)
          ? { ...page, error: `${firstLine(page.error!)}\n${CRAWL4AI_FAILED}${started.problem}` }
          : page,
      );
    if (started.token !== token) {
      token = started.token;
      renew();
    }
    const again = await fetchPages(
      unreachable.map((page) => page.url),
      mode,
      workspace,
      signal,
    );
    return pages.map((page) => again[unreachable.indexOf(page)] ?? page);
  }

  return {
    async search(url, { includeContent, ...options }, workspace, signal) {
      if (url !== searxngUrl) {
        searxngUrl = url;
        renew();
      }
      const answer = await call(workspace, signal, (context) =>
        service.call(context, 'ltcook_web_search', {
          ...options,
          includeContent: includeContent ?? false,
          fullText: true,
        }),
      );
      const pages = await withCrawl4ai(answer.pages ?? [], 'readable', workspace, signal);
      return { queries: answer.queries, pages };
    },
    async read(urls, mode, workspace, signal) {
      const pages = await fetchPages(urls, mode, workspace, signal);
      return withCrawl4ai(pages, mode, workspace, signal);
    },
    close: () => service.close(),
  };
}

const firstLine = (text: string) => text.split('\n', 1)[0]!;

/** Why a page has no text, or not all of it, as one sentence or two for the agent. */
export function problemOf({ url, status, error }: WebPage): string | undefined {
  if (!error && !(status && status >= 400)) return undefined;
  const first = firstLine(error ?? '');
  // > The package ends this sentence with advice on settings that the pantry does not have.
  if (/^Blocked internal/.test(first))
    return `${url} is a private address, which web_fetch does not read. PANTRY_WEB_ALLOW_RANGES can allow it, for example with 127.0.0.0/8.`;
  const type = /^PDF extraction is disabled/.test(first)
    ? 'application/pdf'
    : /^Image fetching is disabled/.test(first)
      ? 'an image'
      : /^Unsupported content type: (.+)$/.exec(first)?.[1];
  if (type) return `${url} is ${type}, which web_fetch cannot read. It reads HTML and text.`;
  const crawl4ai = error
    ?.split('\n')
    .find((line) => line.startsWith(CRAWL4AI_FAILED))
    ?.slice(CRAWL4AI_FAILED.length);
  const after = crawl4ai ? ` Crawl4AI did not read it either: ${crawl4ai}` : '';
  if (status && [401, 403, 429].includes(status))
    return `${url} answered HTTP ${status}. The site refuses automated reads: take another source from the search.${after}`;
  if (status && status >= 400) return `${url} answered HTTP ${status}.${after}`;
  return `${url} could not be read: ${first}${/[.!?]$/.test(first) ? '' : '.'}${after}`;
}
