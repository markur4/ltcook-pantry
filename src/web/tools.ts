/** The `web_search`, `web_fetch`, `web_content` and `web_verify` tools. */
import * as z from 'zod';
import { Refusal, type Tool } from '../tools/tool.js';
import type { QueryResult, WebPage } from './ltcook/web.js';
import { createWebStore, findIn, KEPT, PAGE, pageOf, type Stored, type WebStore } from './pages.js';
import type { WebReader } from './reader.js';
import { ADDRESS_VARIABLE, type Searxng } from './searxng.js';
import { formatChecks, MIN_WORDS } from './verify.js';

const term = z.string().trim().min(1).max(500);
const find = z
  .union([term, z.array(term).min(1).max(10)])
  .describe(
    'Text to find, or up to ten texts. Returns each line that holds one, with two lines around ' +
      'it and the position where the excerpt starts.',
  );
const findMode = z
  .enum(['case-insensitive', 'exact', 'fuzzy'])
  .describe(
    'How `find` compares. `exact` heeds case. `fuzzy` forgives accents and typing errors. ' +
      'Defaults to case-insensitive.',
  );

const searchInput = z.strictObject({
  queries: z
    .array(z.string().trim().min(1).max(2_000))
    .min(1)
    .max(4)
    .describe('One to four search queries. They run at the same time.'),
  language: z
    .string()
    .regex(/^(?:all|[a-z]{2,3}(?:-[A-Za-z]{2})?)$/)
    .optional()
    .describe('The language of the results, such as en, de or en-US, or all. Defaults to en.'),
  results: z.number().int().min(1).max(20).optional().describe('Sources per query. Defaults to 8.'),
  recencyFilter: z
    .enum(['day', 'week', 'month', 'year'])
    .optional()
    .describe('Only results of the last day, week, month or year.'),
  domainFilter: z
    .array(z.string().trim().min(1))
    .min(1)
    .max(20)
    .optional()
    .describe('Only results from these domains, such as nodejs.org. A leading - leaves one out.'),
  includeContent: z
    .boolean()
    .optional()
    .describe('Also reads every source and stores it as a page, for web_content and web_verify.'),
});

const fetchInput = z
  .strictObject({
    url: z.string().min(1).optional().describe('The http or https address of the page.'),
    urls: z
      .array(z.string().min(1))
      .min(1)
      .max(5)
      .optional()
      .describe('Up to five addresses, in place of `url`.'),
    mode: z
      .enum(['readable', 'raw', 'rendered'])
      .optional()
      .describe(
        'Defaults to readable, the main text. `rendered` reads the page in a browser at once: ' +
          'use it when the text misses what the page should hold. `raw` returns what the server ' +
          'sent, such as HTML.',
      ),
    find: find.optional(),
    findMode: findMode.optional(),
  })
  .refine(({ url, urls }) => (url === undefined) !== (urls === undefined), {
    message: 'Pass either url or urls.',
  });

const contentInput = z.strictObject({
  id: z
    .string()
    .regex(/^[sp]\d+$/, 'Give an id that web_search or web_fetch returned, such as s1 or p2.')
    .describe('What web_search or web_fetch returned, such as s1 or p2.'),
  queryIndex: z
    .number()
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe('Reads only one query of a search. The first one is 0.'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('The first character to return. Defaults to 0.'),
  limit: z
    .number()
    .int()
    .min(500)
    .max(100_000)
    .optional()
    .describe(`How many characters to return. Defaults to ${PAGE.toLocaleString('en-US')}.`),
  find: find.optional(),
  findMode: findMode.optional(),
});

const verifyInput = z.strictObject({
  quotes: z
    .array(
      z.strictObject({
        id: z
          .string()
          .regex(/^p\d+$/, 'Give the id of a page that web_fetch returned, such as p2.')
          .describe('The page that web_fetch returned, such as p2.'),
        quote: z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .describe('The words as they stand in the page, at least three.'),
      }),
    )
    .min(1)
    .max(10)
    .describe('One to ten quotes, each with its page.'),
});

const schema = (input: z.ZodType) => ({
  ...z.toJSONSchema(input, { io: 'input' }),
  type: 'object' as const,
});
const list = (terms: string | string[]) => (Array.isArray(terms) ? terms : [terms]);

export function createWebTools(
  searxng: Searxng,
  reader: WebReader,
  store: WebStore = createWebStore(),
): Tool[] {
  /** Stores what was read of a page. A page without text gets no id. */
  const keep = (page: WebPage) =>
    page.content.trim()
      ? store.add('page', page.title || page.url, page.content, { url: page.url })
      : undefined;

  return [
    {
      name: 'web_search',
      description:
        'Searches the web through SearXNG with up to four queries at once. Returns for each ' +
        'query sources with title, address and snippet, and names the search engines that did ' +
        'not answer. Results are in English unless `language` says otherwise. `recencyFilter` ' +
        'and `domainFilter` narrow them by age and site. The answer is stored as an id such as ' +
        's1, which web_content reads again. Read a source with web_fetch, or all of them at once ' +
        `with \`includeContent\`. Without ${ADDRESS_VARIABLE}, the first search starts a local ` +
        'SearXNG container, which takes up to a minute, and longer when its image is downloaded ' +
        'first. If SearXNG cannot start or does not answer, use the built-in search. For code, ' +
        'use web_code_search.',
      inputSchema: schema(searchInput),
      readOnly: true,

      async invoke(raw, { workspace, signal }) {
        const { queries, language = 'en', results = 8, ...options } = searchInput.parse(raw);
        const address = await searxng.address(workspace, signal);
        if ('problem' in address) throw new Refusal(address.problem);
        let found;
        try {
          found = await reader.search(
            address.url,
            { queries, language, numResults: results, ...options },
            workspace,
            signal,
          );
        } catch (error) {
          signal.throwIfAborted();
          throw new Refusal(
            `SearXNG at ${address.url} could not be asked: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const read = new Map(
          found.pages.map((page) => {
            const item = keep(page);
            const size = item && `${item.text.length.toLocaleString('en-US')} characters`;
            const { problem } = page;
            const note = item && orderNote(item);
            return [
              page.url,
              item ? [`${item.id}, ${size}`, problem, note].filter(Boolean).join('. ') : problem,
            ];
          }),
        );
        const parts = formatSearch(found.queries, address.url, read);
        const text = parts.join('\n\n');
        if (found.queries.every((query) => 'error' in query)) throw new Refusal(text);
        const item = store.add('search', queries.join(' | '), text, { parts });
        return `${item.id}: ${queries.length === 1 ? 'one query' : `${queries.length} queries`}, language ${language}.\n\n${text}`;
      },
    },
    {
      name: 'web_fetch',
      description:
        'Reads up to five web pages and returns their main text as Markdown, without navigation ' +
        `and markup, ${PAGE.toLocaleString('en-US')} characters at a time. Text files come back ` +
        'as they are, and a GitHub address as the files, issue or pull request behind it. A page ' +
        'that needs JavaScript or refuses the plain request is read with a browser. ' +
        'With `find` it returns only the lines that hold the text, with their surroundings. Each ' +
        'page is stored as an id such as p2: web_content reads on or finds more in it. It ' +
        'returns the words of the page, not a summary, so they can be quoted. A page that needs ' +
        'a login gives no text: use another source.',
      inputSchema: schema(fetchInput),
      readOnly: true,

      async invoke(raw, { workspace, signal }) {
        const { url, urls = [url!], mode = 'readable', find, findMode } = fetchInput.parse(raw);
        const wrong = urls.find((each) => {
          const parsed = URL.parse(each.trim());
          return !parsed || !/^https?:$/.test(parsed.protocol);
        });
        if (wrong !== undefined)
          throw new Refusal(
            `web_fetch reads http and https addresses, and ${wrong} is none. Open a local file with file_inspect.`,
          );
        const wanted = [...new Set(urls.map((each) => each.trim()))];
        let pages;
        try {
          pages = await reader.read(wanted, mode, workspace, signal);
        } catch (error) {
          signal.throwIfAborted();
          throw new Refusal(
            `${wanted.join(', ')} could not be read: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const limit = Math.max(1_500, Math.floor(PAGE / pages.length));
        let isRead = false;
        const text = pages
          .map((page) => {
            const item = keep(page);
            if (item) isRead = true;
            const { problem } = page;
            const text =
              item &&
              (find === undefined ? pageOf(item, 0, limit) : findIn(item, list(find), findMode));
            const note = item && text && find === undefined ? orderNote(item, text) : undefined;
            return (
              [problem, note, text].filter(Boolean).join('\n') ||
              `${page.url} has no readable text.`
            );
          })
          .join('\n\n');
        if (!isRead) throw new Refusal(text);
        return text;
      },
    },
    {
      name: 'web_content',
      description:
        'Reads a stored answer of web_search or web_fetch by its id: the next part with ' +
        '`offset` and `limit`, or the lines that hold a text with `find`, which ignores ' +
        `\`offset\`. The pantry keeps the last ${KEPT} answers until its server stops.`,
      inputSchema: schema(contentInput),
      readOnly: true,

      async invoke(raw) {
        const { id, queryIndex, offset, limit, find, findMode } = contentInput.parse(raw);
        let item = store.get(id);
        if (!item)
          throw new Refusal(
            `There is no stored answer ${id}. The pantry keeps the last ${KEPT} until its server stops. Call web_search or web_fetch again to get a new one.`,
          );
        if (queryIndex !== undefined) {
          const text = item.parts?.[queryIndex];
          if (text === undefined)
            throw new Refusal(
              `${id} has no query ${queryIndex}. ${item.parts ? `It holds ${item.parts.length}, counted from 0.` : 'Only a web_search answer has queries.'}`,
            );
          item = { ...item, text };
        }
        return find === undefined
          ? pageOf(item, offset, limit)
          : findIn(item, list(find), findMode);
      },
    },
    {
      name: 'web_verify',
      description:
        'Checks quotes against pages that web_fetch stored, and answers found or not found for ' +
        'each, with its position. It compares word for word and ignores case, punctuation, ' +
        `Markdown and line breaks, and needs at least ${MIN_WORDS} words. A quote that is not ` +
        'found shows its longest part that is. Check every quote before you cite it.',
      inputSchema: schema(verifyInput),
      readOnly: true,

      async invoke(raw) {
        const { quotes } = verifyInput.parse(raw);
        const text = formatChecks(quotes, (id) => store.get(id));
        if (!quotes.some(({ id }) => store.get(id))) throw new Refusal(text);
        return text;
      },
    },
  ];
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The headings that the patch of pi-web-access sets: before what the reader dropped, and before a menu. */
const LEFT_OUT = '\n## Left out by the reader\n';
const LINKS_BEFORE = '\n## Links before the text\n';

/** Where a stored page holds a part that is not in its place, unless the answer already shows it. */
function orderNote({ id, text }: Stored, shown = ''): string | undefined {
  const links = text.lastIndexOf(LINKS_BEFORE);
  const at = text.lastIndexOf(LEFT_OUT);
  // > A page has one of the two at its end. Its own text can hold the same words before that.
  if (links > at)
    return shown.includes(LINKS_BEFORE)
      ? undefined
      : `${id} began with many links. They follow its text from offset ${links + 1}.`;
  if (at < 0 || shown.includes(LEFT_OUT)) return undefined;
  const part = text.slice(at + LEFT_OUT.length, at + LEFT_OUT.length + 1_000);
  const start = oneLine(part.split('\n## Declared links\n')[0]!.replace(/\]\([^)]{0,500}\)/g, ']'));
  // > Between two words where there is a space, and never inside a character.
  const end = start.length <= 160 ? start.length : start.lastIndexOf(' ', 160);
  const shownStart = end > 0 ? start.slice(0, end) : [...start].slice(0, 80).join('');
  return `The reader left out parts of ${id}. They follow the text from offset ${at + 1}: ${shownStart} …`;
}

/** The answer to each query as text: sources with title, address, snippet and stored page. */
function formatSearch(
  all: QueryResult[],
  address: string,
  read: Map<string, string | undefined>,
): string[] {
  return all.map((result) => {
    const lines = [`## ${result.query}`];
    if ('error' in result) {
      // > A refusal nearly always means that the instance allows no JSON.
      const hint = /error 403/.test(result.error)
        ? ' This usually means that its JSON output is off.'
        : '';
      lines.push(`SearXNG at ${address} gave no sources: ${result.error}${hint}`);
    } else {
      if (result.answer) lines.push(`Answer: ${oneLine(result.answer)}`);
      result.sources.forEach(({ title, url, snippet }, index) => {
        lines.push(`${index + 1}. ${oneLine(title)}`, `   ${url}`);
        if (snippet) lines.push(`   ${oneLine(snippet)}`);
        const page = read.get(url);
        if (page) lines.push(`   Page: ${page}`);
      });
      if (result.sources.length === 0) lines.push('No sources.');
    }
    if (result.engineIssues?.length)
      lines.push(
        `Engines with problems: ${result.engineIssues
          .map(({ engine, reason }) => `${engine} (${reason.replaceAll('_', ' ')})`)
          .join(', ')}`,
      );
    return lines.join('\n');
  });
}
