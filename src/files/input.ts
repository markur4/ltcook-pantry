/** What `file_inspect` takes, how much room an answer gets, and which inputs go together. */
import * as z from 'zod';
import type { InspectFormat } from './inspect/adapters.js';
import type { InspectOptions } from './inspect/engine.js';
import { MAX_INSPECT_DEPTH, MAX_INSPECT_PAGE } from './inspect/limits.js';
import { MAX_INSPECT_SELECTOR_LENGTH, MAX_INSPECT_SELECTORS } from './inspect/selectors.js';
import { estimateCharacters } from './inspect/token-estimation.js';
import { Refusal } from '../tools/tool.js';

/** Data answers with a few values. Code is read to be understood, so it gets more room. */
export const TOKENS = 1_000;
export const CODE_TOKENS = 4_000;
/** Functions that were asked for by name. Too little room here costs the agent another call. */
export const PART_TOKENS = 8_000;
const MOST_NAMES = 30;

/** Several files share this. With the most files, each still gets more than `TOKENS`. */
export const SEVERAL_TOKENS = 13_000;
const MOST_FILES = 12;
/** One file can name several parts, such as `menu.py:1-20,70-90`, and each of them is read on its own. */
export const MOST_PARTS = 48;
/** No part gets less than this, also when a call asks for a smaller answer. */
export const LEAST_TOKENS = 256;
const MOST_TOKENS = 10_000;
/**
 * What changed in Git gets the most, because an agent otherwise opens every changed file. Together with
 * several files it stays below the 25,000 tokens that Claude Code takes from a tool.
 */
export const CHANGES_TOKENS = 10_000;
/** A search mostly wants a few places, and one of several files gets less. */
export const MATCH_TOKENS = { one: 3_000, several: 2_000 };

const selectors = z
  .array(z.string().min(1).max(MAX_INSPECT_SELECTOR_LENGTH))
  .min(1)
  .max(MAX_INSPECT_SELECTORS);
const line = z.int().min(1);
const path_ = z.string().min(1).max(4_096);
const names = z.array(z.string().trim().min(1).max(200)).min(1).max(MOST_NAMES);
const text = z.string().min(1).max(1_024);
const lines = z.strictObject({ start: line, end: line });

export const input = z.strictObject({
  file: z
    .union([path_, z.array(path_).min(1).max(MOST_FILES)])
    .describe(
      `Path of a file or folder, or up to ${MOST_FILES} in a list. Each may name its part: ` +
        '`["src/order.ts:save,load", "src/cli.py:40-80", "docs/guide.md#Setup", "package.json:version", ' +
        '"justfile?retry|sleep"]`. After `?` stands a pattern as for `match`. In a binary file, the ' +
        'part is a sheet, a table, SQL, a heading or a file inside: `["plan.xlsx:Sheet1", ' +
        '"cook.sqlite:select name from cooks", "manual.pdf#Page 5", "app.whl:app/cli.py"]`. What Git ' +
        'knows goes into the same list: `main...HEAD`, `HEAD~3..HEAD:src/`, a commit, or `changes` for ' +
        'what is not committed, and `main:src/order.ts:save` for a file as it was there.',
    ),
  checkout: path_
    .optional()
    .describe(
      'Absolute path of another checkout or worktree. Relative paths and the names of Git then belong to it.',
    ),
  names: names
    .optional()
    .describe(
      'Code: all functions, classes or methods to read, in one call, such as `save` or `Order.save`.',
    ),
  around: line.optional().describe('Code: a line, to read the function or class around it.'),
  mode: z
    .enum(['auto', 'structure', 'get', 'select', 'find', 'profile', 'aggregate'])
    .optional()
    .describe(
      'Needed only for `structure` (shape without values), `select` (rows that a filter accepts, ' +
        'with `fields`), `profile` (missing, empty, distinct and common values, numbers) and ' +
        '`aggregate` (count, min, max, sum, mean). Otherwise it follows from the other inputs.',
    ),
  paths: selectors
    .optional()
    .describe(
      'What to read: `jobs.test.steps[0]`, `packages["node_modules/yaml"].version`, ' +
        '`package[name=pydantic].version`, with `*` for every key or item. Each line of JSONL is ' +
        '`$[n]`, each row of CSV `$.rows[n]`. With select and aggregate also a filter, as in ' +
        '`$.items[?(@.price > 10)]`. XML: `/catalog/book[2]/@id`, `/catalog/book[@id="x"]/title`. ' +
        'Folder or archive: globs such as `api/**`, and `!tests/**` leaves out. SQLite and Excel: a ' +
        '`select` statement, in which each sheet is a table.',
    ),
  match: text
    .optional()
    .describe(
      'Search. Code, documents, other text and folders: a regular expression. Every line that matches comes back, with ' +
        'the whole function or section around it while there is room. With mode `structure`, only ' +
        'declarations. Data: a text in keys, paths and values.',
    ),
  question: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .optional()
    .describe(
      'Code and documents: what you want to know about the named files or folders. Returns the functions ' +
        'and sections that share the most words with it.',
    ),
  fields: selectors
    .optional()
    .describe('The fields of each row for select and profile, such as `name` or `owner.id`.'),
  section: text.optional().describe('Markdown: the heading of the section to read.'),
  lines: lines.optional().describe('Markdown and code: the lines to read.'),
  depth: z
    .int()
    .min(0)
    .max(MAX_INSPECT_DEPTH)
    .optional()
    .describe('Levels of an overview. Defaults to 3.'),
  limit: z
    .int()
    .min(1)
    .transform((entries) => Math.min(entries, MAX_INSPECT_PAGE))
    .optional()
    .describe(
      'Most entries per answer, up to 100. Defaults to 20, and for SQL to 100. A search with `match` shows every line unless you give it, and reading code ignores it.',
    ),
  maxOutputTokens: z
    .int()
    .min(1)
    // > A refusal would cost the agent a turn, and it only wanted a long answer.
    .transform((tokens) => Math.min(Math.max(tokens, LEAST_TOKENS), MOST_TOKENS))
    .optional()
    .describe(
      'Size of the answer, from 256 to 10000. Defaults to 1000, to 3000 for a search, to 4000 for code and folders, to 8000 for `names`, to 10000 for what changed in Git, and to 13000 that several files share. Data stops at about 16 KB.',
    ),
  cursor: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe('From the previous answer, to go on after it. Repeat the other inputs.'),
  options: z
    .strictObject({
      format: z
        .enum(['json', 'jsonl', 'yaml', 'toml', 'xml', 'csv', 'markdown'])
        .optional()
        .describe('For a file whose name does not tell its format.'),
      document: z
        .int()
        .min(0)
        .optional()
        .describe(
          'YAML: which of several documents, from 0. Or start each path with it: `[1].name`.',
        ),
      delimiter: z.enum([',', ';', '\t', '|']).optional().describe('CSV, when not recognized.'),
      header: z
        .boolean()
        .optional()
        .describe('CSV and Excel: whether the first row names the columns.'),
      numericColumns: selectors
        .optional()
        .describe('CSV: columns that a filter compares as numbers.'),
    })
    .optional(),
});

export type Input = Omit<z.infer<typeof input>, 'file' | 'question' | 'checkout'> & {
  file: string;
  /** Of a binary file, behind its colon: a file in an archive, a sheet, a table, SQL, or a path. */
  part?: string;
};

/** One entry of `file`, with the part that it names. */
export type Entry = Partial<Input> & { file: string };

/**
 * Agents that have not read the inputs yet call the file as Claude Code's own tools do. Taking
 * that name costs nothing, and a refusal costs them a whole turn.
 */
export function withFile(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  if ('file' in raw) {
    // > Some models write a list as a text.
    const isList = typeof raw.file === 'string' && /^\[\s*"/.test(raw.file);
    return isList ? { ...raw, file: listIn(raw.file as string) } : raw;
  }
  const { file_path, path: named, files, ...rest } = raw as Record<string, unknown>;
  return { ...rest, file: file_path ?? files ?? named };
}

function listIn(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The names of the inputs that a call has given, as a message shows them. */
export const given = (inputs: Record<string, unknown>): string[] =>
  Object.entries(inputs)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => `\`${name}\``);

/** The mode that the other inputs ask for. */
export function modeOf({
  mode,
  match,
  section,
  lines,
}: Input): NonNullable<InspectOptions['mode']> {
  if (mode) return mode;
  if (match !== undefined) return 'find';
  return section !== undefined || lines ? 'get' : 'auto';
}

export function checkInputs(
  { names, around, fields, match, section, lines, options = {} }: Input,
  format: InspectFormat,
) {
  const { delimiter, header, numericColumns, document } = options;
  return (mode: InspectOptions['mode']) => {
    if (names || around !== undefined)
      throw new Refusal(
        `\`names\` and \`around\` apply only to code. Use ${format === 'markdown' ? '`section` or `lines`' : '`paths`'} here.`,
      );
    if ((lines || section !== undefined) && format !== 'markdown')
      throw new Refusal('`section` applies only to Markdown, and `lines` to Markdown and code.');
    if (format !== 'csv' && (delimiter !== undefined || header !== undefined || numericColumns))
      throw new Refusal('`delimiter`, `header` and `numericColumns` apply only to CSV.');
    if (format !== 'yaml' && document !== undefined)
      throw new Refusal('`document` applies only to YAML.');
    if (fields && mode !== 'select' && mode !== 'profile')
      throw new Refusal('`fields` applies only to the modes select and profile.');
    if ((mode === 'find') !== (match !== undefined))
      throw new Refusal('The mode find needs `match`, and `match` applies only to that mode.');
  };
}

const TAKES = {
  'A folder': '`match` and `paths`',
  Code: '`names`, `around`, `lines` and `match`',
  Text: '`lines` and `match`',
};

/**
 * What is made for data says nothing about code, so the answer names what to use. `limit` and
 * `depth` only ask for less, so they are no reason to refuse.
 */
export function checkCodeInputs(
  { mode, paths, fields, section, cursor, options }: Input,
  what: 'A folder' | 'Code' | 'Text',
) {
  const data = what === 'A folder' ? {} : { paths };
  const wrong = given({ ...data, fields, section, cursor, options });
  if (mode && ['select', 'profile', 'aggregate'].includes(mode)) wrong.push(`\`mode: ${mode}\``);
  if (wrong.length > 0)
    throw new Refusal(
      `${wrong.join(', ')} ${wrong.length > 1 ? 'apply' : 'applies'} only to data and Markdown. ` +
        `${what} takes ${TAKES[what]}.`,
    );
}

/** One file takes its own part and the other inputs together, so none is ignored without a word. */
export function withRest({ file, ...own }: Entry, request: Omit<Input, 'file'>): Input {
  const twice = given(own).filter((name) => request[name.slice(1, -1) as keyof typeof request]);
  if (twice.length > 0)
    throw new Refusal(`${file} names its own part already. Leave out ${twice.join(', ')}.`);
  return { ...request, ...own, file };
}

/** With mode `structure`, `match` only chooses declarations. */
export const isSearch = ({ match, mode }: Pick<Input, 'match' | 'mode'>) =>
  match !== undefined && mode !== 'structure';

/** Characters for an answer that is text. */
export const roomFor = (request: Input, share: number) =>
  estimateCharacters(
    Math.min(
      request.maxOutputTokens ??
        (request.names ? PART_TOKENS : isSearch(request) ? MATCH_TOKENS.one : CODE_TOKENS),
      share,
    ),
  );
