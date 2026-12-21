/** What the hooks share that add one line after a tool call, at most once in a session. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as z from 'zod';

const event = z.object({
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

/** What Claude Code sends to a PostToolUse hook, as far as it is needed here. */
export type HookEvent = z.infer<typeof event>;

export const readEvent = (input: string): HookEvent => event.parse(JSON.parse(input));

/** A shell command that searches. */
export const SEARCH = /^(?:git\s+grep|grep|rg)\s/;

/** !! The record also holds the description of every tool, so only a call counts. */
const hasCalled = (transcript: string, tool: string) =>
  new RegExp(`"type":"tool_use","id":"[^"]*","name":"[^"]*${tool}"`).test(
    readFileSync(transcript, 'utf8'),
  );

/**
 * The mark of a hint in this session, for `setMark`. Nothing when the session has had the hint, or when
 * its agent has called the tool already.
 * @param marks The folder that remembers the sessions.
 */
export function openMark(
  marks: string,
  name: string,
  { session_id, transcript_path }: Pick<HookEvent, 'session_id' | 'transcript_path'>,
  tool: string,
): string | undefined {
  const mark = path.join(marks, `${name}-${session_id}`);
  if (existsSync(mark)) return undefined;
  if (!transcript_path || !hasCalled(transcript_path, tool)) return mark;
  setMark(mark);
  return undefined;
}

/** Two commands can end at the same moment, so only the one that creates the file gets the line. */
export function setMark(mark: string): boolean {
  try {
    writeFileSync(mark, '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
