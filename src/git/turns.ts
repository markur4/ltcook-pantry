/** Runs actions one after another, and ends one with a result that the agent should see. */
import type { DeliverResult } from '../deliver/seam.js';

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
