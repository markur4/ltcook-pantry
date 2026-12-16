/** The `repo_env_overview` tool. */
import * as z from 'zod';
import { listDevRoutines } from '../dev-routines/list.js';
import { locate, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { overviewText, readOverview, SKIP_VARIABLE, skippedParts } from './overview.js';

/** Twice what a session starts with, because the agent asked for it. */
const BUDGET = 14_000;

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
      'Keep only what contains this text: dev routines by name, parameters, comment, group or ' +
        'source, variables and programs by name, documents by path or heading. A path such as ' +
        '`docs/` shows everything about it.',
    ),
});

export function createOverviewTool(run: Run, environment: NodeJS.ProcessEnv = process.env): Tool {
  return {
    name: 'repo_env_overview',
    description:
      'Returns what you should know about the repository and its environment before you start, ' +
      'as text: the system (such as WSL), which common programs are installed, the names of the ' +
      'variables in `.envrc` and `.env` files without their values, the dev routines, and the ' +
      'documents in `docs/` with their headings. Dev routines are `just` recipes with parameters ' +
      'and comments, package scripts, the commands of a Python project, and the scripts in ' +
      '`agents/dev/`, `scripts/`, `tools/` and similar folders, each with the command that runs ' +
      'it from this session. Call it before you write a script or a long shell command, and when ' +
      'the overview from the session start is gone, was shortened or needs a filter. It beats ' +
      'looking yourself: modules are resolved, private recipes are hidden, no secret is shown, ' +
      'and no code of the repository runs. It only lists. Start a dev routine with your shell ' +
      'tool. For the state of a branch, use git_deliver_status.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { checkout, filter } = input.parse(raw);
      const home = locate(workspace);
      const place = checkout === undefined ? home : locate(checkout, home);
      const { skip, unknown } = skippedParts(environment[SKIP_VARIABLE]);
      const overview = await readOverview({ run, place, signal, skip });
      if (!overview) return `${place.directory} is no folder that can be read.`;
      // > An agent that asks should not take a missing part for something that was not looked at.
      const none = !filter && overview.routines && !listDevRoutines(overview.routines);
      const off = [...skip].filter((part) => part !== 'state');
      return [
        overviewText(overview, { filter, budget: BUDGET }).text,
        ...(none
          ? [
              `No dev routines were found in ${place.directory} or at the root of its repository: ` +
                'no `just` recipes, package scripts, Python commands or scripts in the usual folders.',
            ]
          : []),
        ...(off.length ? [`Switched off with ${SKIP_VARIABLE}: ${off.join(', ')}.`] : []),
        ...(unknown.length ? [`${SKIP_VARIABLE} names no known part: ${unknown.join(', ')}.`] : []),
      ].join('\n\n');
    },
  };
}
