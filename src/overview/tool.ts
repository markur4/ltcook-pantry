/** The `repo_env_overview` tool. */
import * as z from 'zod';
import { listDevRoutines } from '../dev-routines/list.js';
import { missingFolder } from '../place/paths.js';
import { locate, type Run } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { repositoryState } from '../repository/state.js';
import { Refusal, type Tool } from '../tools/tool.js';
import { documentLines } from './docs.js';
import {
  type Overview,
  overviewText,
  type Part,
  parts,
  readOverview,
  SKIP_VARIABLE,
  skippedParts,
} from './overview.js';
import { programLines } from './programs.js';
import { variableLines } from './variables.js';

/** Twice what a session starts with, because the agent asked for it. */
const BUDGET = 14_000;

const input = z.strictObject({
  checkout: z
    .string()
    .min(1)
    .optional()
    .describe('Absolute path of the checkout or worktree. Defaults to the project directory.'),
  parts: z
    .array(z.enum(parts))
    .min(1)
    .optional()
    .describe(
      'Show only these parts, with more room for each. Defaults to all except `state`, which ' +
        'asks the remote first: distance from the remote, worktrees, newest open pull requests ' +
        'and busy Claude Code sessions.',
    ),
  filter: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Keep only what contains this text: dev routines by name, parameters, comment, group or ' +
        'source, variables and programs by name, documents by path or heading. A path such as ' +
        '`docs/` shows everything about it. `state` is not filtered.',
    ),
});

/** The overview for an agent that asks, where the session-start hook shows it unasked. */
export function createOverviewTool(
  run: Run,
  environment: NodeJS.ProcessEnv = process.env,
  /** Receives an unexpected error that only leaves a gap in the state. */
  onUnexpectedError: (error: unknown, tool: string) => void = () => {},
): Tool {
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
      'the overview from the session start is gone, was shortened, needs a filter or is out of ' +
      'date. With `parts: ["state"]` it shows what others are doing in the repository now: new ' +
      'commits on the remote, worktrees, open pull requests and busy agents. It beats ' +
      'looking yourself: modules are resolved, private recipes are hidden, no secret is shown, ' +
      'and no code of the repository runs. It only lists: start a dev routine with your shell ' +
      'tool. It changes no file of the checkout. `state` fetches the branches that it compares, ' +
      'which updates only their remote-tracking branches. For the ' +
      'state of one branch with its pull request, checks and comments, use git_deliver_status.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace, signal }) {
      const { checkout, parts: named, filter } = input.parse(raw);
      const home = await sessionPlace(workspace, [checkout]);
      const place = checkout === undefined ? home : locate(checkout, home);
      const missing = await missingFolder(place);
      if (missing) throw new Refusal(missing);
      const switched = skippedParts(environment[SKIP_VARIABLE]);
      // > The variable keeps a part out of every session. It does not refuse one that is asked for.
      const skip = named ? new Set(parts.filter((part) => !named.includes(part))) : switched.skip;
      const here = place.directory === home.directory ? 'this session' : 'this checkout';
      let noState = 'The log of the pantry has the reason.';
      const [overview, state] = await Promise.all([
        readOverview({ run, place, signal, skip }),
        named?.includes('state')
          ? repositoryState({
              ...{ run, place, signal, here },
              onUnexpectedError: (error) => onUnexpectedError(error, 'repo_env_overview'),
              onNothing: (reason) => (noState = reason),
            }).catch((error: unknown) => {
              if (!signal.aborted) onUnexpectedError(error, 'repo_env_overview');
              return undefined;
            })
          : undefined,
      ]);
      if (!overview) throw new Refusal(`${place.directory} is no folder that can be read.`);
      const { text, shortened } = overviewText(overview, { filter, budget: BUDGET });
      const off = named ? [] : [...skip].filter((part) => part !== 'state');
      const unknown = named ? [] : switched.unknown;
      return [
        text,
        // > An agent that asks should not take a missing part for something that was not looked at.
        ...[...new Set<Part>(named ?? ['routines'])]
          .filter((part) => !skip.has(part))
          .flatMap((part) => nothing(part, overview, place.directory, filter) ?? []),
        ...(named?.includes('state')
          ? [state ?? `The state of ${place.directory} has nothing to show. ${noState}`]
          : []),
        ...(shortened
          ? ['This answer is shortened. Fewer `parts` or a narrower `filter` show more of it.']
          : []),
        ...(off.length
          ? [
              `Switched off with ${SKIP_VARIABLE}: ${off.join(', ')}. Name a part in \`parts\` to see it.`,
            ]
          : []),
        ...(unknown.length ? [`${SKIP_VARIABLE} names no known part: ${unknown.join(', ')}.`] : []),
      ].join('\n\n');
    },
  };
}

/** What to say about a part without anything to show. Undefined when the text shows the part. */
function nothing(
  part: Part,
  { programs, variables, routines, docs }: Overview,
  directory: string,
  filter: string | undefined,
): string | undefined {
  const wanted = filter?.trim().toLowerCase() || undefined;
  const where = `${directory} or at the root of its repository`;
  switch (part) {
    case 'programs':
      if (!programs) return 'The installed programs could not be read.';
      // !! The list is fixed. A program that is not on it may well be installed.
      return programLines(programs, wanted).length
        ? undefined
        : `The overview looks for no program like "${filter}". Look for it with your shell tool.`;
    case 'variables':
      if (variableLines(variables, { wanted }).length) return undefined;
      return wanted && variables.length
        ? `No variable matches "${filter}".`
        : `No variables were found in an \`.envrc\` or \`.env\` file in ${where}.`;
    case 'docs':
      // > Also next to a list, because documents are missing from it then.
      if (docs.unreadable.length)
        return `Not readable, so their documents are missing here: ${docs.unreadable.join(', ')}.`;
      if (documentLines(docs, 'names', wanted).length) return undefined;
      if (!docs.documents.length)
        return `No folder \`docs/\`, \`doc/\` or \`documentation/\` with documents was found in ${where}.`;
      return `No document or heading matches "${filter}".${docs.more ? ` ${docs.more} more documents were not looked at.` : ''}`;
    case 'routines':
      // > With a filter, the list itself says that nothing matches.
      return !routines || wanted || listDevRoutines(routines)
        ? undefined
        : `No dev routines were found in ${where}: ` +
            'no `just` recipes, package scripts, Python commands or scripts in the usual folders.';
    case 'state': // < Has its own text.
      return undefined;
  }
}
