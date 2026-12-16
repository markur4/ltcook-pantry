/** Tells what a name is at the place where it stands, such as a symbol in backticks or a word of prose. */
import { posix } from 'node:path';
import type { Code } from '../code/code.js';
import type { Source } from '../code/repository.js';

/** `heading` is a link to a heading of a document, `address` one to the web. */
export type Kind = 'symbol' | 'prose' | 'path' | 'heading' | 'address';

const isDocument = (file: string) => /\.(?:md|mdx|markdown|rst|adoc|txt)$/i.test(file);

/** A name that nobody writes in a sentence: `save_order`, `saveOrder` or `--save-order`. */
const codeLike = /[\p{L}\p{N}]_[\p{L}\p{N}]|^\p{Ll}[\p{Ll}\p{N}]*\p{Lu}|^--\p{L}/u;

interface Text {
  lines: string[];
  /** Where each line starts. */
  starts: number[];
  /** The lines of a document between ``` and ```, by their position. */
  fenced: ReadonlySet<number>;
}

export class Kinds {
  /** What folders are called, and files without their ending. */
  private readonly named = new Set<string>();
  private readonly endings = new Set<string>();
  private readonly byFile: ReadonlyMap<string, Source>;
  private readonly texts = new Map<string, Text>();

  /** @param sources What people wrote. */
  constructor(
    sources: readonly Source[],
    private readonly codeOf: (file: string) => Code | undefined,
  ) {
    this.byFile = new Map(sources.map((source) => [source.file, source]));
    for (const { file } of sources) {
      const ending = posix.extname(file);
      if (ending) this.endings.add(ending);
      for (const part of file.split('/')) this.named.add(part);
      this.named.add(posix.basename(file, ending));
    }
  }

  /**
   * What the first place of the name in a line is. A web address counts only when the line has
   * nothing else. `declared` is a name of the code that no sentence uses as a word.
   */
  of(file: string, line: number, pattern: RegExp, declared?: string): Kind {
    const { lines, starts } = this.textOf(file);
    const own = lines[line - 1] ?? '';
    // > A name of several words can go on in the next line.
    const text = `${own}\n${lines[line] ?? ''}`;
    let kind: Kind | undefined;
    for (const { index, 0: match } of text.matchAll(pattern)) {
      if (index > own.length) break;
      kind = this.at(file, line, { text, index, match, start: starts[line - 1]! }, declared);
      if (kind !== 'address') return kind;
    }
    return kind ?? 'prose';
  }

  private at(
    file: string,
    line: number,
    { text, index, match, start }: { text: string; index: number; match: string; start: number },
    declared: string | undefined,
  ): Kind {
    const end = index + match.length;
    const before = text.slice(0, index);
    const after = text.slice(end);
    // > A lookbehind starts each run once, so these tails stay linear on a long line.
    const head = /(?<![\p{L}\p{N}_$])[\p{L}\p{N}_$]*$/u.exec(before)![0];
    const dashes = /(?<!-)-*$/.exec(before.slice(0, index - head.length))![0];
    const form = `${head}${match}${/^[\p{L}\p{N}_$]*/u.exec(after)![0]}`;
    const severalWords = /\s/.test(match);
    const code = this.codeOf(file);
    const at = start + index;
    const comment = code?.comments.some(([from, to]) => from <= at && at < to) ?? false;
    if (
      code &&
      !comment &&
      !severalWords &&
      [at - head.length, at].some((each) => code.uses.has(each))
    )
      return 'symbol';

    // > What stands around it up to a space, a quote or a bracket, such as `../src/order.ts`.
    const left = /(?<![^\s"'`<>()[\]{},;|*])[^\s"'`<>()[\]{},;|*]*$/.exec(before)![0];
    const word = `${left}${match}${/^[^\s"'`<>()[\]{},;|*]*/.exec(after)![0]}`;
    if (/:\/\/|^www\./.test(word)) return 'address';
    const document = isDocument(file);
    if (document && left.includes('#') && before.endsWith(`](${left}`)) return 'heading';
    if (this.isPath(word.replace(/(?::\d+)*[.:!?]*$/, ''))) return 'path';
    if (severalWords) return 'prose';

    if (form === declared || codeLike.test(`${dashes}${form}`)) return 'symbol';
    const quoted = /`[^`]*$/.test(before.replace(/`[^`]*`/g, '')) && /^[^`\n]*`/.test(after);
    if (document || comment)
      return quoted || this.textOf(file).fenced.has(line - 1) ? 'symbol' : 'prose';
    // > Between quotes, a text with a space is a sentence, and one without is a name.
    if (/["'`][^"'`\s]*$/.test(before) && /^[^"'`\s]*["'`]/.test(after)) return 'symbol';
    if (code) return code.read === 'parsed' || /["'`][^"'`]*$/.test(before) ? 'prose' : 'symbol';
    // > In a file of settings or styles, only a word next to another one belongs to a sentence.
    return /\p{L}[,;]?\s+\S*$/u.test(before) || /^\S*[ \t]+\p{L}/u.test(after) ? 'prose' : 'symbol';
  }

  /** `a/b` is a path when the repository has such a part, so that "and/or" stays prose. */
  private isPath(word: string): boolean {
    if (this.endings.has(posix.extname(word))) return true;
    if (!/[^/]\/|\/[^/]/.test(word)) return false;
    return /^[./~]/.test(word) || word.split('/').some((part) => this.named.has(part));
  }

  private textOf(file: string): Text {
    const known = this.texts.get(file);
    if (known) return known;
    const lines = (this.byFile.get(file)?.text ?? '').split('\n');
    const starts: number[] = [];
    const fenced = new Set<number>();
    let start = 0;
    let fence = '';
    for (const [at, line] of lines.entries()) {
      starts.push(start);
      start += line.length + 1;
      // > A backtick fence has no backtick in its info string, so "```x```" is a code span.
      const opener = /^[\s>*-]*(`{3,}|~{3,})(.*)$/.exec(line);
      const own =
        opener && !(opener[1]!.startsWith('`') && opener[2]!.includes('`')) ? opener[1]! : '';
      if (fence && own.startsWith(fence)) fence = '';
      else if (fence) fenced.add(at);
      else fence = own;
    }
    const text = { lines, starts, fenced };
    this.texts.set(file, text);
    return text;
  }
}
