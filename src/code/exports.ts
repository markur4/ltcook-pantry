/** Checks a list of declarations against the text, without the parser that made the list. */
import { lineCounter, type Code } from './code.js';

const NAME = String.raw`([\p{L}_$][\p{L}\p{N}_$]*)`;
const declared = new RegExp(
  String.raw`^export\s+(?:(?:default|declare|abstract|async|const(?=\s+enum\b))\s+)*` +
    String.raw`(?:function\b\s*\*?|(?:class|const|let|var|interface|type|enum|namespace|module)\s)\s*` +
    NAME,
  'u',
);

/** The names that one `export` gives to other files, as far as its text tells them. */
function namesAt(statement: string): string[] | undefined {
  const several = /^export\s+(?:type\s+)?\{([^}]*)\}/.exec(
    statement.replace(/^export\{/, 'export {'),
  );
  if (several)
    return several[1]!
      .replace(/\/\*.*?\*\/|\/\/[^\n]*/gs, '')
      .split(',')
      .map((each) =>
        each
          .trim()
          .split(/\s+/)
          .at(-1)!
          .replace(/^["']|["']$/g, ''),
      )
      .filter(Boolean);
  const all = new RegExp(String.raw`^export\s*(?:type\s*)?\*(?:\s*as\s+${NAME})?`, 'u').exec(
    statement,
  );
  if (all) return [all[1] ?? '*'];
  if (/^export\s+default\b/.test(statement)) return ['default'];
  const name = declared.exec(statement)?.[1];
  return name === undefined ? undefined : [name];
}

/**
 * How many lines of a script begin with `export`, and which of them share something that the list of
 * its declarations does not call exported. A line of a longer text can look like that too.
 */
export function checkExports(
  text: string,
  { blocks, imports, renames, comments }: Code,
): { count: number; missing: number[] } {
  const open = blocks.filter(({ name, path, inner }) => name === path && !inner);
  const names = new Set([
    ...open.map(({ name }) => name),
    ...imports.filter(({ exported }) => exported).map(({ local }) => local),
    ...renames.map(({ as }) => as),
  ]);
  const lineAt = lineCounter(text);
  const missing: number[] = [];
  let count = 0;
  for (const { index } of text.matchAll(/^export(?=[\s{*=])/gm)) {
    if (comments.some(([start, end]) => start <= index && index < end)) continue;
    // > Long enough for a list of names over many lines.
    const own = namesAt(text.slice(index, index + 20_000));
    if (own?.length === 0) continue;
    count++;
    const line = lineAt(index);
    // > `export const { a, b } = c` names nothing directly, but its declarations start on this line.
    const isListed = own
      ? own.every((name) => names.has(name))
      : open.some(({ start }) => start === line);
    if (!isListed) missing.push(line);
  }
  return { count, missing };
}
