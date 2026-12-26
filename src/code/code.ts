/** The structure of a source file: what it declares, where each name stands, and what it imports. */
import { readLines } from './lines.js';
import { readPython } from './python.js';
import { readScript } from './script.js';

/** `field` is a member that holds data, such as a property of a class or of an interface. */
export type BlockKind = 'function' | 'class' | 'type' | 'value' | 'field' | 'test';

/** Something that a file declares, with its first and last line, counted from 1. */
export interface Block {
  name: string;
  /** With what it stands in, such as `Order.save`. */
  path: string;
  kind: BlockKind;
  start: number;
  end: number;
  /** The declaration without its body, on one line. */
  signature: string;
  /** What a class extends or implements. */
  bases: string[];
  /** Whether the code keeps it from others: not exported, or private. */
  inner?: boolean;
  /** How many other signatures stand before a function. In TypeScript, callers see only those. */
  overloads?: number;
  /** Whether TypeScript has to work out what it returns, because the code does not name it. */
  inferred?: boolean;
}

/** One place of a name in the code. */
export interface Use {
  name: string;
  line: number;
  /** `key` is the name of a part of some object, or of an argument, which nothing here declares. */
  kind: 'definition' | 'call' | 'import' | 'use' | 'key';
  /** What stands before the dot, such as `this.store`. Empty when that is no plain name. */
  of?: string;
  /** Whether an object gets it under its own name, as in `{ save }`, so that `x.save` can mean it. */
  held?: boolean;
}

/** `name` is `*` when the whole module is meant, and `default` for a default export. */
export interface Import {
  local: string;
  name: string;
  module: string;
  line: number;
  /** Whether other files can import it from here. */
  exported: boolean;
}

/** A name that is known between the first and the last line of a scope. */
interface Bound {
  name: string;
  start: number;
  end: number;
}

/** A parameter, a variable or a function inside of a function. */
export interface Local extends Bound {
  /** Where it is set. */
  line: number;
  /** Whether it was taken out of some object, so that it can mean anything. */
  taken?: boolean;
  /** What it was taken out of, and its name there, as in `const { save: keep } = store`. */
  from?: { of: string; name: string } | undefined;
}

export interface Code {
  /** `lines` when no parser knows the language and only its lines were read. */
  read: 'parsed' | 'lines';
  /** Whether the file says with `export` what others can use. Python and CommonJS do not. */
  exports?: boolean;
  /** Whether it is TypeScript, where a class has to declare every field. */
  typed?: boolean;
  /** In the order of the file, so that an outer block comes before an inner one. */
  blocks: Block[];
  /** Every name, by its position in the text. */
  uses: Map<number, Use>;
  /** Start and end of every comment. */
  comments: [start: number, end: number][];
  imports: Import[];
  /** `export { name as as }` of something that the file has itself, with the lines of the statement. */
  renames: { name: string; as: string; start: number; end: number }[];
  locals: Local[];
  /** The class of a variable, or the function that made it, where the code names it. */
  types: (Bound & { type: string })[];
}

export const noCode = (read: Code['read']): Code => ({
  ...{ read, blocks: [], uses: new Map(), comments: [] },
  ...{ imports: [], renames: [], locals: [], types: [] },
});

const script = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
const python = /\.pyi?$/i;
const other =
  /\.(?:c|cc|cpp|cxx|h|hh|hpp|cs|dart|ex|exs|go|groovy|java|jl|kt|kts|lua|php|pl|pm|ps1|psm1|r|rb|rs|scala|sh|bash|zsh|swift)$/i;

type Language = 'script' | 'python' | 'other';

/** The language of a file, or nothing when it holds no code. Templates of chezmoi end in `.tmpl`. */
export function languageOf(file: string, start = ''): Language | undefined {
  const name = file.replace(/\.tmpl$/i, '');
  if (script.test(name)) return 'script';
  if (python.test(name)) return 'python';
  if (other.test(name)) return 'other';
  if (/\.[^./\\]+$/.test(name)) return undefined;
  const program = /^#!.*?\b(python|node|bun|deno|(?:ba|z|da|k)?sh)[\d.]*\b/.exec(start)?.[1];
  if (!program) return undefined;
  if (program === 'python') return 'python';
  return program.endsWith('sh') ? 'other' : 'script';
}

/** A longer file is read by its lines only. Nobody wrote it by hand. */
const LONGEST = 512 * 1024;

/** Returns nothing for a file that holds no code. */
export function readCode(file: string, text: string): Code | undefined {
  const language = languageOf(file, text.slice(0, 200));
  if (!language) return undefined;
  if (language !== 'other' && text.length <= LONGEST) {
    try {
      const code = language === 'python' ? readPython(text) : readScript(file, text);
      code.blocks.sort((a, b) => a.start - b.start || b.end - a.end);
      return code;
    } catch (error) {
      // > A parser refuses broken code, and very deep code overflows the stack.
      if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
    }
  }
  return readLines(file, text);
}

/** The innermost block around a line, among those that fit. */
export function blockAt(
  { blocks }: Code,
  line: number,
  fits: (block: Block) => boolean = () => true,
): Block | undefined {
  let best: Block | undefined;
  for (const block of blocks) {
    if (block.start > line) break;
    if (block.end >= line && fits(block) && (!best || size(block) <= size(best))) best = block;
  }
  return best;
}

const size = ({ start, end }: Block) => end - start;

/** Tells the line of a position in a text, counted from 1. */
export function lineCounter(text: string): (position: number) => number {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return (position) => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= position) low = middle;
      else high = middle;
    }
    return low + 1;
  };
}

/** A signature is cut after so many characters. Agents searched for the rest of a shorter one. */
export const LONGEST_SIGNATURE = 400;

/** Puts several lines on one, and shortens them. */
export function oneLine(text: string, most = 200): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 3)}...` : line;
}

/** The class in an annotation such as `Store`, `"Store"`, `Optional[Store]` or `Pick<Store, 'save'>`. */
export function classIn(annotation: string): string | undefined {
  const parts = annotation
    .replace(/["'\s]/g, '')
    .replace(/^(?:typing\.)?(?:Optional|Annotated|Final|ClassVar|type|Type)\[([^,]*).*\]$/, '$1')
    .replace(
      /^(?:Pick|Omit|Partial|Required|Readonly|Promise|Awaited|NonNullable)<([^,]*).*>$/,
      '$1',
    )
    .split('|')
    .filter((part) => !/^(?:None|null|undefined)$/.test(part));
  const [only = ''] = parts;
  // > `Store<T>` and `Store[T]` are a `Store`, but `Store[]` is a list.
  const name = /^([\p{L}_$][\p{L}\p{N}_$.]*)(?:<.+>|\[.+\])?$/u.exec(only)?.[1];
  return parts.length === 1 ? name : undefined;
}
