/** What every pantry tool receives, whichever harness or transport calls it. */
export interface ToolContext {
  /** Absolute path of the checkout the tool was opened for. */
  workspace: string;
  signal: AbortSignal;
}

/**
 * A call that a tool cannot carry out, for a reason that the agent can act on. The agent reads its
 * message, and a transport marks it as an error. A call is refused when nothing of it could be read,
 * such as a missing file. A search without a match is an answer, and so is a name that nothing declares.
 */
export class Refusal extends Error {
  /** @param answer What the agent reads. An object reaches it as JSON. */
  constructor(readonly answer: object | string) {
    super(typeof answer === 'string' ? answer : JSON.stringify(answer));
  }
}

/** What an agent reads about a part that was refused, beside the parts with an answer. */
export function reasonOf(error: unknown): string {
  if (error instanceof Refusal) return error.message;
  throw error;
}

/** A picture that a tool shows the agent. */
export interface ToolImage {
  data: Uint8Array;
  mimeType: 'image/png';
}

/**
 * An answer with pictures. It reaches the agent as its text, followed by its images. A class, so
 * that a transport can tell it from an object answer, which reaches the agent as JSON.
 */
export class ImageAnswer {
  constructor(
    /** What the agent reads about the images, such as their size. */
    readonly text: string,
    readonly images: readonly ToolImage[],
  ) {}
}

/** A harness-neutral tool. Transports such as MCP only translate it. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for an object. `invoke` validates again, because transports may not. */
  inputSchema: { type: 'object'; [keyword: string]: unknown };
  readOnly: boolean;
  /**
   * For a tool that is not read-only: it only adds new files, never changes or removes one of the
   * user's, and reaches nothing outside the computer. A host may then run it without asking.
   */
  addsOnly?: boolean;
  /** Whether the model sees the description from the start, where a harness would hide it. */
  alwaysVisible?: boolean;
  /**
   * Text reaches the agent as it is. An object reaches it as JSON. An `ImageAnswer` reaches it as
   * its text and its images. Throws a `Refusal`.
   */
  invoke(input: unknown, context: ToolContext): Promise<object | string>;
  /** Whether an answer says that the call did not reach its goal, for a tool that returns such answers. */
  hasFailed?(answer: object | string): boolean;
}
