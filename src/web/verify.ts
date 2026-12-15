/** Checks that a quote stands in a fetched page, word for word. */
import type { Stored } from './pages.js';

// ===============================================================
// Words of a page
// ===============================================================

/** At least this many words, or a quote proves nothing. */
export const MIN_WORDS = 3;

// > Link targets, image marks and HTML tags are Markdown, not words that a reader sees.
// > A tag needs a name and a > on its line, with no other < in between.
// > A lone < hides words only when such a > follows it on the same line.
const markup = /!?\[|\]\([^)\s]*(?:\s+"[^"]*")?\)|<\/?[A-Za-z][\w:-]*(?:\s[^<>\n]*)?\/?>/g;
const word = /[\p{L}\p{N}]+/gu;

interface Words {
  words: string[];
  /** Where each word starts and ends in the original text. */
  starts: number[];
  ends: number[];
}

/** The words of a text in lower case, so that case, punctuation and line breaks do not count. */
function wordsOf(text: string): Words {
  // > Blanking the markup instead of removing it keeps every position in the original text.
  const visible = text.replace(markup, (found) => ' '.repeat(found.length));
  const result: Words = { words: [], starts: [], ends: [] };
  for (const found of visible.matchAll(word)) {
    result.words.push(found[0].toLowerCase());
    result.starts.push(found.index);
    result.ends.push(found.index + found[0].length);
  }
  return result;
}

// ===============================================================
// Verdicts
// ===============================================================

export type Verdict =
  | { found: true; start: number; end: number }
  | { found: false; words: number; longest?: { words: number; start: number; end: number } };

/** Finds the quote in the text, or its longest run of words that stands there. */
export function verifyQuote(text: string, quote: string): Verdict {
  const page = wordsOf(text);
  const wanted = wordsOf(quote).words;
  const [p, q] = [page.words, wanted];
  for (let at = 0; at + q.length <= p.length && q.length > 0; at++) {
    let same = 0;
    while (same < q.length && p[at + same] === q[same]) same++;
    if (same === q.length)
      return { found: true, start: page.starts[at]!, end: page.ends[at + same - 1]! };
  }
  // -- The longest run of the quote's words that stands together in the page
  let best = { words: 0, last: -1 };
  let previous = new Array<number>(q.length + 1).fill(0);
  for (let i = 1; i <= p.length; i++) {
    const current = new Array<number>(q.length + 1).fill(0);
    for (let j = 1; j <= q.length; j++) {
      if (p[i - 1] !== q[j - 1]) continue;
      current[j] = previous[j - 1]! + 1;
      if (current[j]! > best.words) best = { words: current[j]!, last: i - 1 };
    }
    previous = current;
  }
  if (best.words < MIN_WORDS) return { found: false, words: q.length };
  const first = best.last - best.words + 1;
  return {
    found: false,
    words: q.length,
    longest: { words: best.words, start: page.starts[first]!, end: page.ends[best.last]! },
  };
}

// ===============================================================
// The answer of web_verify
// ===============================================================

const count = (value: number) => value.toLocaleString('en-US');

/** A passage of the page, shortened in its middle when it is long. */
function passage(text: string, start: number, end: number, room = 300): string {
  const span = text.slice(start, end).replace(/\s+/g, ' ');
  if (span.length <= room) return `"${span}"`;
  const half = Math.floor(room / 2);
  return `"${span.slice(0, half)} … ${span.slice(-half)}"`;
}

/** One numbered line per quote, after a count of the quotes found. */
export function formatChecks(
  checks: { id: string; quote: string }[],
  get: (id: string) => Stored | undefined,
): string {
  let found = 0;
  const lines = checks.map(({ id, quote }, index) => {
    const number = `${index + 1}.`;
    const item = get(id);
    if (!item) return `${number} There is no stored page ${id}. Fetch the source with web_fetch.`;
    if (wordsOf(quote).words.length < MIN_WORDS)
      return `${number} Too short: quote at least ${MIN_WORDS} words of ${id}.`;
    const verdict = verifyQuote(item.text, quote);
    if (verdict.found) {
      found++;
      return `${number} Found in ${id} at character ${count(verdict.start)}: ${passage(item.text, verdict.start, verdict.end)}`;
    }
    if (!verdict.longest)
      return `${number} Not found in ${id}. No ${MIN_WORDS} of its words stand together there.`;
    const { words, start, end } = verdict.longest;
    return (
      `${number} Not found in ${id}. Its longest part there, ${words} of ${verdict.words} words, ` +
      `at character ${count(start)}: ${passage(item.text, start, end)}`
    );
  });
  return [`${found} of ${checks.length} quotes found.`, ...lines].join('\n');
}
