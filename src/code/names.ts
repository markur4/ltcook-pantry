/** Tells names of code from ordinary words. It must stay light to load, because a hook uses it. */

/**
 * Whether a word joins several: `saveOrder`, `SaveOrder` or `MAX_SIZE`. Such a word is worth a search
 * among the declarations. `build` and `test` stand in many other searches too.
 */
export const isCompound = (word: string) => /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(word);

/**
 * Whether a word is code even in the middle of a sentence: `saveOrder`, `save_order` or `--save-order`.
 * `GitHub` is compound too, but people write it in sentences, so a capital at the start does not count.
 */
export const isNoProse = (word: string) =>
  /[\p{L}\p{N}]_[\p{L}\p{N}]|^\p{Ll}[\p{Ll}\p{N}]*\p{Lu}|^--\p{L}/u.test(word);

/** Whether a name is a word of everyday language, such as `save`, which documents use for other things too. */
export const isWord = (name: string) => /^\p{Lu}?\p{Ll}+$/u.test(name);
