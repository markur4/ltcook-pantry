/** What the hooks share that add one line after a tool call, at most once in a session. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** What Claude Code sends to a PostToolUse hook, as far as it is needed here. */
export interface HookEvent {
  cwd: string;
  session_id: string;
  transcript_path?: string | undefined;
  tool_name: string;
  tool_input: {
    pattern?: string | undefined;
    path?: string | undefined;
    command?: string | undefined;
  };
}

/**
 * Reads the input of a hook. The agent waits for it, and a library for schemas alone would take a quarter of the
 * time, so the few fields are checked by hand.
 */
export function readEvent(input: string): HookEvent {
  const fieldsOf = (value: unknown, name: string) => {
    if (typeof value !== 'object' || value === null) throw new Error(`${name} has no fields.`);
    const fields = value as Record<string, unknown>;
    return (field: string): string | undefined => {
      const text = fields[field];
      if (text === undefined || typeof text === 'string') return text;
      throw new Error(`${field} in ${name} is no text.`);
    };
  };
  const sent: unknown = JSON.parse(input);
  const field = fieldsOf(sent, 'The input of the hook');
  const given = fieldsOf((sent as { tool_input?: unknown }).tool_input, 'tool_input');
  const needed = (name: string, pattern: RegExp) => {
    const text = field(name);
    if (text !== undefined && pattern.test(text)) return text;
    throw new Error(`The input of the hook has no usable ${name}.`);
  };
  return {
    cwd: needed('cwd', /./),
    session_id: needed('session_id', /^[\w-]+$/), // < Becomes the name of a file.
    transcript_path: field('transcript_path'),
    tool_name: needed('tool_name', /./),
    tool_input: { pattern: given('pattern'), path: given('path'), command: given('command') },
  };
}

/** A shell command that searches. */
export const SEARCH = /^(?:git\s+grep|grep|rg)\s/;

/** !! The record also holds the description of every tool, so only a call counts. */
const hasCalled = (transcript: string, tool: string) =>
  new RegExp(`"type":"tool_use","id":"[^"]*","name":"[^"]*${tool}"`).test(
    readFileSync(transcript, 'utf8'),
  );

/**
 * The mark of a hint in this session, for `isFirst`. Nothing when the session has had the hint.
 * @param marks The folder that remembers the sessions.
 */
export function markOf(
  marks: string,
  name: string,
  { session_id }: Pick<HookEvent, 'session_id'>,
): string | undefined {
  const mark = path.join(marks, `${name}-${session_id}`);
  return existsSync(mark) ? undefined : mark;
}

/**
 * Whether the hint may be shown, which is so at most once. An agent that has called the tool already
 * does not need it. The record of a session can have many megabytes, so ask this last.
 */
export function isFirst(
  mark: string,
  { transcript_path }: Pick<HookEvent, 'transcript_path'>,
  tool: string,
): boolean {
  const isKnown = Boolean(transcript_path && hasCalled(transcript_path, tool));
  try {
    // > Two commands can end at the same moment, so only the one that creates the file gets the line.
    writeFileSync(mark, '', { flag: 'wx' });
  } catch {
    return false;
  }
  return !isKnown;
}
