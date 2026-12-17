/** A file that a parser cannot read. The message reaches the agent. */
export class InspectParseError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
