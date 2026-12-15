/** The `web_search`, `web_fetch`, `web_content` and `web_verify` tools. */
import * as z from 'zod';
import type { Tool } from '../tools/tool.js';
import { createWebStore, findIn, PAGE, pageOf, readPage, type WebStore } from './pages.js';
import { ADDRESS_VARIABLE, formatSearch, search, type Searxng } from './searxng.js';
import { formatChecks, MIN_WORDS } from './verify.js';

const find = z
  .union([
    z.string().trim().min(1).max(200),
    z.array(z.string().trim().min(1).max(200)).min(1).max(5),
  ])
  .describe(
    'Text to find, or up to five texts, ignoring case. Returns each line that holds one, with ' +
      'two lines around it and the position where the excerpt starts.',
  );

const searchInput = z.strictObject({
  queries: z
    .array(z.string().trim().min(1).max(500))
    .min(1)
    .max(4)
    .describe('One to four search queries. They run at the same time.'),
  language: z
    .string()
    .regex(/^(?:all|[a-z]{2,3}(?:-[A-Za-z]{2})?)$/)
    .optional()
    .describe('The language of the results, such as en, de or en-US, or all. Defaults to en.'),
  results: z.number().int().min(1).max(20).optional().describe('Sources per query. Defaults to 8.'),
});

const fetchInput = z.strictObject({
  url: z.string().min(1).describe('The http or https address of the page.'),
  find: find.optional(),
});

const contentInput = z.strictObject({
  id: z
    .string()
    .regex(/^[sp]\d+$/)
    .describe('What web_search or web_fetch returned, such as s1 or p2.'),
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
    .max(40_000)
    .optional()
    .describe(`How many characters to return. Defaults to ${PAGE.toLocaleString('en-US')}.`),
  find: find.optional(),
});

const verifyInput = z.strictObject({
  quotes: z
    .array(
      z.strictObject({
        id: z
          .string()
          .regex(/^p\d+$/)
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

export function createWebTools(searxng: Searxng, store: WebStore = createWebStore()): Tool[] {
  return [
    {
      name: 'web_search',
      description:
        'Searches the web through SearXNG with up to four queries at once. Returns for each ' +
        'query sources with title, address and snippet, and names the search engines that did ' +
        'not answer. Results are in English unless `language` says otherwise. The answer is ' +
        'stored as an id such as s1, which web_content reads again. Read a source with ' +
        `web_fetch. Without ${ADDRESS_VARIABLE}, the first search starts a local SearXNG ` +
        'container, which takes up to a minute. It runs several queries in one call and lists ' +
        'each source with its address and snippet. If SearXNG cannot start or does not answer, ' +
        'use the built-in search.',
      inputSchema: schema(searchInput),
      readOnly: true,

      async invoke(raw, { workspace, signal }) {
        const { queries, language = 'en', results = 8 } = searchInput.parse(raw);
        const address = await searxng.address(workspace, signal);
        if ('problem' in address) return address.problem;
        const found = await Promise.all(
          queries.map((query) => search(address.url, query, { language, results }, signal)),
        );
        const text = formatSearch(found);
        if (found.every(({ problem }) => problem)) return text;
        const item = store.add('search', queries.join(' | '), text);
        return `${item.id}: ${queries.length === 1 ? 'one query' : `${queries.length} queries`}, language ${language}.\n\n${text}`;
      },
    },
    {
      name: 'web_fetch',
      description:
        'Reads a web page over HTTP and returns its main text as Markdown, without navigation ' +
        `and markup, ${PAGE.toLocaleString('en-US')} characters at a time. Text files come back ` +
        'as they are. With `find` it returns only the lines that hold the text, with their ' +
        'surroundings. The page is stored as an id such as p2: web_content reads on or finds ' +
        'more in it. It returns the words of the page, not a summary, so they can be quoted. ' +
        'Pages that need JavaScript or a login give no text: use another source.',
      inputSchema: schema(fetchInput),
      readOnly: true,

      async invoke(raw, { signal }) {
        const { url, find } = fetchInput.parse(raw);
        const page = await readPage(url, signal);
        if ('problem' in page) return page.problem;
        const item = store.add('page', page.title, page.text, page.url);
        return find === undefined ? pageOf(item) : findIn(item, list(find));
      },
    },
    {
      name: 'web_content',
      description:
        'Reads a stored answer of web_search or web_fetch by its id: the next part with ' +
        '`offset` and `limit`, or the lines that hold a text with `find`, which ignores ' +
        '`offset`. The pantry keeps the last 50 answers until its server stops.',
      inputSchema: schema(contentInput),
      readOnly: true,

      async invoke(raw) {
        const { id, offset, limit, find } = contentInput.parse(raw);
        const item = store.get(id);
        if (!item)
          return `There is no stored answer ${id}. The pantry keeps the last 50 until its server stops.`;
        return find === undefined ? pageOf(item, offset, limit) : findIn(item, list(find));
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
        return formatChecks(quotes, (id) => store.get(id));
      },
    },
  ];
}
