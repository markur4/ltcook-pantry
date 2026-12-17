/** What the hooks share that add one line after a tool call, at most once in a session. */
import { readFileSync, writeFileSync } from 'node:fs';
import * as z from 'zod';

/** What Claude Code sends to a PostToolUse hook, as far as it is needed here. */
export const event = z.object({
  cwd: z.string().min(1),
  session_id: z.string().regex(/^[\w-]+$/),
  transcript_path: z.string().optional(),
  tool_name: z.string(),
  tool_input: z.object({
    pattern: z.string().optional(),
    path: z.string().optional(),
    command: z.string().optional(),
  }),
});

/** !! The record also holds the description of every tool, so only a call counts. */
export const hasCalled = (transcript: string, tool: string) =>
  new RegExp(`"type":"tool_use","id":"[^"]*","name":"[^"]*${tool}"`).test(
    readFileSync(transcript, 'utf8'),
  );

/** Two commands can end at the same moment, so only the one that creates the file gets the line. */
export function setMark(mark: string): boolean {
  try {
    writeFileSync(mark, '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
