/**
 * The `repo_trace` tool: several leads in one search, with the lines around the best hits.
 * Git searches where the repository lives, so a repository in WSL is searched inside WSL.
 */
import { readFile } from 'node:fs/promises';
import * as z from 'zod';
import { excerpt, hostPath, locate, type Place, type Run } from '../place/run.js';
import type { Tool } from '../tools/tool.js';

const singleLine = (text: string) => !/[\0\r\n]/.test(text);

const lead = z.strictObject({
  kind: z
    .enum(['name', 'text', 'pattern'])
    .describe(
      '`name`: a whole identifier, such as a function or a setting. `text`: literal text, such as a message. `pattern`: a Perl-compatible regular expression.',
    ),
  query: z.string().min(1).max(500).refine(singleLine, 'Use one line.'),
});

const input = z.strictObject({
  leads: z
    .array(lead)
    .min(1)
    .max(5)
    .describe('What to look for. Give the names and texts that the question mentions.'),
  paths: z
    .array(z.string().min(1).refine(singleLine, 'Use one line.'))
    .max(10)
    .optional()
    .describe(
      'Search only these paths or globs, as Git understands them, such as `src/` or `*.py`.',
    ),
  checkout: z
    .string()
    .min(1)
    .optional()
    .describe('Absolute path of the checkout or folder. Defaults to the project directory.'),
});

type Lead = z.infer<typeof lead>;

/** Hits that are read in all. More would only be counted. */
const maxHits = 1000;
/** Characters of source in one answer. */
const maxCharacters = 10_000;
/** A longer line is cut, because it is mostly generated or minified. */
const maxLineLength = 240;

export function createRepoTraceTool(run: Run): Tool {
  return {
    name: 'repo_trace',
    description:
      'Search the repository for up to five leads at once and return the lines around the best hits, with line numbers. Use it in place of several rounds of Grep and Read when a question names identifiers or messages, such as "why does this message appear?" or "where is this setting read?". Definitions come before uses and code before tests. The result lists the hits it does not show, with their lines, so a follow-up Read can fetch exactly those. Searches the files that Git tracks or would add, without ignored ones.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,
    async invoke(raw, { workspace, signal }) {
      const { leads, paths = [], checkout } = input.parse(raw);
      const home = locate(workspace);
      const place = checkout === undefined ? home : locate(checkout, home);
      return trace(run, place, leads, paths, signal);
    },
  };
}

// ===============================================================
// == Search

interface Hit {
  lead: number;
  path: string;
  line: number;
  text: string;
  definition: boolean;
  score: number;
}

interface Found {
  hits: Hit[];
  /** Hits beyond `maxHits`, counted by Git but not read. */
  more: boolean;
  problem?: string;
}

async function trace(
  run: Run,
  place: Place,
  leads: Lead[],
  paths: string[],
  signal: AbortSignal,
): Promise<string> {
  const found = await Promise.all(
    leads.map((lead, index) => search(run, place, lead, index, paths, signal)),
  );
  const all = found.flatMap(({ hits }) => hits);
  const minor = await lesserFiles(run, place, [...new Set(all.map(({ path }) => path))], signal);
  for (const hit of all) hit.score = score(hit, minor.has(hit.path));
  return report(place, leads, found, await windows(place, leads, found, minor));
}

async function search(
  run: Run,
  place: Place,
  lead: Lead,
  index: number,
  paths: string[],
  signal: AbortSignal,
): Promise<Found> {
  const how = { name: ['-w', '-F'], text: ['-F'], pattern: ['-P'] }[lead.kind];
  const grep = (scope: string[]) =>
    run(
      place,
      'git',
      // > At most 50 hits per file keep one generated file from filling the answer.
      [
        'grep',
        '-n',
        '-I',
        '--null',
        '--max-count=50',
        ...scope,
        ...how,
        '-e',
        lead.query,
        '--',
        ...paths,
      ],
      { signal, timeoutSeconds: 30 },
    );
  let result = await grep(['--untracked']);
  // > Outside of a repository, Git searches the folder itself.
  if (result.code === 128 && /not a git repository/i.test(result.stderr))
    result = await grep(['--no-index']);
  if (result.code === 1 && !result.stderr.trim()) return { hits: [], more: false };
  if (result.code !== 0)
    return {
      hits: [],
      more: false,
      problem: result.timedOut
        ? 'Git did not finish within 30 seconds. Name `paths` to search less.'
        : (result.searched ?? (excerpt(result) || `Git ended with code ${result.code}.`)),
    };
  const lines = result.stdout.split('\n').filter(Boolean);
  const hits = lines.slice(0, maxHits).flatMap((entry) => {
    const [path, number, ...text] = entry.split('\0');
    const line = Number(number);
    if (!path || !Number.isInteger(line)) return [];
    const content = text.join('\0');
    return [
      { lead: index, path, line, text: content, definition: defines(lead, content), score: 0 },
    ];
  });
  return { hits, more: lines.length > maxHits };
}

/** Whether a line declares the name, in the common forms of the common languages. */
function defines({ kind, query }: Lead, line: string): boolean {
  if (kind !== 'name') return false;
  const name = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [
    String.raw`\b(?:function\*?|class|def|interface|type|enum|struct|trait|fn|func|module|namespace|macro)\s+${name}\b`,
    String.raw`\b(?:const|let|var|val)\s+${name}\b\s*[:=]`,
    String.raw`^\s*(?:export\s+)?(?:(?:public|private|protected|static|async|override|readonly)\s+)*${name}\s*(?:<[^>]*>)?\([^;]*\)\s*(?::\s*[^;{]+)?\{\s*$`,
    String.raw`^${name}\s*(?:=(?!=)|:(?![:=]))`,
  ].some((form) => new RegExp(form).test(line));
}

const testPath =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?)\/|\.(?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+$/;
const lockFile =
  /(?:^|\/)(?:package-lock\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/;
const code = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|rb|php|swift|c|cc|cpp|h|hpp|sh|ps1|lua)$/;

function score(hit: Hit, lesser: boolean): number {
  return (
    (hit.definition ? 8 : 0) +
    (testPath.test(hit.path) ? 0 : 3) +
    (code.test(hit.path) ? 1 : 0) -
    (lesser || hit.text.length > maxLineLength * 2 ? 20 : 0)
  );
}

/** Generated, vendored, minified and lock files. They come last. */
async function lesserFiles(run: Run, place: Place, paths: string[], signal: AbortSignal) {
  const lesser = new Set(paths.filter((path) => lockFile.test(path) || /\.min\.[^/]+$/.test(path)));
  if (!paths.length) return lesser;
  const told = await run(
    place,
    'git',
    ['check-attr', '-z', '--stdin', 'linguist-generated', 'linguist-vendored'],
    { signal, timeoutSeconds: 30, input: paths.join('\0') },
  );
  // > Each answer is path, attribute and value, each ended by a zero byte.
  const parts = told.code === 0 ? told.stdout.split('\0') : [];
  for (let index = 0; index + 2 < parts.length; index += 3)
    if (parts[index + 2] === 'true' || parts[index + 2] === 'set') lesser.add(parts[index]!);
  return lesser;
}

// ===============================================================
// == Excerpts

interface Window {
  path: string;
  start: number;
  end: number;
  /** The leads with a hit inside, each marked when the hit is a definition. */
  marks: Map<number, boolean>;
  score: number;
  lines: string[];
  /** Whether the answer had room for it. */
  printed?: boolean;
}

async function windows(place: Place, leads: Lead[], found: Found[], lesser: Set<string>) {
  const perLead = leads.length <= 2 ? 6 : 4;
  const chosen: Hit[] = [];
  for (const { hits } of found) {
    const perFile = new Map<string, number>();
    const ranked = hits
      .filter((hit) => !lesser.has(hit.path))
      .toSorted((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line);
    for (const hit of ranked) {
      if (chosen.filter((other) => other.lead === hit.lead).length >= perLead) break;
      const count = perFile.get(hit.path) ?? 0;
      if (count >= 2) continue;
      perFile.set(hit.path, count + 1);
      chosen.push(hit);
    }
  }

  const files = new Map<string, Promise<string[] | undefined>>();
  const read = (path: string) => {
    if (!files.has(path))
      files.set(
        path,
        readFile(hostPath(place, path), 'utf8').then(
          (text) => {
            const lines = text.split(/\r?\n/);
            if (lines.at(-1) === '') lines.pop(); // < The newline that ends the file starts no line.
            return lines;
          },
          () => undefined,
        ),
      );
    return files.get(path)!;
  };

  const result: Window[] = [];
  for (const hit of chosen.toSorted((a, b) => b.score - a.score)) {
    const lines = await read(hit.path);
    if (!lines) continue;
    const start = Math.max(1, hit.line - (hit.definition ? 2 : 4));
    const end = Math.min(lines.length, hit.line + (hit.definition ? 18 : 6));
    const near = result.find(
      (window) => window.path === hit.path && start <= window.end + 2 && end >= window.start - 2,
    );
    if (near) {
      near.start = Math.min(near.start, start);
      near.end = Math.max(near.end, end);
      near.marks.set(hit.lead, (near.marks.get(hit.lead) ?? false) || hit.definition);
      continue;
    }
    const marks = new Map([[hit.lead, hit.definition]]);
    result.push({ path: hit.path, start, end, marks, score: hit.score, lines });
  }
  return result;
}

// ===============================================================
// == Answer

function report(place: Place, leads: Lead[], found: Found[], windows: Window[]): string {
  const shown: string[] = [];
  let characters = 0;
  const covered = (hit: Hit) =>
    windows.some(
      (window) =>
        window.printed &&
        window.path === hit.path &&
        hit.line >= window.start &&
        hit.line <= window.end,
    );
  for (const window of windows) {
    const body = window.lines
      .slice(window.start - 1, window.end)
      .map((text, index) => {
        const cut = text.length > maxLineLength ? `${text.slice(0, maxLineLength)} …` : text;
        return `${String(window.start + index).padStart(5)}  ${cut}`;
      })
      .join('\n');
    const marks = [...window.marks]
      .map(([index, definition]) => `lead ${index + 1}${definition ? ', definition' : ''}`)
      .join('; ');
    const text = `── ${window.path}:${window.start}-${window.end} · ${marks}\n${body}`;
    if (characters + text.length > maxCharacters && shown.length) continue;
    characters += text.length;
    window.printed = true;
    shown.push(text);
  }

  const summary = leads.map((lead, index) => {
    const { hits, more, problem } = found[index]!;
    const label = `Lead ${index + 1} · ${lead.kind} \`${lead.query}\``;
    if (problem) return `${label}: ${problem}`;
    if (!hits.length) return `${label}: no hit.`;
    const fileCount = new Set(hits.map(({ path }) => path)).size;
    const showing = hits.filter(covered).length;
    const total = more
      ? `more than ${maxHits} hits`
      : `${hits.length} hit${hits.length > 1 ? 's' : ''}`;
    return `${label}: ${total} in ${fileCount} file${fileCount > 1 ? 's' : ''}, ${showing} shown.`;
  });

  const rest = leads.flatMap((_, index) => {
    const byFile = new Map<string, number[]>();
    for (const hit of found[index]!.hits.filter((hit) => !covered(hit)))
      byFile.set(hit.path, [...(byFile.get(hit.path) ?? []), hit.line]);
    if (!byFile.size) return [];
    const files = [...byFile]
      .slice(0, 12)
      .map(
        ([path, lines]) =>
          `${path} (${lines.slice(0, 6).join(', ')}${lines.length > 6 ? ', …' : ''})`,
      );
    const more = byFile.size > 12 ? `, and ${byFile.size - 12} more files` : '';
    return [`- Lead ${index + 1}: ${files.join(', ')}${more}`];
  });

  return [
    `Searched ${place.directory}.`,
    ...summary,
    ...(shown.length ? ['', ...shown] : []),
    ...(rest.length ? ['', 'Hits not shown, with their lines:', ...rest] : []),
  ].join('\n');
}
