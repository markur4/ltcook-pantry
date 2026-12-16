/**
 * Asks LTCook's web program for sources and pages. The program reads a page over plain HTTP, and
 * sends it to the browser when that gives too little.
 */
import { CRAWL4AI_VARIABLE, type Browser } from './browser.js';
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

/** `readable` is the main text, `raw` what the server sent, `rendered` the text in a browser. */
export type ReadMode = 'readable' | 'raw' | 'rendered';

/** A page, and why it has no text or not all of it, as sentences for the agent. */
export type ReadPage = WebPage & { problem?: string };

export interface WebReader {
  search(
    searxngUrl: string,
    options: SearchOptions,
    workspace: string,
    signal: AbortSignal,
  ): Promise<{ queries: QueryResult[]; pages: ReadPage[] }>;
  read(urls: string[], mode: ReadMode, workspace: string, signal: AbortSignal): Promise<ReadPage[]>;
  close(): Promise<void>;
}

export interface ReaderOptions {
  /** The program that `bun run build` makes of `ltcook/web-mcp.mjs`, and the Node.js to run it. */
  launcher: { command: string; entrypoint: string };
  /** Undefined when the user turned the browser off. */
  browser: Browser | undefined;
  /** Private address ranges that pages may be read from. */
  allowRanges?: string;
  environment?: NodeJS.ProcessEnv;
}

export function createWebReader({
  launcher,
  browser,
  allowRanges,
  environment = process.env,
}: ReaderOptions): WebReader {
  let searxngUrl = '';
  let browserAddress: { url: string; token?: string } | undefined;
  const configuration = (): WebConfiguration => ({
    searxngUrl,
    crawl4aiUrl: browserAddress?.url,
    crawl4aiToken: browserAddress?.token,
    allowRanges,
  });
  const explained = (page: WebPage): ReadPage => {
    const problem = problemOf(page, browser?.name);
    return problem ? { ...page, problem } : page;
  };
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
    // > Without its address, plain HTTP and the search still work.
    browserAddress = await browser?.address(workspace).catch(() => undefined);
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
      return { queries: answer.queries, pages: (answer.pages ?? []).map(explained) };
    },
    async read(urls, mode, workspace, signal) {
      if (mode === 'rendered' && !browser)
        return urls.map((url) => ({
          ...{ url, title: '', content: '' },
          problem: `${url} was not read: ${CRAWL4AI_VARIABLE} turns the browser off.`,
        }));
      const pages: WebPage[] = [];
      for (let at = 0; at < urls.length; at += 5) {
        const group = urls.slice(at, at + 5);
        const answer = await call(workspace, signal, (context) =>
          service.call(context, 'ltcook_web_fetch', {
            ...{ urls: group, fullText: true },
            ...(mode === 'rendered' ? { rendered: true } : { mode }),
          }),
        );
        pages.push(...(answer.pages ?? []));
      }
      return pages.map(explained);
    },
    async close() {
      browser?.close();
      await service.close();
    },
  };
}

/** How pi-web-access begins what it says about the browser, which it knows as Crawl4AI. */
const BROWSER_FAILED = /^Crawl4AI (?:fallback failed: (?:Crawl4AI md )?|md )(?:unsuccessful: )?/;

function problemOf({ url, status, error }: WebPage, browser = 'The browser'): string | undefined {
  if (!error && !(status && status >= 400)) return undefined;
  const lines = (error ?? '').split('\n');
  const first = lines[0]!;
  // > The package ends this sentence with advice on settings that the pantry does not have.
  if (/^Blocked internal/.test(first))
    return `${url} is a private address, which web_fetch does not read. PANTRY_WEB_ALLOW_RANGES can allow it, for example with 127.0.0.0/8.`;
  const type = /^PDF extraction is disabled/.test(first)
    ? 'application/pdf'
    : /^Image fetching is disabled/.test(first)
      ? 'an image'
      : /^Unsupported content type: (.+)$/.exec(first)?.[1];
  if (type) return `${url} is ${type}, which web_fetch cannot read. It reads HTML and text.`;
  const refused = lines.find((line) => BROWSER_FAILED.test(line))?.replace(BROWSER_FAILED, '');
  // > In the mode `rendered`, only the browser was asked.
  if (refused !== undefined && BROWSER_FAILED.test(first))
    return `${url} could not be read. ${browser}: ${refused}`;
  const after = refused === undefined ? '' : ` ${browser} did not read it either: ${refused}`;
  if (status && [401, 403, 429].includes(status))
    return `${url} answered HTTP ${status}. The site refuses automated reads: take another source from the search.${after}`;
  if (status && status >= 400) return `${url} answered HTTP ${status}.${after}`;
  return `${url} could not be read: ${first}${/[.!?]$/.test(first) ? '' : '.'}${after}`;
}
