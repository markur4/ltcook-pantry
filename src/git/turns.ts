/** Runs actions one after another, and ends one with a result that the agent should see. */
import { DeliverFailure, type DeliverResult } from '../tools/outcome.js';

/** Ends an action with a result the agent should see. */
export class Stop extends Error {
  constructor(readonly result: DeliverResult) {
    super(result.code);
  }
}

export function stop(status: DeliverResult['status'], code: string, message: string): never {
  throw new Stop({ status, code, message });
}

/**
 * The code and the message of a failure that somebody expected and worded for agents. Any other error
 * gives nothing, because it can contain credentials: log it, and show `UNEXPECTED` in its place.
 */
export function expectedFailure(
  error: unknown,
): Pick<DeliverResult, 'code' | 'message'> | undefined {
  if (error instanceof Stop) return { code: error.result.code, message: error.result.message };
  if (error instanceof DeliverFailure) return { code: error.code, message: error.message };
  return undefined;
}

/**
 * Runs one action after another and turns a `Stop` into its result. Agents call tools in
 * parallel, and two changes in one repository would mix.
 */
export function createTurns() {
  let previous: Promise<unknown> = Promise.resolve();
  return (signal: AbortSignal, work: () => Promise<DeliverResult>): Promise<DeliverResult> => {
    const current = previous.then(async () => {
      signal.throwIfAborted();
      try {
        return await work();
      } catch (error) {
        if (error instanceof Stop) return error.result;
        throw error;
      }
    });
    previous = current.catch(() => {});
    return current;
  };
}
