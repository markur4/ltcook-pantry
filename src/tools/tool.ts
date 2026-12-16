/** What every pantry tool receives, whichever harness or transport calls it. */
export interface ToolContext {
  /** Absolute path of the checkout the tool was opened for. */
  workspace: string;
  signal: AbortSignal;
}

/** A harness-neutral tool. Transports such as MCP only translate it. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for an object. `invoke` validates again, because transports may not. */
  inputSchema: { type: 'object'; [keyword: string]: unknown };
  readOnly: boolean;
  /** Whether the model sees the description from the start, where a harness would hide it. */
  alwaysVisible?: boolean;
  /** Text reaches the agent as it is. An object reaches it as JSON. */
  invoke(input: unknown, context: ToolContext): Promise<object | string>;
}
