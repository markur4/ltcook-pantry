/** Reads code without a parser: a line declares something, and its block goes by the indentation. */
import { noCode, oneLine, type Block, type BlockKind, type Code } from './code.js';

const modifiers =
  '(?:(?:export|default|public|private|protected|internal|static|final|abstract|sealed|async|' +
  'override|open|data|pub(?:\\([^)]*\\))?|unsafe|extern(?:\\s+"[^"]*")?|inline|virtual|partial|' +
  'readonly|suspend|local|declare|implicit|case|mut)\\s+)*';
const keywords: [BlockKind, RegExp][] = [
  [
    'class',
    new RegExp(
      `^\\s*${modifiers}(?:class|interface|struct|enum|trait|impl|record|object|protocol|extension|` +
        'namespace|module|defmodule|mod|union|actor)(?!\\w)\\s*(?:<[^>]*>\\s*)?([\\p{L}_$][\\p{L}\\p{N}_$.:]*)',
      'u',
    ),
  ],
  ['type', new RegExp(`^\\s*${modifiers}(?:type|typedef)\\s+([\\p{L}_$][\\p{L}\\p{N}_$]*)`, 'u')],
  [
    'function',
    new RegExp(
      `^\\s*${modifiers}(?:function|func|fun|fn|def|defp|sub|macro_rules!)(?!\\w)\\s*(?:<[^>]*>\\s*)?` +
        // > Go names the receiver first, as in `func (o *Order) Save()`.
        '(?:\\(\\s*\\w*\\s*\\*?\\w+[^)]*\\)\\s*)?(?:self\\.)?([\\p{L}_$][\\p{L}\\p{N}_$:.-]*[?!]?)',
      'u',
    ),
  ],
];
/** `save() {` in a shell. */
const shell: [BlockKind, RegExp][] = [
  ['function', /^\s*(?:function\s+)?([\w:.-]+)\s*\(\)\s*(?:\{|\(|$)/],
  ['function', /^\s*function\s+([\w:.-]+)/],
];
/** A function of C, C++, C# or Java has no word of its own: a type, a name and parameters. */
const method =
  /^\s*(?:@\w+\s+)?(?:[\w:.]+(?:<[^()=]*>)?(?:\[\])?[\s*&]+)+([\w:~]+)\s*\([^;=]*(?:\)[^;=]*)?\{?\s*(?:\}|;)?\s*$/;
const typed: [BlockKind, RegExp][] = [...keywords, ['function', method]];

/** How the language of a file declares things. */
function patternsOf(file: string): readonly [BlockKind, RegExp][] {
  const extension = /\.(\w+)(?:\.tmpl)?$/i.exec(file)?.[1]?.toLowerCase() ?? 'sh';
  if (/^(?:ba|z)?sh$/.test(extension)) return shell;
  return /^(?:c|cc|cpp|cxx|h|hh|hpp|cs|dart|groovy|java)$/.test(extension) ? typed : keywords;
}
/** Words that look like the type or the name of a method. */
const statement =
  /^\s*(?:return|if|else|elif|for|foreach|while|switch|case(?!\s+(?:class|object)\b)|do|try|catch|new|throw|await|yield|using|import|package|goto|delete|echo|exec|sudo|then|print|printf|source|eval|assert|co_return|co_await)\b/;
const comment = /^\s*(?:\/\/|\/\*|\*(?!\w)|#(?!\s*(?:define|include|if|endif)\b)|--|;|<#|%)/;
const closing = /^\s*(?:[)}\]]|end\b|fi\b|done\b|esac\b)/;
/** Goes on with a block, though it stands as far left as its start. */
const goesOn =
  /^\s*(?:\{|\).*[{:]\s*$|(?:public|private|protected)\s*:|#(?:if|else|endif|define)\b|where\b)/;

const indentOf = (line: string) => line.length - line.trimStart().length;

export function readLines(file: string, text: string): Code {
  const code = noCode('lines');
  const patterns = patternsOf(file);
  const lines = text.split('\n');
  let position = 0;
  const open: Block[] = [];
  lines.forEach((line, at) => {
    const start = position;
    position += line.length + 1;
    if (comment.test(line)) {
      code.comments.push([start, start + line.length]);
      return;
    }
    const found = patterns !== shell && statement.test(line) ? undefined : declared(line, patterns);
    if (!found) return;
    const { kind, name } = found;
    const end = endOf(lines, at);
    while (open.length > 0 && open.at(-1)!.end <= at) open.pop();
    const path = [...(open.length > 0 ? [open.at(-1)!.path] : []), name].join('.');
    const signature = oneLine(line.replace(/\s*\{\s*\}?\s*$/, ''));
    const block = { name, path, kind, start: at + 1, end, signature, bases: [] };
    code.blocks.push(block);
    code.uses.set(start + line.indexOf(name), { name, line: at + 1, kind: 'definition' });
    if (end > at + 1) open.push(block);
  });
  return code;
}

function declared(
  line: string,
  patterns: readonly [BlockKind, RegExp][],
): { kind: BlockKind; name: string } | undefined {
  for (const [kind, pattern] of patterns) {
    const name = pattern.exec(line)?.[1]?.replace(/[:.]+$/, '');
    // > `fn new` and `def delete` name a function. `else if (` only looks like a method.
    if (name && (pattern !== method || !statement.test(name))) return { kind, name };
  }
  return undefined;
}

/** The last line of the block that starts at a line, counted from 1. */
function endOf(lines: readonly string[], start: number): number {
  const outer = indentOf(lines[start]!);
  let end = start;
  for (let at = start + 1; at < lines.length; at++) {
    const line = lines[at]!;
    if (!line.trim()) continue;
    if (indentOf(line) <= outer && !goesOn.test(line)) return closing.test(line) ? at + 1 : end + 1;
    end = at;
  }
  return end + 1;
}
