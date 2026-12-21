/** Finds a name in its other spellings, and the longer names that contain it. */
import { holdsSecrets, isGenerated, type Source } from '../code/sources.js';
import { lineCounter } from '../code/code.js';
import { wordsIn } from '../code/keywords.js';

export interface Spellings {
  /** The same words written in another way, such as `SAVE_ORDER`, with their lines by file. */
  same: Map<string, Map<string, number[]>>;
  /** Longer names, such as `saveOrderDraft`, with how often they occur. */
  longer: Map<string, number>;
  /** Those that contain it only inside of another word, as `resorted` contains `sort`. */
  inside: Map<string, number>;
  /** The lines of all others by file, in what a person wrote. */
  lines: Map<string, Set<number>>;
  /** Files that a program wrote, with how many lines have the name, also as it was asked for. */
  generated: Map<string, number>;
  /** Files whose own name contains it. */
  files: string[];
}

/** Matches the name in every spelling: `resultState`, `RESULT_STATE`, "result state", also across a line break. */
export function patternOf(name: string): RegExp {
  const words = wordsIn(name);
  const literal = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const gap = '(?:[ \\t_./-]{0,2}|[ \\t]*\\n[ \\t]*(?:[*#>|;]+|//+|--)?[ \\t]*)';
  return new RegExp(words.length > 0 ? words.join(gap) : literal, 'giu');
}

export function spellingsOf(sources: readonly Source[], name: string): Spellings {
  const pattern = patternOf(name);
  const words = wordsIn(name).join(' ');
  const found: Spellings = {
    ...{ same: new Map(), longer: new Map(), inside: new Map() },
    ...{ lines: new Map(), generated: new Map(), files: [] },
  };
  const whole = new Map<string, boolean>();
  for (const source of sources) {
    const { file, text } = source;
    if (file.match(pattern)) found.files.push(file);
    const own = new Set<number>();
    let generated: boolean | undefined;
    let lineAt: ((position: number) => number) | undefined;
    for (const { index, 0: match } of text.matchAll(pattern)) {
      const end = index + match.length;
      const before = /[\p{L}\p{N}_$-]*$/u.exec(text.slice(Math.max(0, index - 60), index))?.[0];
      const after = /^[\p{L}\p{N}_$-]*/u.exec(text.slice(end, end + 60))?.[0];
      const written = `${before ?? ''}${match}${after ?? ''}`
        .replace(/\s+[*#>|;/-]*\s*/g, ' ')
        .replace(/^-+|-+$/g, '');
      // > A search for the name itself does not see it across a line break. In a file that may
      // > hold secrets it stays unseen, because the second line can start with one.
      const across = written === name && match.includes('\n');
      if (across && holdsSecrets(file)) continue;
      const form = across ? `${name} (across two lines)` : written;
      generated ??= isGenerated(source);
      lineAt ??= lineCounter(text);
      const line = lineAt(index);
      if (form === name) {
        if (generated) own.add(line);
        continue;
      }
      if (wordsIn(written).join(' ') !== words) {
        // > A longer word in such a file can be the secret itself.
        if (holdsSecrets(file)) continue;
        if (isInData(text, index, end)) continue;
        if (!whole.has(form)) whole.set(form, holdsWords(form, words));
        found.longer.set(form, (found.longer.get(form) ?? 0) + 1);
        if (whole.get(form)) own.add(line);
        else found.inside.set(form, (found.inside.get(form) ?? 0) + 1);
        continue;
      }
      own.add(line);
      const files = found.same.get(form) ?? new Map<string, number[]>();
      const lines = files.get(file) ?? [];
      if (lines.at(-1) !== line) files.set(file, [...lines, line]);
      found.same.set(form, files);
    }
    if (own.size === 0) continue;
    if (generated) found.generated.set(file, own.size);
    else found.lines.set(file, own);
  }
  return found;
}

/** So long is an encoded text or a checksum at least. */
const DATA = 32;

/**
 * Whether a place lies in an encoded text such as Base64, or in a checksum. The letters there mean
 * nothing. In Base64, more than every third character is of another kind than the one before it. In
 * `saveOrderDraft2`, fewer are. A `=` ends the text, so the name in `ORDER_TOKEN=iVBORw0…` counts
 * as a name.
 */
function isInData(text: string, start: number, end: number): boolean {
  const before = /[\w+/-]*$/.exec(text.slice(Math.max(0, start - 200), start))![0];
  const after = /^[\w+/-]*/.exec(text.slice(end, end + 200))![0];
  const run = (before + text.slice(start, end) + after).replace(/[^\da-z]/gi, '');
  if (run.length < DATA) return false;
  if (/^[\da-f]+$/i.test(run)) return /\d/.test(run);
  const switches = run.match(/[a-z](?![a-z])|[A-Z](?![A-Z])|\d(?!\d)/g)?.length ?? 0;
  return /\d/.test(run) && switches / run.length > 0.4;
}

/** Whether a longer name has the words of a name as words of its own, the last one also in the plural. */
function holdsWords(form: string, words: string): boolean {
  const own = ` ${wordsIn(form).join(' ')} `;
  return ['', 's', 'es'].some((ending) => own.includes(` ${words}${ending} `));
}
