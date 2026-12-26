/** Checks a list of declarations against the text, without the parser that made the list. */
import { lineCounter, type Block, type Code } from './code.js';

const NAME = String.raw`([\p{L}_$][\p{L}\p{N}_$]*)`;
const declared = new RegExp(
  String.raw`^export\s+(?:(?:default|declare|abstract|async|const(?=\s+enum\b))\s+)*` +
    String.raw`(?:function\b(?:\s*\*)?|(?:class|const|let|var|interface|type|enum|namespace|module)\s)\s*` +
    NAME,
  'u',
);

/** What one `export` gives to other files, as far as its text tells. */
interface Shared {
  names: string[];
  /** Whether it declares them itself, so that their declarations stand on its line. */
  declares?: boolean;
}

function sharedAt(statement: string): Shared | undefined {
  const several = /^export\s*(?:type\s*)?\{([^}]*)\}/.exec(statement);
  if (several) {
    const each = several[1]!.replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, '').split(',');
    const names = each.map((one) => /(?:"[^"]*"|'[^']*'|\S+)$/.exec(one.trim())?.[0] ?? '');
    return { names: names.map((name) => name.replace(/^["']|["']$/g, '')).filter(Boolean) };
  }
  const all = new RegExp(String.raw`^export\s*(?:type\s*)?\*(?:\s*as\s+${NAME})?`, 'u').exec(
    statement,
  );
  if (all) return { names: [all[1] ?? '*'] };
  if (/^export\s+default\b/.test(statement)) return { names: ['default'], declares: true };
  const name = declared.exec(statement)?.[1];
  return name === undefined ? undefined : { names: [name], declares: true };
}

/**
 * How many lines of a script begin with `export`, and which of them share something that the list of
 * its declarations does not call exported. A line of a longer text can look like that too.
 */
export function checkExports(
  text: string,
  { blocks, imports, renames, comments }: Code,
): { count: number; missing: number[] } {
  const open = new Map<string, Block[]>();
  for (const block of blocks)
    if (block.name === block.path && !block.inner)
      open.set(block.name, [...(open.get(block.name) ?? []), block]);
  const starts = new Set([...open.values()].flat().map(({ start }) => start));
  const passed = imports.filter(({ exported }) => exported);
  const names = new Set([
    ...open.keys(),
    ...passed.map(({ local }) => local),
    ...renames.map(({ as }) => as),
  ]);
  // > A longer text can repeat an export that the file has, so the lines are compared too.
  const holds = (line: number) => (each: { start: number; end: number }) =>
    each.start <= line && line <= each.end;
  const isDeclared = (name: string, line: number) =>
    (open.get(name) ?? []).some((each) => each.overloads !== undefined || holds(line)(each)) ||
    renames.some((each) => each.as === name && holds(line)(each)) ||
    passed.some((each) => each.local === name && each.line === line);
  const lineAt = lineCounter(text);
  const missing: number[] = [];
  let count = 0;
  for (const { index } of text.matchAll(/^export(?=[\s{*=])/gm)) {
    if (comments.some(([start, end]) => start <= index && index < end)) continue;
    // > Long enough for a list of names over many lines.
    const own = sharedAt(text.slice(index, index + 20_000));
    count++;
    const line = lineAt(index);
    // > `export const { a, b } = c` names nothing directly, but its declarations start on this line.
    const isListed = own
      ? own.names.every((name) =>
          own.declares || name === '*' ? isDeclared(name, line) : names.has(name),
        )
      : starts.has(line) || passed.some((each) => each.line === line);
    if (!isListed) missing.push(line);
  }
  return { count, missing };
}
