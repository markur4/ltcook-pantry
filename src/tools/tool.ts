/** What every pantry tool receives, whichever harness or transport calls it. */
export interface ToolContext {
  /** Absolute path of the checkout the call concerns. */
  workspace: string;
  signal: AbortSignal;
}

/** A harness-neutral tool. Transports such as MCP adapt this shape and add no behavior. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for an object. `invoke` validates again, because transports may not. */
  inputSchema: { type: 'object'; [keyword: string]: unknown };
  readOnly: boolean;
  invoke(input: unknown, context: ToolContext): Promise<object>;
}
