/**
 * LTCook's contracts for the isolated pi-web-access tools, and the client of the program that
 * runs them. Copied from LTCook. `PROVENANCE.md` lists what the pantry changed.
 */
import { rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

/** Who calls. Every agent gets a program and a store of its own. */
export interface ToolContext {
  agentId: string;
  workspaceRoot: string;
  signal: AbortSignal;
}

export interface WebConfiguration {
  searxngUrl: string;
  /** Without an address, pages are read over HTTP only. */
  crawl4aiUrl?: string;
  crawl4aiToken?: string;
  /** Address ranges that may be read although they are private, separated by commas. */
  allowRanges?: string;
}

/**
 * The settings of pi-web-access, from LTCook's `src/ltcook/config/pi_config.py`. No page address
 * goes to a hosted reading service, and no browser cookie is read.
 */
export function webSearchSettings(config: WebConfiguration) {
  return {
    provider: 'searxng',
    searxngBaseUrl: config.searxngUrl,
    ...(config.crawl4aiUrl && { crawl4aiBaseUrl: config.crawl4aiUrl }),
    // > The package reads the variable itself, so the file holds no secret.
    ...(config.crawl4aiToken && { crawl4aiApiToken: '$CRAWL4AI_API_TOKEN' }),
    webSearch: { allowedProviders: ['searxng'] },
    workflow: 'none',
    fetch: { allowedModes: ['readable', 'raw'], defaultMode: 'readable' },
    fetchRouting: { providers: ['http', 'crawl4ai'], allowRemoteHostedProviders: false },
    // !! Without this, the package names itself a downloader of OpenAI and xAI.
    fetchContent: { userAgent: 'Mozilla/5.0 (compatible; ltcook-pantry)' },
    image: { enabled: false },
    pdf: { enabled: false },
    // > Videos would need a Google login or key. Without them the page itself is read.
    youtube: { enabled: false },
    tools: { sourceCheck: { enabled: false }, curator: { enabled: false } },
    commands: { curator: { enabled: false } },
    ssrf: {
      allowRanges: (config.allowRanges ?? '')
        .split(',')
        .map((range) => range.trim())
        .filter(Boolean),
    },
  };
}

// Web retrieval needs its own configuration and Crawl4AI credential, not the
// runtime bearer, provider-model credentials, or unrelated workspace secrets.
const WEB_PROCESS_KEYS = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'PI_CODING_AGENT_DIR',
  'CRAWL4AI_API_TOKEN',
] as const;

export function webProcessEnvironment(
  prepared: Record<string, string>,
  parent: NodeJS.ProcessEnv,
): Record<string, string> {
  const output: Record<string, string> = {};
  for (const key of WEB_PROCESS_KEYS) {
    const value = prepared[key] ?? parent[key];
    if (value !== undefined) output[key] = value;
  }
  return output;
}
const searchQuery = Type.String({ minLength: 1, maxLength: 2000, pattern: '\\S' });
const MAX_QUERIES = 4;
export const MAX_SEARCH_RESULTS = 20;
export const MAX_SOURCE_URL_LENGTH = 4096;
export const SOURCE_URL_PATTERN = '^[Hh][Tt][Tt][Pp][Ss]?://[^/\\\\?#\\s]';
export const MAX_SOURCE_TITLE_LENGTH = 300;
export const MAX_SOURCE_SNIPPET_LENGTH = 1000;
export const MAX_QUERY_ERROR_LENGTH = 1000;
const MAX_WEB_TEXT_LENGTH = 128000;

const searchSchema = Type.Object(
  {
    query: Type.Optional(searchQuery),
    queries: Type.Optional(
      Type.Array(searchQuery, {
        minItems: 1,
        maxItems: MAX_QUERIES,
      }),
    ),
    numResults: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_SEARCH_RESULTS })),
    includeContent: Type.Optional(
      Type.Boolean({ description: 'Also fetch source pages and return a fetchId when stored.' }),
    ),
    recencyFilter: Type.Optional(
      Type.Union([
        Type.Literal('day'),
        Type.Literal('week'),
        Type.Literal('month'),
        Type.Literal('year'),
      ]),
    ),
    domainFilter: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 20 })),
    language: Type.Optional(Type.String({ minLength: 2, maxLength: 12 })),
    fullText: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, oneOf: [{ required: ['query'] }, { required: ['queries'] }] },
);
const findTerm = Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' });
const findText = Type.Union([findTerm, Type.Array(findTerm, { minItems: 1, maxItems: 10 })], {
  description: 'Find passages containing these terms or phrases.',
});
const findMode = Type.Union([
  Type.Literal('exact'),
  Type.Literal('case-insensitive'),
  Type.Literal('fuzzy'),
]);

const fetchSchema = Type.Object(
  {
    url: Type.Optional(Type.String({ minLength: 1 })),
    urls: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 5 })),
    mode: Type.Optional(Type.Union([Type.Literal('readable'), Type.Literal('raw')])),
    findText: Type.Optional(findText),
    findMode: Type.Optional(findMode),
    fullText: Type.Optional(Type.Boolean()),
    /** Asks the browser at once. Only together with `fullText`. */
    rendered: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, oneOf: [{ required: ['url'] }, { required: ['urls'] }] },
);
const contentSchema = Type.Object(
  {
    responseId: Type.String({ minLength: 1 }),
    query: Type.Optional(Type.String()),
    queryIndex: Type.Optional(Type.Integer({ minimum: 0 })),
    url: Type.Optional(Type.String()),
    urlIndex: Type.Optional(Type.Integer({ minimum: 0 })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
    findText: Type.Optional(findText),
    findMode: Type.Optional(findMode),
  },
  { additionalProperties: false },
);
const responseId = Type.String({ minLength: 1, maxLength: 128 });
const content = Type.String({ maxLength: MAX_WEB_TEXT_LENGTH });
const searchSource = Type.Object(
  {
    title: Type.String({ maxLength: MAX_SOURCE_TITLE_LENGTH }),
    url: Type.String({
      maxLength: MAX_SOURCE_URL_LENGTH,
      pattern: SOURCE_URL_PATTERN,
    }),
    snippet: Type.String({ maxLength: MAX_SOURCE_SNIPPET_LENGTH }),
  },
  { additionalProperties: false },
);
export const MAX_ENGINE_ISSUES = 20;
export const MAX_ENGINE_NAME_LENGTH = 80;
const engineIssues = Type.Optional(
  Type.Array(
    Type.Object(
      {
        engine: Type.String({ minLength: 1, maxLength: MAX_ENGINE_NAME_LENGTH }),
        reason: Type.Union([
          Type.Literal('blocked'),
          Type.Literal('rate_limited'),
          Type.Literal('timeout'),
          Type.Literal('unavailable'),
          Type.Literal('invalid_links'),
        ]),
      },
      { additionalProperties: false },
    ),
    { maxItems: MAX_ENGINE_ISSUES },
  ),
);
const queryError = Type.String({ minLength: 1, maxLength: MAX_QUERY_ERROR_LENGTH });
const queryResult = Type.Union([
  Type.Object(
    {
      query: searchQuery,
      sources: Type.Array(searchSource, { maxItems: MAX_SEARCH_RESULTS }),
      answer: Type.Optional(Type.String({ maxLength: MAX_SOURCE_SNIPPET_LENGTH })),
      engineIssues,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { query: searchQuery, error: queryError, engineIssues },
    { additionalProperties: false },
  ),
]);

export const MAX_PASSAGE_TEXT_LENGTH = 12000;
const passage = Type.Union([
  Type.Object(
    {
      url: Type.String(),
      title: Type.String({ maxLength: MAX_SOURCE_TITLE_LENGTH }),
      content: Type.String({ maxLength: MAX_PASSAGE_TEXT_LENGTH }),
      matchCount: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object({ url: Type.String(), error: queryError }, { additionalProperties: false }),
]);

/** A page with all of its text, which `fullText` asks for. The pantry stores it itself. */
const webPage = Type.Object(
  {
    url: Type.String(),
    title: Type.String(),
    content: Type.String(),
    status: Type.Optional(Type.Integer()),
    error: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type WebPage = Static<typeof webPage>;

export const webDefinitions = [
  {
    name: 'ltcook_web_search',
    description:
      'Search the web through LTCook SearXNG. Returns sources, snippets, and any engine issues per query. Use ltcook_web_fetch with a source URL and findText to locate a passage.',
    inputSchema: searchSchema,
    outputSchema: Type.Object(
      {
        content,
        responseId,
        fetchId: Type.Optional(responseId),
        queries: Type.Array(queryResult, { minItems: 1, maxItems: MAX_QUERIES }),
        pages: Type.Optional(Type.Array(webPage)),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: 'ltcook_web_fetch',
    description:
      'Read pages through LTCook HTTP or Crawl4AI. Add findText to return matching passages and their URLs in the same call. Use the responseId with ltcook_web_content to continue reading.',
    inputSchema: fetchSchema,
    outputSchema: Type.Object(
      {
        content,
        responseId: Type.Optional(responseId),
        passages: Type.Optional(Type.Array(passage, { maxItems: 5 })),
        pages: Type.Optional(Type.Array(webPage, { maxItems: 5 })),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: 'ltcook_web_content',
    description:
      'Read stored web results by responseId. Select a query with queryIndex or a page with urlIndex. Use findText to locate terms or quotes, or offset and limit to continue reading.',
    inputSchema: contentSchema,
    outputSchema: Type.Object({ content }, { additionalProperties: false }),
  },
] as const;

type WebToolName = (typeof webDefinitions)[number]['name'];
export type WebToolOutput<Name extends WebToolName = WebToolName> = Static<
  Extract<(typeof webDefinitions)[number], { name: Name }>['outputSchema']
>;
export type QueryResult = Static<typeof queryResult>;

/** Where a SearXNG on this computer says that it is ready. It may still be starting. */
function localSearxngHealthUrl({ searxngUrl }: WebConfiguration): URL | undefined {
  const url = URL.parse(searxngUrl);
  if (url?.protocol === 'http:' && url.hostname === '127.0.0.1' && url.href === `${url.origin}/`)
    return new URL('/healthz', url);
}
async function waitForSearxng(url: URL, signal: AbortSignal): Promise<void> {
  const deadline = AbortSignal.timeout(10000);
  const waiting = AbortSignal.any([signal, deadline]);
  try {
    for (;;) {
      const probeSignal = AbortSignal.any([waiting, AbortSignal.timeout(1000)]) as NonNullable<
        RequestInit['signal']
      >;
      const response = await fetch(url, {
        redirect: 'error',
        signal: probeSignal,
      }).catch(() => undefined);
      await response?.body?.cancel();
      waiting.throwIfAborted();
      if (response?.ok) return;
      await delay(200, undefined, { signal: waiting });
    }
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new Error('Local SearXNG did not become ready within 10 seconds.');
    throw error;
  }
}

/** A page held the program up or ended it, so every call that waited for it has no answer. */
export class WebProgramLost extends Error {
  /** Whether other calls waited too, so that the page can be one of theirs. */
  constructor(readonly shared: boolean) {
    super('The web program stopped answering.');
  }
}

/** A program that does not answer for this long is ended. The slowest page measured took 15 s. */
const PATIENCE_MS = 30_000;

type WebClient = { client: Client; searxngHealthUrl?: URL; kill(): void };
type Connection = {
  workspace: string;
  controller: AbortController;
  pending: Promise<WebClient>;
  /** How many calls wait, and how many waited when the program was lost. */
  calls: number;
  lost?: number;
};
export class WebToolService {
  private readonly agents = new Map<string, Connection>();
  private closing = false;
  constructor(
    private readonly launcher: { command: string; entrypoint: string },
    private readonly configuration: () => WebConfiguration,
    private readonly environment: NodeJS.ProcessEnv = process.env,
    private readonly patienceMs = PATIENCE_MS,
  ) {}

  private async connect(signal: AbortSignal): Promise<WebClient> {
    const config = this.configuration();
    const home = await mkdtemp(path.join(tmpdir(), 'pantry-web-'));
    let pid: number | null = null;
    const kill = () => {
      try {
        // > It is busy, so it would not notice a request to end.
        if (pid) process.kill(pid, 'SIGKILL');
      } catch {
        // > It has ended already.
      }
    };
    const remove = () => {
      process.off('exit', remove);
      // > Only when the server exits before the program: a program that is held up would run on.
      kill();
      try {
        rmSync(home, { recursive: true, force: true });
      } catch {
        // > Windows keeps a folder that a program still uses. The system's cleanup takes it.
      }
    };
    process.on('exit', remove);
    await writeFile(path.join(home, 'web-search.json'), JSON.stringify(webSearchSettings(config)));
    const env = {
      PI_CODING_AGENT_DIR: home,
      // > Copies of GitHub repositories go there too, so they disappear with the program.
      ...{ TMPDIR: home, TEMP: home, TMP: home },
      ...(config.crawl4aiToken && { CRAWL4AI_API_TOKEN: config.crawl4aiToken }),
    };
    const transport = new StdioClientTransport({
      command: this.launcher.command,
      args: [this.launcher.entrypoint],
      env: webProcessEnvironment(env, this.environment),
      stderr: 'inherit',
    });
    const client = new Client({ name: 'ltcook-web', version: '1.0.0' });
    try {
      await client.connect(transport, { signal, timeout: 15000 });
      ({ pid } = transport);
      const closed = transport.onclose;
      transport.onclose = () => {
        // > Another process can get the number of one that has ended.
        pid = null;
        closed?.();
        remove();
      };
      return { client, searxngHealthUrl: localSearxngHealthUrl(config), kill };
    } catch (error) {
      await transport.close().catch(() => undefined);
      remove();
      throw error;
    }
  }
  private async connection(context: ToolContext): Promise<Connection> {
    const workspace = path.resolve(context.workspaceRoot);
    const { agentId } = context;
    let existing = this.agents.get(agentId);
    if (existing && existing.workspace !== workspace) {
      await this.disposeAgent(agentId);
      existing = this.agents.get(agentId);
      if (existing && existing.workspace !== workspace)
        throw new Error('The authorized web workspace changed.');
    }
    if (this.closing) throw new Error('Web tools are stopping.');
    if (!existing) {
      const controller = new AbortController();
      const pending = this.connect(controller.signal);
      const current: Connection = { workspace, controller, pending, calls: 0 };
      this.agents.set(agentId, current);
      const forget = () => {
        if (this.agents.get(agentId) === current) this.agents.delete(agentId);
      };
      void pending.then(({ client }) => {
        client.onclose = forget;
      }, forget);
      existing = current;
    }
    return existing;
  }

  /**
   * Waits for a call, and ends the program when it stops answering, because a page can hold it up
   * for good. After a call without an answer, such as one whose caller gave up, the program is
   * asked once more, so that it does not run on and hold up the next call.
   */
  private async watched<T>(
    agentId: string,
    session: Connection,
    { client, kill }: WebClient,
    work: Promise<T>,
  ): Promise<T> {
    const settled = new AbortController();
    let answered = false;
    const watch = async () => {
      do {
        await delay(Math.min(5_000, this.patienceMs), undefined, { signal: settled.signal }).catch(
          () => {},
        );
        if (answered) return;
        await client.ping({ timeout: this.patienceMs });
      } while (!settled.signal.aborted);
    };
    session.calls++;
    void watch().then(
      () => session.calls--,
      () => {
        // > The next call starts a new program.
        if (this.agents.get(agentId) === session) this.agents.delete(agentId);
        kill();
      },
    );
    try {
      const answer = await work;
      answered = true;
      return answer;
    } catch (error) {
      const ended = error instanceof McpError && error.code === ErrorCode.ConnectionClosed;
      // > `disposeAgent` aborts the controller, so then the program was ended on purpose.
      if (ended && !session.controller.signal.aborted)
        throw new WebProgramLost((session.lost ??= session.calls) > 1);
      throw error;
    } finally {
      settled.abort();
    }
  }

  async call<Name extends WebToolName>(
    context: ToolContext,
    name: Name,
    args: Record<string, unknown>,
  ): Promise<WebToolOutput<Name>> {
    const definition = webDefinitions.find((tool) => tool.name === name);
    if (!definition) throw new Error('Unknown web tool.');
    const { signal } = context;
    signal.throwIfAborted();
    const session = await this.connection(context);
    const connected = await session.pending;
    const { client, searxngHealthUrl } = connected;
    if (name === 'ltcook_web_search' && searxngHealthUrl)
      await waitForSearxng(searxngHealthUrl, signal);
    signal.throwIfAborted();
    // > Another page ended the program while this call waited for SearXNG.
    if (!client.transport && !session.controller.signal.aborted) throw new WebProgramLost(true);
    const result = await this.watched(
      context.agentId,
      session,
      connected,
      client.callTool({ name, arguments: args }, undefined, { signal, timeout: 120000 }),
    );
    const content = (Array.isArray(result.content) ? result.content : [])
      .flatMap((item: unknown) =>
        item &&
        typeof item === 'object' &&
        'type' in item &&
        item.type === 'text' &&
        'text' in item &&
        typeof item.text === 'string'
          ? [item.text]
          : [],
      )
      .join('\n');
    const bounded = boundWebText(content);
    if (result.isError) throw new Error(bounded || 'Web request failed.');
    const { structuredContent } = result;
    if (
      structuredContent !== undefined &&
      (structuredContent === null ||
        typeof structuredContent !== 'object' ||
        Array.isArray(structuredContent))
    )
      throw new Error('Web tool returned an invalid result.');
    const output = { ...structuredContent, content: bounded };
    if (!Value.Check(definition.outputSchema, output))
      throw new Error('Web tool returned an invalid result.');
    return output as WebToolOutput<Name>;
  }
  async disposeAgent(agentId: string): Promise<void> {
    const session = this.agents.get(agentId);
    if (!session) return;
    this.agents.delete(agentId);
    session.controller.abort();
    const connection = await session.pending.catch(() => undefined);
    await connection?.client.close();
  }
  async close(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.agents.keys()].map((id) => this.disposeAgent(id)));
  }
}

function boundWebText(text: string): string {
  if (text.length <= MAX_WEB_TEXT_LENGTH) return text;
  const suffix = '\n[Truncated.] Use ltcook_web_content with the stored responseId to read more.';
  return text.slice(0, MAX_WEB_TEXT_LENGTH - suffix.length) + suffix;
}
