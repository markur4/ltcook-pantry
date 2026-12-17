import { Refusal, type Tool } from '../src/tools/tool.js';

/** A tool whose refusals come back as answers, for tests about what the agent reads. */
export const answering = (tool: Tool): Tool => ({
  ...tool,
  invoke: (input, context) =>
    tool.invoke(input, context).catch((error: unknown) => {
      if (error instanceof Refusal) return error.answer;
      throw error;
    }),
});
