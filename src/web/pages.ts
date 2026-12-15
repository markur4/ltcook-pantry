/**
 * Reads web pages over plain HTTP as readable text, and keeps the responses of the web tools so
 * that an agent can read on in pages or find text in them.
 */

const maxBytes = 5 * 1024 * 1024;
const userAgent = 'Mozilla/5.0 (compatible; ltcook-pantry)';
/** How many characters a page shows when the call names no limit. */
export const PAGE = 6_000;
/** Answers to find stop growing at about this many characters. */
const FOUND = 8_000;

export interface Page {
  title: string;
  url: string;
  text: string;
}

/** A page as readable text: HTML without markup, as Markdown, and other text as it is. */
export async function readPage(
  address: string,
  signal: AbortSignal,
): Promise<Page | { problem: string }> {
  const url = URL.parse(address.trim());
  if (!url || !/^https?:$/.test(url.protocol))
    return { problem: `web_fetch reads http and https addresses. ${address} is not one.` };
  if (url.username || url.password)
    return { problem: 'web_fetch sends no credentials, so an address must not hold any.' };

  let response: Response;
  try {
    response = await fetch(url, {
      redirect: 'follow',
      headers: {
        'user-agent': userAgent,
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
  } catch (error) {
    signal.throwIfAborted();
    return { problem: `${url.href} did not answer: ${reason(error)}` };
  }
  const final = response.url || url.href;
  if (!response.ok) {
    await response.body?.cancel();
    // > Many sites turn away programs. Another source helps more than a retry.
    const refused = [401, 403, 429].includes(response.status)
      ? ' The site refuses automated reads: take another source from the search.'
      : '';
    return { problem: `${final} answered HTTP ${response.status}.${refused}` };
  }
  const type = response.headers.get('content-type') ?? '';
  let bytes: Uint8Array | undefined;
  try {
    bytes = await limited(response);
  } catch (error) {
    // > A download can break off, or time out, after the headers arrived.
    signal.throwIfAborted();
    return { problem: `${final} did not finish: ${reason(error)}` };
  }
  if (!bytes) return { problem: `${final} is larger than 5 MB.` };
  const text = decode(bytes, type);

  if (/html/i.test(type) || (!type && /^\s*<(?:!doctype html|html)/i.test(text)))
    return readable(text, final);
  if (/^text\/|json|xml|yaml|toml|javascript/i.test(type))
    return { title: final, url: final, text };
  return {
    problem: `${final} is ${type.split(';')[0] || 'of no stated type'}, which web_fetch cannot read. It reads HTML and text.`,
  };
}

async function readable(html: string, url: string): Promise<Page | { problem: string }> {
  // > Loaded on the first page only, so that every server and session-start hook starts fast.
  const [{ Defuddle }, { parseHTML }] = await Promise.all([
    import('defuddle/node'),
    import('linkedom'),
  ]);
  const { document } = parseHTML(html);
  // > Defuddle resolves links against the document's address, which linkedom does not set.
  Object.defineProperty(document, 'location', { value: new URL(url), configurable: true });
  try {
    // > linkedom builds a DOM of its own, which Defuddle reads like a browser document.
    const result = await Defuddle(document as unknown as Parameters<typeof Defuddle>[0], url, {
      markdown: true,
      removeImages: true,
      useAsync: false, // < No requests to third-party services.
    });
    const text = result.content.trim();
    if (!text)
      return {
        problem: `${url} has no readable text. It may need JavaScript, which web_fetch does not run.`,
      };
    return { title: result.title.trim() || url, url, text };
  } catch (error) {
    return { problem: `${url} could not be turned into text: ${reason(error)}` };
  }
}

async function limited(response: Response): Promise<Uint8Array | undefined> {
  if (!response.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) {
      await response.body.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decode(bytes: Uint8Array, type: string): string {
  const charset = /charset="?([^";\s]+)/i.exec(type)?.[1];
  try {
    // > Any label the page names; TextDecoder throws for one it does not know.
    const label = (charset ?? 'utf-8') as ConstructorParameters<typeof TextDecoder>[0];
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes); // < An unknown charset name.
  }
}

const reason = (error: unknown) =>
  error instanceof Error
    ? ((error.cause as Error | undefined)?.message ?? error.message)
    : String(error);

// ===============================================================
// Stored responses
// ===============================================================

export interface Stored {
  /** `s` and a number for a search, `p` and a number for a page. */
  id: string;
  title: string;
  url?: string;
  text: string;
}

export interface WebStore {
  add(kind: 'search' | 'page', title: string, text: string, url?: string): Stored;
  get(id: string): Stored | undefined;
}

/** Keeps the last responses for as long as the server runs. */
export function createWebStore(limit = 50): WebStore {
  const items = new Map<string, Stored>();
  let made = 0;
  return {
    add(kind, title, text, url) {
      const item: Stored = { id: `${kind === 'search' ? 's' : 'p'}${++made}`, title, text, url };
      items.set(item.id, item);
      if (items.size > limit) items.delete(items.keys().next().value!);
      return item;
    },
    get: (id) => items.get(id.trim()),
  };
}

const count = (value: number) => value.toLocaleString('en-US');
const label = ({ id, title, url }: Stored) =>
  `${id}: ${title}${url && url !== title ? ` (${url})` : ''}`;

/** A part of a stored response, cut at a line break near its end so that no line is split. */
export function pageOf(item: Stored, offset = 0, limit = PAGE): string {
  const total = item.text.length;
  if (total === 0) return `${label(item)} is empty.`;
  if (offset >= total)
    return `${label(item)} has ${count(total)} characters, so offset ${offset} is past its end.`;
  let end = Math.min(total, offset + limit);
  if (end < total) {
    const lineBreak = item.text.lastIndexOf('\n', end - 1);
    if (lineBreak >= offset + limit * 0.8) end = lineBreak + 1;
  }
  const more =
    end < total ? ` To read on, call web_content with id ${item.id} and offset ${end}.` : '';
  return `${label(item)}\nCharacters ${offset} to ${end} of ${total}.${more}\n\n${item.text.slice(offset, end)}`;
}

/**
 * The lines that hold any of the terms, ignoring case, each with two lines around it and the
 * position where its excerpt starts.
 */
export function findIn(item: Stored, terms: string[], around = 2): string {
  const lines = item.text.split('\n');
  const starts: number[] = [];
  let position = 0;
  for (const line of lines) {
    starts.push(position);
    position += line.length + 1;
  }
  const wanted = terms.map((term) => term.toLowerCase());
  const counts = wanted.map(() => 0);
  const hits: number[] = [];
  for (const [index, line] of lines.entries()) {
    const lower = line.toLowerCase();
    let hit = false;
    for (const [which, term] of wanted.entries())
      if (lower.includes(term)) {
        counts[which]!++;
        hit = true;
      }
    if (hit) hits.push(index);
  }
  const named = terms.map((term) => JSON.stringify(term)).join(', ');
  if (hits.length === 0)
    return `${label(item)}\nNone of ${named} occurs in its ${count(item.text.length)} characters.`;

  // > Excerpts that touch merge, so that no line shows twice.
  const excerpts: [from: number, to: number][] = [];
  for (const hit of hits) {
    const from = Math.max(0, hit - around);
    const to = Math.min(lines.length - 1, hit + around);
    const last = excerpts.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else excerpts.push([from, to]);
  }
  const matched = new Set(hits);
  const tally = terms.map(
    (term, which) =>
      `${JSON.stringify(term)} in ${count(counts[which]!)} line${counts[which] === 1 ? '' : 's'}`,
  );
  const parts: string[] = [];
  let size = 0;
  for (const [shown, [from, to]] of excerpts.entries()) {
    const text = lines
      .slice(from, to + 1)
      .map((line, offset) => clip(line, matched.has(from + offset) ? wanted : []))
      .join('\n');
    if (size + text.length > FOUND && parts.length > 0) {
      parts.push(`… and ${count(excerpts.length - shown)} more excerpts. Name a narrower text.`);
      break;
    }
    parts.push(`-- from character ${starts[from]}:\n${text}`);
    size += text.length;
  }
  return [`${label(item)}\n${tally.join(', ')}.`, ...parts].join('\n');
}

/** A long line shortened to the part around its first match, or to its start. */
function clip(line: string, wanted: string[]): string {
  const limit = wanted.length ? 800 : 300;
  if (line.length <= limit) return line;
  const lower = line.toLowerCase();
  const at = Math.min(...wanted.map((term) => lower.indexOf(term)).filter((index) => index >= 0));
  const from = Number.isFinite(at) ? Math.max(0, at - limit / 2) : 0;
  const to = Math.min(line.length, from + limit);
  return `${from > 0 ? '…' : ''}${line.slice(from, to)}${to < line.length ? '…' : ''}`;
}
