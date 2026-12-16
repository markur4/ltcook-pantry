/** Finds a name in its other spellings, and the longer names that contain it. */
import { holdsSecrets, type Source } from '../code/repository.js';
import { lineCounter } from '../code/code.js';
import { wordsIn } from './keywords.js';

export interface Spellings {
  /** The same words written in another way, such as `SAVE_ORDER`, with their lines by file. */
  same: Map<string, Map<string, number[]>>;
  /** Longer names, such as `saveOrderDraft`, with how often they occur. */
  longer: Map<string, number>;
  /** Files whose own name contains it. */
  files: string[];
  /** Files that may hold secrets and have longer names with it, which could be secrets. */
  hidden: Set<string>;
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
  const found: Spellings = { same: new Map(), longer: new Map(), files: [], hidden: new Set() };
  for (const { file, text } of sources) {
    if (file.match(pattern)) found.files.push(file);
    let lineAt: ((position: number) => number) | undefined;
    for (const { index, 0: match } of text.matchAll(pattern)) {
      const end = index + match.length;
      const before = /[\p{L}\p{N}_$-]*$/u.exec(text.slice(Math.max(0, index - 60), index))?.[0];
      const after = /^[\p{L}\p{N}_$-]*/u.exec(text.slice(end, end + 60))?.[0];
      const form = `${before ?? ''}${match}${after ?? ''}`
        .replace(/\s+[*#>|;/-]*\s*/g, ' ')
        .replace(/^-+|-+$/g, '');
      if (form === name) continue;
      if (wordsIn(form).join(' ') !== words) {
        if (holdsSecrets(file)) found.hidden.add(file);
        else found.longer.set(form, (found.longer.get(form) ?? 0) + 1);
        continue;
      }
      lineAt ??= lineCounter(text);
      const line = lineAt(index);
      const files = found.same.get(form) ?? new Map<string, number[]>();
      const lines = files.get(file) ?? [];
      if (lines.at(-1) !== line) files.set(file, [...lines, line]);
      found.same.set(form, files);
    }
  }
  return found;
}
