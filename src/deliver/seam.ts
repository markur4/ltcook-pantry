/**
 * The Deliver seam: the contract between the agent-facing `git_deliver_*` tools
 * and the two parts that will change independently behind it.
 *
 * - The **engine** knows how to deliver: its actions, their inputs, Git and GitHub.
 * - The **host** knows who may deliver what: approvals, scope and identity.
 *
 * The seam owns only what must hold for every engine and host: input checks,
 * authorization before each mutation, and honest outcomes after a failure.
 */
import * as z from 'zod';
import type { Tool } from '../tools/tool.js';

// ===============================================================
// == Outcomes

export type DeliverStatus =
  | 'success'
  | 'failure' // < Nothing was changed. An engine returns this only after checking.
  | 'partial' // < Some steps finished and a later one did not.
  | 'blocked' // < The host refused, or a condition of the action is not met. Nothing was changed.
  | 'unknown'; // < A change may have taken effect. Check before retrying.

export interface DeliverResult {
  status: DeliverStatus;
  /** Stable, machine-readable reason. */
  code?: string;
  /** Shown to the agent. Remove credentials from command output first. */
  message?: string;
  data?: Readonly<Record<string, unknown>>;
}

/** `partial` and `unknown` count too, because the agent has to look before it goes on. */
export const hasFailed = (answer: object | string): boolean =>
  (answer as DeliverResult).status !== 'success';

/**
 * A failure that an engine expects, such as Git that does not answer. Its message reaches the
 * agent, so remove credentials first. Whoever throws it need not know whether something was
 * changed before: the seam answers `failure` or `unknown`.
 */
export class DeliverFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// ===============================================================
// == Host: who may deliver what

/** `local` changes the checkout or repository. `remote` changes something others can see. */
export type DeliverEffect = 'read' | 'local' | 'remote';

export interface DeliverRequest {
  action: string;
  effect: DeliverEffect;
  workspace: string;
  /** Present when the engine is about to perform this mutation. Absent for the opening check. */
  mutation?: string;
}

export type DeliverGrant<Scope> =
  | {
      allowed: true;
      /** Identifies what was approved. Another value during an action withdraws the approval. */
      scopeId: string;
      scope: Scope;
    }
  | { allowed: false; reason: string };

export interface DeliverHost<Scope> {
  authorize(request: DeliverRequest, signal: AbortSignal): Promise<DeliverGrant<Scope>>;
}

// ===============================================================
// == Engine: how to deliver

export interface DeliverOperation<Scope> {
  scope: Scope;
  /** The checkout that the action is about when its input names none. */
  workspace: string;
  signal: AbortSignal;
  /** Await this immediately before each change. It throws when the host no longer allows it. */
  beforeMutation(mutation: string): Promise<void>;
}

export interface DeliverAction<Scope> {
  description: string;
  effect: DeliverEffect;
  inputSchema: Tool['inputSchema'];
  /** Check the input, then return the work without starting it. */
  prepare(input: unknown): (operation: DeliverOperation<Scope>) => Promise<DeliverResult>;
}

/** Actions by the name an agent uses, such as `status` or `commit`. */
export type DeliverEngine<Scope> = Readonly<Record<string, DeliverAction<Scope>>>;

/** Define an action with a typed `run`. Use `z.strictObject` so misspelled fields are refused. */
export function defineDeliverAction<Input extends z.ZodObject, Scope>(action: {
  description: string;
  effect: DeliverEffect;
  input: Input;
  run(input: z.infer<Input>, operation: DeliverOperation<Scope>): Promise<DeliverResult>;
}): DeliverAction<Scope> {
  return {
    description: action.description,
    effect: action.effect,
    inputSchema: { ...z.toJSONSchema(action.input, { io: 'input' }), type: 'object' },
    prepare(input) {
      const checked = action.input.parse(input);
      return (operation) => action.run(checked, operation);
    },
  };
}

// ===============================================================
// == Tools: the seam itself

/**
 * Join one engine and one host into the tools an agent sees, one per action.
 *
 * Harnesses such as Claude Code grant permission per tool. Separate tools let a
 * user allow `git_deliver_status` without also allowing `git_deliver_push`.
 */
export function createDeliverTools<Scope>({
  engine,
  host,
  onUnexpectedError,
}: {
  engine: DeliverEngine<Scope>;
  host: DeliverHost<Scope>;
  /**
   * Receives unexpected errors with the name of the tool, but no cancelled call. The agent sees only
   * a code, since they can contain credentials.
   */
  onUnexpectedError?: (error: unknown, tool: string) => void;
}): Tool[] {
  return Object.entries(engine).map(([name, action]) => ({
    name: `git_deliver_${name}`,
    description:
      action.effect === 'read'
        ? action.description
        : `${action.description} After "unknown" or "partial", inspect the current state before retrying.`,
    inputSchema: action.inputSchema,
    readOnly: action.effect === 'read',
    hasFailed,

    async invoke(input, { workspace, signal }): Promise<DeliverResult> {
      const { effect } = action;
      const run = action.prepare(input);

      let mutating = false;
      let withdrawn: string | undefined;
      let finished = false;
      function withdraw(reason: string): never {
        withdrawn = reason;
        throw new DeliverFailure('AUTHORIZATION_WITHDRAWN', reason);
      }
      function requireOpen(): void {
        if (finished) throw new Error('The action already returned its result.');
        if (withdrawn !== undefined) withdraw(withdrawn);
        signal.throwIfAborted();
      }
      try {
        signal.throwIfAborted();
        const opening = await host.authorize({ action: name, effect, workspace }, signal);
        if (!opening.allowed) {
          return { status: 'blocked', code: 'NOT_AUTHORIZED', message: opening.reason };
        }
        const result = await run({
          scope: opening.scope,
          workspace,
          signal,
          async beforeMutation(mutation) {
            if (effect === 'read') throw new Error(`The read action "${name}" tried to mutate.`);
            requireOpen();
            const grant = await host.authorize(
              { action: name, effect, workspace, mutation },
              signal,
            );
            requireOpen(); // < The state may have changed while the host decided.
            if (!grant.allowed) withdraw(grant.reason);
            if (grant.scopeId !== opening.scopeId)
              withdraw('The approved scope changed during delivery.');
            mutating = true;
          },
        });
        // > An engine may catch the withdrawal. Its result must still tell the agent about it.
        return withdrawn === undefined ? result : { ...result, ...withdrawal(withdrawn, mutating) };
      } catch (error) {
        if (withdrawn !== undefined) return withdrawal(withdrawn, mutating);
        const status = mutating ? 'unknown' : 'failure';
        if (error instanceof DeliverFailure && !signal.aborted)
          return { status, code: error.code, message: error.message };
        if (signal.aborted) return { status, code: 'CANCELLED' };
        onUnexpectedError?.(error, `git_deliver_${name}`);
        return { status, code: 'UNEXPECTED_ERROR', message: UNEXPECTED };
      } finally {
        finished = true;
      }
    },
  }));
}

/** What an agent reads about an error that nobody expected. */
export const UNEXPECTED = "An unexpected error. Its details are in the server's log.";

function withdrawal(reason: string, mutating: boolean): DeliverResult {
  return {
    status: mutating ? 'partial' : 'blocked',
    code: 'AUTHORIZATION_WITHDRAWN',
    message: reason,
  };
}
