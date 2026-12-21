/** Filters the places of a question by its paths and by its line rules. */
import { RE2JS, RE2JSSyntaxException } from 're2js';
import { holdsSecrets, pathFilter, type Source } from '../code/sources.js';
import { Refusal } from '../tools/tool.js';
import type { View } from './place-lists.js';

export interface Filter {
  allows: View['allows'];
  /** The lines of a file that both filters let through. */
  matching: (file: string) => readonly number[];
  /** Whether a piece of a file has a wanted line, and none that is to be left out. */
  holds: (piece: { file: string; line: number; end: number }) => boolean;
}

/** Tests places against `paths` and `lines`. */
export function filterOf(
  sources: readonly Source[],
  { paths, lines = [] }: { paths?: string[] | undefined; lines?: string[] | undefined },
): Filter {
  const inPath = pathFilter(paths);
  const rules = lines.map((rule) => {
    const out = rule.startsWith('!');
    return { out, pattern: compiled(out ? rule.slice(1) : rule) };
  });
  if (rules.length === 0)
    return { allows: inPath, matching: () => [], holds: ({ file }) => inPath(file) };
  const texts = new Map(
    sources
      .filter(({ file }) => inPath(file) && !holdsSecrets(file))
      .map(({ file, text }) => [file, text]),
  );
  const kept = new Map<string, Fitting>();
  const fits = (file: string): Fitting | undefined => {
    const known = kept.get(file);
    const text = texts.get(file);
    if (known || text === undefined) return known;
    const own = fittingLines(rules, text);
    kept.set(file, own);
    return own;
  };
  const fitting = (file: string, line: number) => fits(file)?.has(line) ?? false;
  return {
    // > The line 0 asks for the file alone.
    allows: (file, line) => inPath(file) && (line === 0 || fitting(file, line)),
    matching: (file) => [...(fits(file)?.wanted ?? [])].filter((line) => fitting(file, line)),
    holds: ({ file, line, end }) => {
      const own = fits(file);
      const span = Array.from({ length: end - line + 1 }, (_, at) => line + at);
      return (
        own !== undefined &&
        !span.some((each) => own.out.has(each)) &&
        span.some((each) => own.has(each))
      );
    },
  };
}

/** RE2 needs no time limit, because it never goes back in a text. LTCook used it for that too. */
function compiled(rule: string): RE2JS {
  try {
    return RE2JS.compile(rule);
  } catch (error) {
    if (!(error instanceof RE2JSSyntaxException)) throw error;
    throw new Refusal(
      `\`lines\`: "${rule}" is no RE2 expression. Write \\ before . ( [ and the like, and use no lookahead or back reference.`,
    );
  }
}

/** The lines of a file, counted from 1, that the rules want, and that one with `!` leaves out. */
interface Fitting {
  /** Nothing when each rule only leaves out, so that every other line is wanted. */
  wanted: ReadonlySet<number> | undefined;
  out: ReadonlySet<number>;
  has: (line: number) => boolean;
}

function fittingLines(rules: readonly { out: boolean; pattern: RE2JS }[], text: string): Fitting {
  const lines = text.split('\n');
  const found = (which: boolean) => {
    const own = rules.filter(({ out }) => out === which);
    return new Set(
      lines.flatMap((line, at) => (own.some(({ pattern }) => pattern.test(line)) ? [at + 1] : [])),
    );
  };
  const wanted = rules.some(({ out }) => !out) ? found(false) : undefined;
  const out = found(true);
  return { wanted, out, has: (line) => (wanted?.has(line) ?? true) && !out.has(line) };
}
