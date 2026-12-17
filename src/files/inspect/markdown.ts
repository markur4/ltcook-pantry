import { parser } from '@lezer/markdown';
import { InspectQueryError, type InspectOptions, type InspectResult } from './engine.js';
import { inspectResponseBudget } from './response-budget.js';

type Line = { start: number; end: number };
type Heading = { heading: string; level: number; startLine: number; endLine: number };
type HeadingEntry = Extract<InspectResult['entries'][number], { heading: string }>;
type TextEntry = Extract<InspectResult['entries'][number], { value: unknown }>;

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== '\n' && text[index] !== '\r') continue;
    lines.push({ start, end: index });
    if (text[index] === '\r' && text[index + 1] === '\n') index++;
    start = index + 1;
  }
  if (start < text.length || lines.length === 0) lines.push({ start, end: text.length });
  return lines;
}

function lineIndexAtOffset(lines: Line[], offset: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lines[middle]!.start <= offset) low = middle + 1;
    else high = middle;
  }
  const index = low - 1;
  return index >= 0 && offset <= lines[index]!.end ? index : -1;
}

function headingsOf(source: string, lines: Line[]): Heading[] {
  const headings: Heading[] = [];
  const cursor = parser.parse(source).cursor();
  do {
    const match = /^(ATXHeading|SetextHeading)([1-6])$/.exec(cursor.name);
    if (!match || !cursor.matchContext(['Document'])) continue;
    const level = Number(match[2]);
    const startIndex = lineIndexAtOffset(lines, cursor.from);
    const endIndex = lineIndexAtOffset(lines, cursor.to);
    const startLine = startIndex + 1;
    const endLine = endIndex + 1;
    if (startIndex < 0 || endIndex < startIndex) continue;
    let heading: string;
    if (match[1] === 'ATXHeading') {
      const [opening, closing] = cursor.node.getChildren('HeaderMark');
      heading = source.slice(opening?.to ?? cursor.from + level, closing?.from ?? cursor.to).trim();
    } else {
      heading = lines
        .slice(startIndex, endIndex)
        .map(({ start, end }) => source.slice(start, end).trim())
        .join('\n');
    }
    headings.push({ heading, level, startLine, endLine });
  } while (cursor.next());

  const result = Array.from(headings);
  const following: Heading[] = [];
  for (let index = result.length - 1; index >= 0; index--) {
    const heading = result[index]!;
    while (following.at(-1) && following.at(-1)!.level > heading.level) following.pop();
    const next = following.at(-1);
    result[index] = { ...heading, endLine: next ? next.startLine - 1 : lines.length };
    following.push(heading);
  }
  return result;
}

function createResult(options: InspectOptions, totalMatches: number): InspectResult {
  return {
    file: options.file,
    format: 'markdown',
    entries: [],
    queryComplete: true,
    outputOmitted: false,
    sampled: false,
    totalMatches,
    returnedMatches: 0,
  };
}

function rejectUnsupportedOptions(options: InspectOptions) {
  if (
    options.paths !== undefined ||
    options.fields !== undefined ||
    options.match !== undefined ||
    options.numericColumns !== undefined ||
    options.document !== undefined ||
    options.depth !== undefined
  )
    throw new InspectQueryError(
      'markdown-options',
      'Markdown supports heading exploration and line-range retrieval only. Search it with Grep.',
    );
}

function inspectHeadings(headings: Heading[], options: InspectOptions): InspectResult {
  if (options.lines !== undefined)
    throw new InspectQueryError(
      'markdown-lines-mode',
      'Line ranges are only available in get mode.',
    );

  const offset = options.offset ?? 0;
  const limit = options.limit ?? 20;
  const result = createResult(options, headings.length);
  const budget = inspectResponseBudget(options, 160);
  let consumed = 0;

  for (const heading of headings.slice(offset, offset + limit)) {
    const entry: HeadingEntry = {
      heading: heading.heading,
      level: heading.level,
      span: { startLine: heading.startLine, endLine: heading.endLine },
    };
    result.entries.push(entry);
    if (budget.accepts(result)) {
      consumed++;
      continue;
    }
    result.entries.pop();
    if (consumed > 0) break;
    result.outputOmitted = true;
    result.diagnostics = [
      { code: 'result-budget', message: 'A Markdown heading exceeds the response limit.' },
    ];
    consumed++;
    break;
  }

  result.returnedMatches = result.entries.length;
  const hasMore = offset + consumed < headings.length;
  result.queryComplete = !hasMore && result.diagnostics === undefined;
  if (hasMore) {
    result.nextOffset = offset + consumed;
    result.outputOmitted = true;
  }
  if (headings.length === 0) {
    result.queryComplete = true;
    result.diagnostics = [
      { code: 'no-headings', message: 'The file has no headings. Read it with lines.' },
    ];
  }
  return result;
}

function inspectLines(text: string, lines: Line[], options: InspectOptions): InspectResult {
  const selection = options.lines;
  if (!selection)
    throw new InspectQueryError(
      'markdown-lines-required',
      'Provide start and end line numbers in get mode.',
    );
  if (
    !Number.isSafeInteger(selection.start) ||
    !Number.isSafeInteger(selection.end) ||
    selection.start < 1 ||
    selection.end < selection.start
  )
    throw new InspectQueryError('markdown-lines-invalid', 'The requested line range is invalid.');
  const last = `The last line of the file is ${lines.length}`;
  if (selection.start > lines.length)
    throw new InspectQueryError('markdown-lines-out-of-range', `${last}, so it has none of these.`);

  // > An agent often guesses the end. A refusal would cost it a turn.
  const lastSelected = Math.min(selection.end, lines.length);
  const count = lastSelected - selection.start + 1;
  const offset = options.offset ?? 0;
  const result = createResult(options, count);
  if (lastSelected < selection.end)
    result.diagnostics = [{ code: 'lines-shortened', message: `${last}.` }];
  const budget = inspectResponseBudget(options, 160);
  let consumed = 0;
  let lastLine = selection.start - 1;

  for (let index = selection.start - 1 + offset; index < lastSelected; index++) {
    const line = lines[index]!;
    const end = line.end;
    const value = text.slice(lines[selection.start - 1 + offset]!.start, end);
    const span = { startLine: selection.start + offset, endLine: index + 1 };
    const entry: TextEntry = {
      path: '#L' + span.startLine + '-L' + span.endLine,
      span,
      value,
    };
    result.entries = [entry];
    if (budget.accepts(result)) {
      consumed++;
      lastLine = index + 1;
      continue;
    }
    result.entries = [];
    result.outputOmitted = true;
    result.queryComplete = false;
    if (consumed === 0)
      result.diagnostics = [
        ...(result.diagnostics ?? []),
        { code: 'result-budget', message: 'A selected Markdown line exceeds the response limit.' },
      ];
    break;
  }

  if (consumed > 0) {
    const line = lines[selection.start - 1 + offset]!;
    const end = lines[lastLine - 1]!.end;
    result.entries = [
      {
        path: '#L' + (selection.start + offset) + '-L' + lastLine,
        span: { startLine: selection.start + offset, endLine: lastLine },
        value: text.slice(line.start, end),
      },
    ];
  }
  result.returnedMatches = consumed;
  const hasMore = offset + consumed < count;
  result.queryComplete = !hasMore && consumed > 0;
  if (hasMore && consumed > 0) {
    result.nextOffset = offset + consumed;
    result.outputOmitted = true;
  }
  return result;
}

/** A heading as a reader would type it: without marks, emphasis or case. */
function normal(heading: string): string {
  return heading
    .replace(/^#+\s*/, '')
    .replace(/[*_`]/g, '')
    .trim()
    .toLowerCase();
}

/** The lines of the section under a heading. Several matches come back as headings to choose from. */
function inspectSection(text: string, headings: Heading[], options: InspectOptions) {
  const wanted = normal(options.section!);
  let matches = headings.filter(({ heading }) => normal(heading) === wanted);
  if (!matches.length) matches = headings.filter(({ heading }) => normal(heading).includes(wanted));
  const [match] = matches;
  if (!match)
    throw new InspectQueryError(
      'section-missing',
      'No heading matches this section. Call the tool without section to list the headings.',
    );
  if (matches.length > 1) {
    const { lines: _, section: __, ...rest } = options;
    const result = inspectHeadings(matches, rest);
    result.diagnostics = [
      ...(result.diagnostics ?? []),
      { code: 'section-ambiguous', message: 'Several headings match. Read one with lines.' },
    ];
    return result;
  }
  const lines = { start: match.startLine, end: match.endLine };
  return inspectLines(text, linesOf(text), { ...options, lines });
}

/** Front matter is no Markdown: its last line and the closing `---` would read as a heading. */
function withoutFrontMatter(source: string): string {
  const matter = /^---\n[\s\S]*?\n---(?=\n|$)/.exec(source)?.[0];
  return matter ? matter.replace(/[^\n]/g, ' ') + source.slice(matter.length) : source;
}

/** Return a bounded Markdown heading outline or the requested source lines. */
export function inspectMarkdown(text: string, options: InspectOptions): InspectResult {
  rejectUnsupportedOptions(options);
  const mode = options.mode ?? 'auto';
  if (mode !== 'auto' && mode !== 'structure' && mode !== 'get')
    throw new InspectQueryError(
      'markdown-mode',
      'Markdown supports auto, structure, and get modes.',
    );
  // > Lines outside get mode would be ignored and answered with the headings.
  if (options.lines !== undefined && mode !== 'get')
    throw new InspectQueryError('markdown-lines', 'Lines apply in get mode only.');
  if (options.section !== undefined && (mode !== 'get' || options.lines !== undefined))
    throw new InspectQueryError('markdown-section', 'Give section or lines, in get mode.');
  if (mode === 'get' && options.section === undefined)
    return inspectLines(text, linesOf(text), options);
  // > Lezer splits at LF. Normalize only the outline input and map its offsets to line numbers.
  const source = withoutFrontMatter(text.replace(/\r\n?/g, '\n'));
  const headings = headingsOf(source, linesOf(source));
  return mode === 'get'
    ? inspectSection(text, headings, options)
    : inspectHeadings(headings, options);
}

/** Every heading of a text with its level, for an overview of several files. */
export function markdownHeadings(text: string): { heading: string; level: number }[] {
  const source = withoutFrontMatter(text.replace(/\r\n?/g, '\n'));
  return headingsOf(source, linesOf(source));
}
