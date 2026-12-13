/** The `workflows_list` tool. */
import * as z from 'zod';
import { locate, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { listWorkflows } from './list.js';

const input = z.strictObject({
  checkout: z
    .string()
    .min(1)
    .optional()
    .describe('Absolute path of the checkout or worktree. Defaults to the project directory.'),
  filter: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Keep the workflows whose name, parameters, comment, group or source contain this text.',
    ),
});

export function createWorkflowsTool(run: Run): Tool {
  return {
    name: 'workflows_list',
    description:
      "Returns the repository's dev workflows as text: `just` recipes with parameters, comments, " +
      'groups and modules, package scripts, and the scripts in `agents/dev/`, with the command ' +
      'that runs them from this session. Call it before you write a script or a long shell ' +
      'command, and when the list from the session start is gone or you need a filter. It beats ' +
      'reading the files yourself: modules are resolved, private recipes are hidden, and no code ' +
      'of the repository runs. It only lists. Start a workflow with your shell tool.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { checkout, filter } = input.parse(raw);
      const home = locate(workspace);
      const place = checkout === undefined ? home : locate(checkout, home);
      const list = await listWorkflows({ run, place, signal, filter });
      return (
        list?.text ??
        `No justfile, package scripts or agents/dev/ scripts were found in ${place.directory}.`
      );
    },
  };
}
