/** The `git_worktree_create` and `git_worktree_remove` tools. */
import * as z from 'zod';
import { Checkout } from '../git/checkout.js';
import type { createTurns } from '../git/turns.js';
import { via } from '../git/remote.js';
import { DeliverFailure, hasFailed, type DeliverResult } from '../tools/outcome.js';
import { locate, type Run } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import type { Tool } from '../tools/tool.js';
import { create } from './create.js';
import { remove } from './remove.js';

const creation = z.strictObject({
  branch: z
    .string()
    .regex(/^[a-z][a-z0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use <type>/<words-with-hyphens>.')
    .describe('Name of the new branch as <type>/<words-with-hyphens>, such as `fix/slow-start`.'),
  base: z
    .string()
    .regex(/^[^-]/, 'Name a commit or a branch, which cannot begin with a hyphen.')
    .optional()
    .describe('Commit or branch to start from. Defaults to the newest state of the target branch.'),
  checkout: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Absolute path of any checkout of the repository. Defaults to the project directory.',
    ),
  via: via.describe("Fetch with the GitHub CLI's login, for when the SSH key does not answer."),
});

const removal = z.strictObject({
  checkout: z.string().min(1).describe('Absolute path of the worktree to remove.'),
  target: z
    .string()
    .min(1)
    .optional()
    .describe('Branch that must contain the work. Defaults to main.'),
  discard: z
    .array(z.string().min(1))
    .default([])
    .describe('Ignored files and folders that may go, spelled as an earlier call named them.'),
});

export function createWorktreeTools({
  run,
  inTurn,
}: {
  run: Run;
  inTurn: ReturnType<typeof createTurns>;
}): Tool[] {
  return [
    {
      name: 'git_worktree_create',
      description:
        'Create a branch in its own worktree, so that work on it leaves the current checkout alone. Use it in place of `git worktree add`: without a `base` it fetches and starts from the newest target branch, and every worktree lies at `~/_WORKTREES/<repository>/<branch>`, or below `$AGENT_WORKTREES` when that is set. Returns the folder, the base and the commit. It installs no dependencies. For a branch that exists already, use plain git.',
      inputSchema: schema(creation),
      readOnly: false,
      hasFailed,
      async invoke(raw, { workspace, signal }) {
        const { checkout, ...input } = creation.parse(raw);
        const home = await sessionPlace(workspace, [checkout]);
        return reported(
          inTurn(signal, async () => {
            const place = checkout === undefined ? home : locate(checkout, home);
            return create(await Checkout.open(run, place, signal), input);
          }),
        );
      },
    },
    {
      name: 'git_worktree_remove',
      description:
        'Remove a finished worktree and its local branch. Use it in place of `git worktree remove` and `git branch -D`: it refuses while the branch is not merged, a file is uncommitted, or this session runs there, and it names ignored files such as `.env`, which git deletes without a word. Returns what was removed and where the branch was merged. To drop work that is not merged, ask the user and use plain git.',
      inputSchema: schema(removal),
      readOnly: false,
      hasFailed,
      async invoke(raw, { workspace, signal }) {
        const input = removal.parse(raw);
        const home = await sessionPlace(workspace, [input.checkout]);
        return reported(
          inTurn(signal, () => remove(run, locate(input.checkout, home), home, input, signal)),
        );
      },
    },
  ];
}

/**
 * Answers with an expected failure, as Deliver's seam does. Both tools catch what goes wrong when
 * they ask Git about their own change, so a failure comes from before the first change.
 */
function reported(work: Promise<DeliverResult>): Promise<DeliverResult> {
  return work.catch((error: unknown) => {
    if (!(error instanceof DeliverFailure)) throw error;
    return { status: 'failure', code: error.code, message: error.message };
  });
}

function schema(input: z.ZodType): Tool['inputSchema'] {
  return { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' };
}
