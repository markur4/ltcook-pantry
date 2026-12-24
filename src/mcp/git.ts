/** The entry point of the `pantry-git` server: the delivery tools and the worktree tools. */
import { createDeliverEngine } from '../deliver/engine.js';
import { createDeliverTools, type DeliverHost } from '../deliver/seam.js';
import { createTurns } from '../git/turns.js';
import { createRun } from '../place/run.js';
import { createWorktreeTools } from '../worktree/tools.js';
import { logError } from './hooks.js';
import { gitInstructions } from './instructions.js';
import { serve } from './serve.js';

// > The harness decides before it calls a tool, so a call that arrives is already permitted.
const harness: DeliverHost<undefined> = {
  authorize: async () => ({ allowed: true, scopeId: 'harness', scope: undefined }),
};

const run = createRun();
const inTurn = createTurns();

await serve({
  name: 'pantry-git',
  tools: [
    ...createDeliverTools({
      engine: createDeliverEngine({ run, inTurn, onUnexpectedError: logError }),
      host: harness,
      onUnexpectedError: logError,
    }),
    ...createWorktreeTools({ run, inTurn }),
  ],
  instructions: gitInstructions,
});
