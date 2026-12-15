/**
 * Overviews and exact reads of JSON, YAML, TOML and Markdown text that cost fewer characters
 * than reading the whole file. Every answer is text for the agent, including what went wrong.
 */
import { parse as parseToml } from 'smol-toml';
import { parseAllDocuments } from 'yaml';

/** A file shorter than this comes back whole, because an overview would cost about as much. */
export const WHOLE = 4_000;
/** An overview stays below about this many characters. */
const OVERVIEW = 2_000;
/**
 * A longer container gets an overview of its own instead, and a longer string or Markdown
 * section comes back cut at this length, with a note where to read on.
 */
const VALUE = 8_000;

export type Format = 'json' | 'yaml' | 'toml' | 'markdown';
const NAMES: Record<Format, string> = {
  json: 'JSON',
  yaml: 'YAML',
  toml: 'TOML',
  markdown: 'Markdown',
};

export function formatOf(file: string): Format | undefined {
  const extension = /\.([a-z]+)$/i.exec(file)?.[1]?.toLowerCase();
  if (extension === 'json') return 'json';
  if (extension === 'yaml' || extension === 'yml') return 'yaml';
  // > These lock files are TOML under another extension.
  if (extension === 'toml' || /(?:^|[\\/])(?:uv|Cargo|poetry|pdm)\.lock$/.test(file)) return 'toml';
  if (extension === 'md' || extension === 'markdown') return 'markdown';
}

export interface Query {
  /** JSON, YAML and TOML: the value to return. */
  path?: string;
  /** Markdown: the heading of the section to return. */
  section?: string;
}

/** Answers a query about the text of a file. `name` only labels the answer. */
export function inspect(name: string, text: string, { path, section }: Query): string {
  const format = formatOf(name);
  const lineTotal = lineCount(text);
  const size = `${count(lineTotal)} line${lineTotal === 1 ? '' : 's'}, ${count(text.length)} characters`;
  if (path !== undefined && section !== undefined) return 'Give path or section, not both.';
  if (path === undefined && section === undefined) {
    if (text.length === 0) return `${name} is empty.`;
    if (text.length < WHOLE) return text;
  }
  if (!format)
    return (
      `${name}: ${size}. file_inspect reads JSON, YAML, TOML and Markdown. ` +
      'Read this file with Read and offset and limit, or search it with Grep.'
    );
  if (format === 'markdown') {
    if (path !== undefined) return 'path reads JSON, YAML and TOML. For Markdown, give section.';
    if (section !== undefined) return markdownSection(name, text, section);
    // > A Grep for the headings returned fewer characters than a map of them, so there is none.
    // > Without any heading, a section cannot be named, so the answer reads by line instead.
    if (headings(linesOf(text)).length === 0)
      return `${name}: Markdown, ${size}, without headings. Read it with Read and offset and limit.`;
    return `${name}: Markdown, ${size}. Read one section with section. ${headingSearch}`;
  }
  if (section !== undefined)
    return 'section reads Markdown. For JSON, YAML and TOML, give path to a value.';
  const parsed = parse(text, format);
  if ('problem' in parsed)
    return `${name} is not valid ${NAMES[format]}: ${parsed.problem} Read it with Read and offset and limit.`;
  if (path === undefined) {
    const documents = parsed.documents > 1 ? ` in ${parsed.documents} documents` : '';
    const header =
      `${name}: ${NAMES[format]}, ${size}${documents}. ` +
      'Read one value with path, written like the keys below: a.b[0], ["a.b"], list[name=value].';
    return [header, ...overview(parsed.value)].join('\n');
  }
  return valueAt(parsed.value, path);
}

// ===============================================================
// Structured files
// ===============================================================

function parse(
  text: string,
  format: Exclude<Format, 'markdown'>,
): { value: unknown; documents: number } | { problem: string } {
  try {
    if (format === 'json') return { value: JSON.parse(text), documents: 1 };
    if (format === 'toml')
      return { value: parseToml(text, { integersAsBigInt: 'asNeeded' }), documents: 1 };
    const documents = parseAllDocuments(text);
    if (!Array.isArray(documents)) return { value: null, documents: 0 };
    const broken = documents.flatMap((document) => document.errors)[0];
    if (broken) return { problem: broken.message.split('\n')[0]! };
    const values = documents.map((document) => document.toJS() as unknown);
    // > Several documents become a list, so that a path starts with the number of the document.
    return { value: values.length === 1 ? values[0] : values, documents: values.length };
  } catch (error) {
    return { problem: error instanceof Error ? error.message.split('\n')[0]! : String(error) };
  }
}

type Container = Record<string, unknown> | unknown[];

function isTable(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

const isContainer = (value: unknown): value is Container => Array.isArray(value) || isTable(value);

/** The children of a container, each with the label that a path uses for it. */
function children(value: Container): [label: string, child: unknown][] {
  if (Array.isArray(value)) return value.map((child, index) => [`[${index}]`, child]);
  return Object.entries(value).map(([key, child]) => [member(key), child]);
}

/** A key as a path writes it: bare where that is unambiguous, otherwise quoted in brackets. */
function member(key: string): string {
  // > Alone, `*` means every key and `$` the top of a path, so as keys they are quoted.
  return /^[^.[\]"\s]+$/.test(key) && key !== '*' && key !== '$' ? key : `[${JSON.stringify(key)}]`;
}

/** A list of a few scalars, which reads best on one line. */
const inline = (value: Container) =>
  Array.isArray(value) && value.every((item) => !isContainer(item)) && json(value).length <= 80;

const join = (base: string, label: string) =>
  !base || label.startsWith('[') ? base + label : `${base}.${label}`;

function json(value: unknown, indent?: number): string {
  return JSON.stringify(
    value,
    (_, each: unknown) => (typeof each === 'bigint' ? each.toString() : each),
    indent,
  );
}

/** A scalar in one short piece: whole when short, otherwise its start and its length. */
function scalar(value: unknown): string {
  if (typeof value !== 'string') return json(value) ?? String(value);
  if (value.length <= 60 && !value.includes('\n')) return json(value);
  return `${json(value.slice(0, 40))}… (${count(value.length)} characters)`;
}

/** A container in one line: its size, and its keys or items where they fit. */
function summary(value: Container): string {
  const parts = children(value);
  if (Array.isArray(value)) {
    if (parts.length === 0) return '[]';
    if (inline(value)) return json(value);
    const kinds = new Map<string, number>();
    for (const item of value) {
      const kind = Array.isArray(item) ? 'list' : isTable(item) ? 'table' : typeof item;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const mix = [...kinds].map(([kind, many]) => `${many} ${kind}${many === 1 ? '' : 's'}`);
    return `[${items(value.length)}: ${mix.join(', ')}]`;
  }
  if (parts.length === 0) return '{}';
  let keys = '';
  for (const [label] of parts) {
    if (keys.length + label.length > 70) {
      keys += ', …';
      break;
    }
    keys += (keys ? ', ' : '') + label;
  }
  return `{${count(parts.length)} key${parts.length === 1 ? '' : 's'}: ${keys}}`;
}

/** The lines of an overview, as deep as fits into the budget. */
function overview(value: unknown, budget = OVERVIEW): string[] {
  if (!isContainer(value)) return [scalar(value)];
  for (let depth = 4; depth > 1; depth--) {
    const lines = tree(value, depth);
    if (characters(lines) <= budget) return lines;
  }
  const lines = tree(value, 1);
  const kept: string[] = [];
  for (const line of lines) {
    if (characters(kept) + line.length > budget) {
      kept.push(`… and ${count(lines.length - kept.length)} more. Give path to look inside one.`);
      break;
    }
    kept.push(line);
  }
  return kept;
}

function tree(value: Container, depth: number, indent = ''): string[] {
  const lines: string[] = [];
  const parts = children(value);
  // > In a list, the first item shows the shape of the others.
  const shown = Array.isArray(value) && parts.length > 1 ? parts.slice(0, 1) : parts;
  for (const [label, child] of shown) {
    if (!isContainer(child)) lines.push(`${indent}${label}: ${scalar(child)}`);
    else if (depth <= 1 || children(child).length === 0 || inline(child))
      lines.push(`${indent}${label}: ${summary(child)}`);
    else {
      const size = Array.isArray(child) ? `[${items(child.length)}]` : '';
      lines.push(`${indent}${label}:${size ? ' ' + size : ''}`);
      lines.push(...tree(child, depth - 1, indent + '  '));
    }
  }
  if (Array.isArray(value) && shown.length < parts.length)
    lines.push(`${indent}[1] to [${parts.length - 1}]: ${summary(value.slice(1))}`);
  return lines;
}

type Step =
  { key: string } | { index: number } | { field: string; equals: string } | { every: true };

/** A quoted part of a path, read as JSON. A bad escape such as `\q` gives undefined. */
function unquote(text: string): string | undefined {
  try {
    return JSON.parse(text) as string;
  } catch {
    return undefined;
  }
}

/**
 * Splits a path such as `jobs.test.steps[0]`, `["a.b"]`, `package[name=yaml].version` or
 * `jobs.*.runs-on`, where `*` stands for every key or item.
 */
function steps(path: string): Step[] | string {
  const token =
    /\.?([^.[\]"]+)|\[(\d+|\*)\]|\[("(?:[^"\\]|\\.)*")\]|\[([^=\]]+)=("(?:[^"\\]|\\.)*"|[^\]]*)\]/y;
  const found: Step[] = [];
  // > `$` is the root only as `$`, `$.key` or `$[0]`. A key such as `$schema` is read as a key.
  let at = /^\$(?=[.[]|$)/.test(path) ? 1 : 0;
  while (at < path.length) {
    token.lastIndex = at;
    const match = token.exec(path);
    if (!match) return `The path cannot be read from "${path.slice(at)}" on.`;
    const [, bare, index, quoted, field, equals] = match;
    if (bare === '*') found.push({ every: true });
    else if (bare !== undefined) found.push({ key: bare });
    else if (index === '*') found.push({ every: true });
    else if (index !== undefined) found.push({ index: Number(index) });
    else if (quoted !== undefined) {
      const key = unquote(quoted);
      if (key === undefined) return `The path cannot be read from "${path.slice(at)}" on.`;
      found.push({ key });
    } else {
      const wanted = equals!.startsWith('"') ? unquote(equals!) : equals!.trim();
      if (wanted === undefined) return `The path cannot be read from "${path.slice(at)}" on.`;
      found.push({ field: field!.trim(), equals: wanted });
    }
    at = token.lastIndex;
  }
  return found;
}

/** The value at a path. A filter can match several items, and the path goes on in each. */
function valueAt(root: unknown, path: string): string {
  const parsed = steps(path);
  if (typeof parsed === 'string') return parsed;
  let current: [path: string, value: unknown][] = [['', root]];
  for (const step of parsed) {
    const next: [string, unknown][] = [];
    for (const [at, value] of current) {
      if ('key' in step && isTable(value) && Object.hasOwn(value, step.key))
        next.push([join(at, member(step.key)), value[step.key]]);
      else if ('index' in step && Array.isArray(value) && step.index < value.length)
        next.push([`${at}[${step.index}]`, value[step.index]]);
      else if ('every' in step && isContainer(value))
        for (const [label, child] of children(value)) next.push([join(at, label), child]);
      else if ('field' in step && Array.isArray(value))
        value.forEach((item, index) => {
          if (
            isTable(item) &&
            Object.hasOwn(item, step.field) &&
            String(item[step.field]) === step.equals
          )
            next.push([`${at}[${index}]`, item]);
        });
    }
    if (next.length === 0) return missing(step, current);
    current = next;
  }
  if (current.length === 1) return show(current[0]![0], current[0]![1]);
  const all = current.map(([at, value]) => `${at}: ${show(at, value)}`).join('\n');
  return all.length <= VALUE
    ? `${count(current.length)} values match:\n${all}`
    : `${count(current.length)} values match: ${current.map(([at]) => at).join(', ')}. Give the path of one.`;
}

/** Where a path stopped, and what was there instead. */
function missing(step: Step, reached: [string, unknown][]): string {
  const wanted =
    'key' in step
      ? `key ${json(step.key)}`
      : 'index' in step
        ? `item [${step.index}]`
        : 'field' in step
          ? `item with ${step.field} = ${json(step.equals)}`
          : 'key or item';
  const [at, value] = reached[0]!;
  const where = at || 'the top';
  if (!isContainer(value)) return `No ${wanted} at ${where}, which is ${scalar(value)}.`;
  return `No ${wanted} at ${where}. It holds ${summary(value)}`;
}

/** One value: a string as it is, a small container as JSON, a large one as an overview. */
function show(at: string, value: unknown): string {
  if (typeof value === 'string')
    return value.length <= VALUE
      ? value
      : `${value.slice(0, VALUE)}\n… and ${count(value.length - VALUE)} more characters. Read the file for the rest.`;
  if (!isContainer(value)) return json(value) ?? String(value);
  const text = json(value, 2);
  if (text.length <= VALUE) return text;
  const header = `${at || 'The top'} holds ${count(text.length)} characters. Its keys, as deep as fit:`;
  return [header, ...overview(value)].join('\n');
}

// ===============================================================
// Markdown
// ===============================================================

interface Heading {
  level: number;
  text: string;
  start: number;
  end: number;
}

/** The ATX headings of a document, outside code fences and front matter, with their lines. */
function headings(lines: string[]): Heading[] {
  const found: Heading[] = [];
  let fence: string | undefined;
  let index = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    if (close > 0) index = close + 1;
  }
  for (; index < lines.length; index++) {
    const line = lines[index]!;
    const run = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (run) {
      const marker = run[1]!;
      // > A closing fence has no info string after its marks.
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && run[2]!.trim() === '')
        fence = undefined;
      continue;
    }
    if (fence) continue;
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading)
      found.push({
        level: heading[1]!.length,
        text: heading[2] ?? '',
        start: index + 1,
        end: lines.length,
      });
  }
  // > A section ends before the next heading of the same or a higher level.
  for (const [at, heading] of found.entries()) {
    const next = found.slice(at + 1).find((later) => later.level <= heading.level);
    if (next) heading.end = next.start - 1;
  }
  return found;
}

function markdownSection(name: string, text: string, section: string): string {
  const lines = linesOf(text);
  const found = headings(lines);
  const wanted = normal(section);
  let matches = found.filter((heading) => normal(heading.text) === wanted);
  if (matches.length === 0)
    matches = found.filter((heading) => normal(heading.text).includes(wanted));
  if (matches.length === 0)
    return `No heading of ${name} matches ${json(section)}. ${headingSearch}`;
  if (matches.length > 1) {
    const list = matches.map(
      (heading) => `${'#'.repeat(heading.level)} ${heading.text}  ${heading.start}–${heading.end}`,
    );
    return [`${count(matches.length)} headings match ${json(section)}:`, ...list].join('\n');
  }
  const { start, end } = matches[0]!;
  const body = lines.slice(start - 1, end).join('\n');
  if (body.length <= VALUE) return `${name}, lines ${start}–${end}:\n${body}`;
  // > Cut at a line, so that Read can go on from the next one.
  let last = start - 1;
  let shown = 0;
  while (last < end && shown + lines[last]!.length + 1 <= VALUE) shown += lines[last++]!.length + 1;
  last = Math.max(last, start);
  return (
    `${name}, lines ${start}–${last} of the section's ${start}–${end}. ` +
    `Read the rest with Read, offset ${last + 1} and limit ${end - last}, or name a subsection.\n` +
    lines.slice(start - 1, last).join('\n')
  );
}

const headingSearch = 'Grep with the pattern ^#{1,6} lists its headings with their lines.';

/** A heading as a reader would type it: without marks, emphasis or case. */
function normal(heading: string): string {
  return heading
    .replace(/^#+\s*/, '')
    .replace(/[*_`]/g, '')
    .trim()
    .toLowerCase();
}

// ===============================================================
// Counting
// ===============================================================

const count = (value: number) => value.toLocaleString('en-US');
const items = (many: number) => `${count(many)} item${many === 1 ? '' : 's'}`;

/** The lines of a text, without the empty one after a final line break. */
function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}
const characters = (lines: string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0);

function lineCount(text: string): number {
  if (text.length === 0) return 0;
  const breaks = text.match(/\n/g)?.length ?? 0;
  return text.endsWith('\n') ? breaks : breaks + 1;
}
