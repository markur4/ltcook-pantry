/** The `code_search` tool. */
import * as z from 'zod';
import { locate, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { createColgrep, type Colgrep } from './colgrep.js';
import { codeSearch } from './search.js';

const input = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'A name as the code or the documents write it, such as ResultState or "dev workflow". ' +
          'One spelling is enough.',
      ),
    meaning: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'One sentence on what it is or does, in other words than the name, such as "whether a ' +
          'run passed, failed or was cancelled". With a name, it helps to find places that avoid the name.',
      ),
    checkout: z
      .string()
      .min(1)
      .optional()
      .describe('Absolute path of the checkout or worktree. Defaults to the project directory.'),
  })
  .refine(({ name, meaning }) => name !== undefined || meaning !== undefined, {
    message: 'Give a name, a meaning, or both.',
  });

export function createCodeSearchTool(run: Run, colgrep: Colgrep = createColgrep(run)): Tool {
  return {
    name: 'code_search',
    description:
      'Finds everything that belongs to a name or an idea in a Git repository, in code and ' +
      'documents. For a `name` it returns two lists. The first is every line with that name in ' +
      'any spelling (resultState, RESULT_STATE, "result state", also across a line break), with ' +
      'all longer names that contain it. The second is places about the same subject that never ' +
      'use the name, which rg and Grep cannot find. Use it in place of rg, grep and git grep ' +
      'before you rename something, replace a term or change a concept everywhere, and with only ' +
      'a `meaning` to find code whose name you do not know. For one exact string or a regular ' +
      'expression, use Grep.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { checkout, ...question } = input.parse(raw);
      const home = locate(workspace);
      const place = checkout === undefined ? home : locate(checkout, home);
      return codeSearch({ run, colgrep }, place, question, signal);
    },
  };
}
