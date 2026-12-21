/** How a tool call that changes something ends, and the failures that carry the reason. */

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

/** What an agent reads about an error that nobody expected. */
export const UNEXPECTED = "An unexpected error. Its details are in the server's log.";
