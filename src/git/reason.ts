/** The reason that a Git command gave for its failure, worded for the agent. */
import { excerpt, inItsTime, type RunResult } from '../place/run.js';

/** Why a Git command failed, and never empty: a command that ran out of time printed nothing. */
export function gitReason(result: RunResult): string {
  if (result.timedOut) return `Git did not finish ${inItsTime(result)}.`;
  return excerpt(result) || `exit status ${result.code}`;
}
