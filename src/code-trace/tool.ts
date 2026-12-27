/** The `code_trace` tool. */
import * as z from 'zod';
import { locate, type Run } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import type { Tool } from '../tools/tool.js';
import { createColgrep, type Colgrep } from './colgrep.js';
import { Tracer } from './trace.js';
import { MOST_CHOSEN } from './whole.js';

/** With more names, the lists for each of them would be too short. */
const MOST_NAMES = 8;

const text = z.string().trim().min(1);
const input = z
  .strictObject({
    names: z
      .array(text.max(200))
      .min(1)
      .max(
        MOST_CHOSEN,
        `At most ${MOST_CHOSEN} names with \`code: "whole"\`, and ${MOST_NAMES} without it.`,
      )
      .optional()
      .describe(
        'Functions, classes, methods such as `Order.save`, settings, terms, routes, exact texts, or the ' +
          'path of a file to see what imports it. ' +
          `Several in one call are cheaper than one by one: up to ${MOST_NAMES}, and up to ` +
          `${MOST_CHOSEN} with \`code: "whole"\`.`,
      ),
    question: text
      .max(1_000)
      .optional()
      .describe(
        'What the code does, when you do not know its name. Returns a short choice of names to ' +
          'call again with. With names, it also finds places that belong to them under other words. With ' +
          'names and `code: "whole"`, it says what you want to understand, and the answer also lists ' +
          'the functions around them that fit.',
      ),
    steps: z
      .int()
      .min(1)
      .max(8)
      .optional()
      .describe(
        'Follow callers of callers this far. 8 mostly reaches the commands, routes and events ' +
          'where a flow starts. Defaults to 1.',
      ),
    follow: z
      .enum(['callers', 'calls'])
      .optional()
      .describe('Where `steps` go. `calls` shows what it calls, and what that calls.'),
    to: text.max(200).optional().describe('Show by which calls each name reaches this one.'),
    code: z
      .enum(['definition', 'callers', 'none', 'whole'])
      .optional()
      .describe(
        'Whose code to show. `callers` adds theirs. `whole` returns the uncut code of all names, with ' +
          'who calls them and what they call, in place of the lists of places. Defaults to `definition`.',
      ),
    paths: z
      .array(text)
      .min(1)
      .max(12)
      .optional()
      .describe('List only places in these globs, such as `src/**`. `!tests/**` leaves out.'),
    lines: z
      .array(text.max(500))
      .min(1)
      .max(12)
      .optional()
      .describe(
        'List only places whose line matches a regular expression (RE2). `!` leaves out. Without names ' +
          'and question, list every line that matches, with the function around it.',
      ),
    base: text.optional().describe('List files first that changed since this revision.'),
    limit: z
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Show at most this many places per list, and count the rest. Defaults to all. A question ' +
          'alone gets a short choice, and what that leaves out is not counted.',
      ),
    checkout: text.optional().describe('Absolute path of another checkout or worktree.'),
  })
  .refine(
    ({ names, question, lines = [] }) =>
      names !== undefined || question !== undefined || lines.some((line) => !line.startsWith('!')),
    { message: 'Give names, a question, or lines to find.' },
  )
  .refine(({ names, code }) => code !== 'whole' || names !== undefined, {
    message: '`code: "whole"` needs names. Ask with the question alone first to find some.',
  })
  .refine(({ names = [], code }) => code === 'whole' || names.length <= MOST_NAMES, {
    message: `More than ${MOST_NAMES} names need \`code: "whole"\`.`,
  })
  .refine(({ names, to }) => to === undefined || names !== undefined, {
    message: '`to` needs names to start from.',
  });

export function createCodeTraceTool(run: Run, colgrep: Colgrep = createColgrep(run)): Tool {
  const tracer = new Tracer(run, colgrep);
  return {
    name: 'code_trace',
    description:
      'Shows everything about a name in one call: where it is defined, with the code, every ' +
      'caller with its function, the tests that call it and those of its callers, evals and ' +
      'examples, other uses, imports, what it calls, and every other ' +
      'place, also of other spellings and longer names, as a symbol, prose, a path or a link. ' +
      'Use it in place of Grep and Read to understand a ' +
      'function, to find who uses something before you change or rename it, or, with `steps`, to ' +
      'follow a flow up to the commands and routes where it starts. To understand how something works ' +
      'across several functions, before you explain, plan or change it, give your `question`, all ' +
      '`names` that you know of it and `code: "whole"`: the answer holds their uncut code and lists ' +
      'the functions around them. Then choose all that you still need and ask for them together in ' +
      'the same way, in place of reading them one by one. With only a `question`, it ' +
      'names functions, documents and tests that may fit, and you call it again with one of the ' +
      'names. For a name, the list is complete unless the answer says ' +
      'otherwise, so no second search is needed. It reads the repository or folder, and follows ' +
      'imports in Python, JavaScript and TypeScript. For one exact line, use Grep.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,
    alwaysVisible: true,

    async invoke(raw, { workspace, signal }) {
      const { checkout, ...question } = input.parse(raw);
      const home = await sessionPlace(workspace, [checkout]);
      const place = checkout === undefined ? home : locate(checkout, home);
      return tracer.answer(place, question, signal);
    },
  };
}
