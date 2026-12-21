/**
 * `web_code_search` and `web_code_fetch`, LTCook's `codesearch` and `codefetch`. They find code in
 * public GitHub repositories through grep.app and read files from GitHub. Long answers are stored,
 * and web_content reads on.
 */
import * as z from 'zod';
import { locate, type Run } from '../../place/run.js';
import { Refusal, type Tool } from '../../tools/tool.js';
import { pageOf, type WebStore } from '../pages.js';
import { fetchFile, resolveTarget, search, type CommandRunner } from './client.js';

/** Turns both tools off with `off`, because searches go to a service that others run. */
export const PUBLIC_CODE_VARIABLE = 'PANTRY_PUBLIC_CODE_SEARCH';

const searchInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe('Code as it stands in a file, such as useEffect(, and not a question.'),
  regex: z.boolean().optional().describe('Reads the query as a regular expression.'),
  caseSensitive: z.boolean().optional(),
  wholeWords: z.boolean().optional(),
  repo: z
    .string()
    .min(1)
    .optional()
    .describe('Only this repository or owner: facebook/react or vercel/.'),
  path: z.string().min(1).optional().describe('Only files whose path holds this, such as src/.'),
  lang: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('Only these languages, such as TypeScript and TSX.'),
});

const fetchInput = z.strictObject({
  url: z.string().min(1).optional().describe('The github.com/…/blob/… address of the file.'),
  repo: z
    .string()
    .min(1)
    .optional()
    .describe('owner/name, together with `path`, in place of `url`.'),
  path: z.string().min(1).optional().describe('The path of the file in the repository.'),
  ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Branch, tag or commit. Defaults to the default branch. A branch with a slash needs this.',
    ),
  startLine: z.number().int().min(1).optional().describe('The first line. Defaults to 1.'),
  endLine: z.number().int().min(1).optional().describe('The last line. Defaults to the end.'),
});

const schema = (input: z.ZodType) => ({
  ...z.toJSONSchema(input, { io: 'input' }),
  type: 'object' as const,
});

/** Why a request failed, as a sentence. Wrong input and an abort stay errors. */
const failure = (what: string, error: unknown) =>
  `${what}: ${error instanceof Error ? error.message : String(error)}`;

export function createPublicCodeTools(
  run: Run,
  store: WebStore,
  environment: NodeJS.ProcessEnv = process.env,
): Tool[] {
  if (environment[PUBLIC_CODE_VARIABLE]?.trim().toLowerCase() === 'off') return [];
  return [
    {
      name: 'web_code_search',
      description:
        'Finds code in public GitHub repositories through grep.app: real uses of a function, an ' +
        'option or an error text. It matches the characters of the query, so search for code and ' +
        'not for a question. `repo`, `path` and `lang` narrow it. Returns repository, path, ' +
        'address, license and numbered lines. The query goes to grep.app: never put secrets or ' +
        'private code into it. The answer is stored, and web_content reads on. For the code of ' +
        'this session, use a local search.',
      inputSchema: schema(searchInput),
      readOnly: true,

      async invoke(raw, { signal }) {
        const input = searchInput.parse(raw);
        let text;
        try {
          text = await search(input, signal);
        } catch (error) {
          signal.throwIfAborted();
          const again = /HTTP 50[234]/.test(String(error))
            ? '. This often passes: search once more.'
            : '';
          throw new Refusal(`${failure('The search on grep.app failed', error)}${again}`);
        }
        if (text === 'No results found.')
          return `No public code on grep.app holds \`${input.query}\`.`;
        return pageOf(store.add('search', input.query, text), 0);
      },
    },
    {
      name: 'web_code_fetch',
      description:
        'Reads one file of a GitHub repository, or a range of its lines, by its address or by ' +
        '`repo`, `path` and `ref`. It uses the login of the GitHub CLI where there is one, so it ' +
        'also reads your private repositories, and public files without it. The file is stored ' +
        'as a page: web_content reads on, and web_verify checks quotes from it.',
      inputSchema: schema(fetchInput),
      readOnly: true,

      async invoke(raw, { workspace, signal }) {
        const input = fetchInput.parse(raw);
        try {
          resolveTarget(input);
        } catch (error) {
          throw new Refusal(failure('No file can be read with this input', error));
        }
        const gh: CommandRunner = {
          exec: async (command, args, { timeout }) => {
            const done = await run(locate(workspace), command, args, {
              signal,
              timeoutSeconds: timeout / 1000,
            });
            return { ...done, killed: done.timedOut };
          },
        };
        let file;
        try {
          file = await fetchFile(gh, input, signal);
        } catch (error) {
          signal.throwIfAborted();
          throw new Refusal(failure('The file could not be read', error));
        }
        const name = `${file.repo}/${file.path}${file.ref ? ` at ${file.ref}` : ''}`;
        if (!file.text) return `${name} is empty.`;
        const lines = `lines ${file.startLine} to ${file.endLine} of ${file.totalLines}`;
        return pageOf(store.add('page', `${name}, ${lines}`, file.text, { url: input.url }), 0);
      },
    },
  ];
}
