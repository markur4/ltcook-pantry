/** How agents write a pattern. The program for the hint needs it without the parsers of `search.ts`. */

/**
 * `\|` is how `grep` writes `|`. Two of them in a row look for the operator `||`, because an empty
 * alternative would match every line.
 */
export const withAlternatives = (text: string) =>
  text.replace(/(?:\\\|){2,}|\\[^]/g, (each) => (each === '\\|' ? '|' : each));
