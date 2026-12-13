/**
 * The Deliver seam: the contract between an agent-facing `deliver` tool and the
 * two parts that will change independently behind it.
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
  | 'failure' // < Nothing was changed.
  | 'partial' // < Some steps finished and a later one did not.
  | 'blocked' // < The host refused. Nothing was changed.
  | 'pending' // < Work continues elsewhere, such as a merge queue.
  | 'unknown'; // < A change may have taken effect. Check before retrying.

export interface DeliverResult {
  status: DeliverStatus;
  /** Stable, machine-readable reason. */
  code?: string;
  message?: string;
  data?: Readonly<Record<string, unknown>>;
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
  signal: AbortSignal;
  /** Await this immediately before each change. It throws when the host no longer allows it. */
  beforeMutation(mutation: string): Promise<void>;
}

export interface DeliverAction<Scope> {
  description: string;
  effect: DeliverEffect;
  inputSchema: object;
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
    inputSchema: z.toJSONSchema(action.input, { io: 'input' }),
    prepare(input) {
      const checked = action.input.parse(input);
      return (operation) => action.run(checked, operation);
    },
  };
}

// ===============================================================
// == Tool: the seam itself

class AuthorizationWithdrawn extends Error {}

/** Join one engine and one host into the tool an agent sees. */
export function createDeliverTool<Scope>({
  engine,
  host,
  onUnexpectedError,
}: {
  engine: DeliverEngine<Scope>;
  host: DeliverHost<Scope>;
  /** Receives errors the agent only sees as a code, since they can contain credentials. */
  onUnexpectedError?: (error: unknown) => void;
}): Tool {
  const actions = new Map(Object.entries(engine));
  if (!actions.size) throw new Error('A Deliver engine needs at least one action.');
  const request = z.strictObject({
    action: z.enum([...actions.keys()]),
    input: z.record(z.string(), z.unknown()).default({}),
  });

  return {
    name: 'deliver',
    description: [
      'Deliver repository changes within the current approval. Actions:',
      ...[...actions].map(
        ([name, { effect, description }]) => `- ${name} (${effect}): ${description}`,
      ),
      'After "unknown" or "partial", inspect the current state before retrying.',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...actions.keys()] },
        // > Clients need one object at the top level. The matching pair is checked on invocation.
        input: { anyOf: [...actions.values()].map(({ inputSchema }) => inputSchema) },
      },
      required: ['action'],
      additionalProperties: false,
    },
    readOnly: [...actions.values()].every(({ effect }) => effect === 'read'),

    async invoke(raw, { workspace, signal }): Promise<DeliverResult> {
      const { action: name, input } = request.parse(raw);
      const action = actions.get(name)!;
      const { effect } = action;
      const run = action.prepare(input);

      signal.throwIfAborted();
      const opening = await host.authorize({ action: name, effect, workspace }, signal);
      if (!opening.allowed) {
        return { status: 'blocked', code: 'NOT_AUTHORIZED', message: opening.reason };
      }

      let mutating = false;
      try {
        return await run({
          scope: opening.scope,
          signal,
          async beforeMutation(mutation) {
            if (effect === 'read') throw new Error(`The read action "${name}" tried to mutate.`);
            signal.throwIfAborted();
            const grant = await host.authorize(
              { action: name, effect, workspace, mutation },
              signal,
            );
            signal.throwIfAborted();
            if (!grant.allowed) throw new AuthorizationWithdrawn(grant.reason);
            if (grant.scopeId !== opening.scopeId)
              throw new AuthorizationWithdrawn('The approved scope changed during delivery.');
            mutating = true;
          },
        });
      } catch (error) {
        if (error instanceof AuthorizationWithdrawn) {
          return {
            status: mutating ? 'partial' : 'blocked',
            code: 'AUTHORIZATION_WITHDRAWN',
            message: error.message,
          };
        }
        onUnexpectedError?.(error);
        return {
          status: mutating ? 'unknown' : 'failure',
          code: signal.aborted ? 'CANCELLED' : 'ENGINE_ERROR',
        };
      }
    },
  };
}
