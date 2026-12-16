/** Passages around each match. `exact` heeds case, and `fuzzy` forgives accents and typing errors. */
export function findContent(
  text: string,
  terms: string[],
  mode: 'exact' | 'case-insensitive' | 'fuzzy',
): { text: string; matchCount: number };
