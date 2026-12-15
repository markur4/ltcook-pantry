/**
 * Answers two questions about a name in one call: where does it stand, and what means the same
 * under another name? The first answer is complete. The second is a guess from two rankings.
 */
import type { Place, Run } from '../place/run.js';
import type { Colgrep } from './colgrep.js';
import { KeywordIndex, wordsIn } from './keywords.js';
import { piecesOf, type Piece } from './pieces.js';

/** How many places without the name an answer shows. */
const SIMILAR = 12;
/** ColGREP's answer starts with places that have the name, so this asks for many more. */
const ASKED = 1_000;
/** And how many lines of each. */
const LINES = 4;
/** Up to this many lines are shown with their text. */
const WITH_TEXT = 25;
/** The list of exact places gives up details, never places, to stay below this many characters. */
const EXACT = 6_000;
/** Generated files and data would crowd out what people wrote. They count for exact places only. */
const LARGEST = 512 * 1024;

export interface Question {
  name?: string;
  meaning?: string;
}

/** A file with its lines, as `git grep` read them. */
interface Source {
  file: string;
  lines: string[];
}

export async function codeSearch(
  { run, colgrep }: { run: Run; colgrep: Colgrep },
  place: Place,
  { name, meaning }: Question,
  signal: AbortSignal,
): Promise<string> {
  const options = { signal, timeoutSeconds: 60 };
  const folders = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'];
  const where = await run(place, 'git', folders, options);
  if (where.code === 127) return `Git was not found. ${where.searched}`;
  const [root, shared] = where.stdout.trim().split('\n');
  if (where.code !== 0 || !root || !shared)
    return `${place.directory} is no Git checkout. code_search reads Git repositories. Use Grep here.`;
  // > Every clone of a repository names the same remote, so they can share one index.
  const remote = await run(place, 'git', ['config', '--get', 'remote.origin.url'], options);
  const repository = remote.stdout.trim() || shared;

  // > One command reads every text file that Git does not ignore, also through WSL.
  const read = ['grep', '--untracked', '-I', '-n', '-z', '--heading', '--no-color', ''];
  const all = await run({ ...place, directory: root }, 'git', read, {
    ...{ ...options, maxOutput: 400 * 1024 * 1024 },
  });
  if (all.code > 1) return `Git could not read the files of ${root}.`;
  const sources = sourcesOf(all.stdout);

  const pattern = name === undefined ? undefined : patternOf(name);
  const exact = pattern && name ? exactPlaces(sources, name, pattern) : undefined;
  const pieces = sources
    .filter(({ file, lines }) => written(file, lines))
    .flatMap(({ file, lines }) => piecesOf(file, lines));
  // > A piece with the name is in the exact list already.
  const others = pattern ? pieces.filter(({ text }) => !text.match(pattern)) : pieces;
  const question = [name, meaning].filter(Boolean).join('. ');
  const asked = [place, repository, pieces, question, Math.min(pieces.length, ASKED)] as const;
  const byMeaning = await colgrep.similar(...asked, signal);
  const open = new Set(others);
  const keywords = new KeywordIndex(others);
  const ranked = alternate(
    'pieces' in byMeaning ? byMeaning.pieces.filter((piece) => open.has(piece)) : [],
    keywords.rank(question),
  );
  // > Whoever renames opens the files of the exact list anyway. The others are the news.
  const named = new Set(exact?.files);
  const best = onePerFile(ranked);
  const similar = [
    ...best.filter(({ file }) => !named.has(file)),
    ...best.filter(({ file }) => named.has(file)),
  ].slice(0, SIMILAR);

  const source =
    'pieces' in byMeaning
      ? 'by ColGREP and keyword ranking'
      : `by keyword ranking only, because ${byMeaning.problem}`;
  const found = similar
    .map((piece) => show(piece, keywords.telling(piece, question, LINES)))
    .join('\n');
  const title = name
    ? `Places that avoid the name but may belong to it, the best one per file (found ${source}):`
    : `Best matches, one per file (found ${source}):`;
  return [
    ...(exact ? [exact.text, ''] : []),
    ...(similar.length > 0 ? [title, found] : [`Nothing similar was found (searched ${source}).`]),
    ...(name && similar.length > 0
      ? [
          '',
          'These are guesses. If one uses another word for it, search for that word to get all its places.',
        ]
      : []),
  ].join('\n');
}

/** Reads `git grep -z --heading`: a line with the file, then `<number>\0<text>` for each line. */
function sourcesOf(output: string): Source[] {
  const sources: Source[] = [];
  for (const line of output.split('\n')) {
    const at = line.indexOf('\0');
    if (at >= 0) sources.at(-1)?.lines.push(line.slice(at + 1).replace(/\r$/, ''));
    else if (line) sources.push({ file: line, lines: [] });
  }
  return sources;
}

/** Files that often hold secrets. Their lines are counted, but neither shown nor stored. */
const secret =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_rsa|id_ed25519|[^/]*\.(?:key|pem|p12|pfx))$/i;

/** Whether the file is worth ranking: a person probably wrote it, and it holds no secrets. */
function written(file: string, lines: readonly string[]): boolean {
  if (secret.test(file)) return false;
  if (/(?:^|\/)(?:package-lock\.json|[\w.-]+\.lock[b]?|pnpm-lock\.yaml|go\.sum)$/.test(file))
    return false;
  const size = lines.reduce((sum, line) => sum + line.length + 1, 0);
  return size <= LARGEST && size / lines.length < 300;
}

/** Matches the name in every spelling: `resultState`, `RESULT_STATE`, "result state", also across a line break. */
export function patternOf(name: string): RegExp {
  const words = wordsIn(name);
  const literal = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const gap = '(?:[ \\t_./-]{0,2}|[ \\t]*\\n[ \\t]*(?:[*#>|;]+|//+|--)?[ \\t]*)';
  return new RegExp(words.length > 0 ? words.join(gap) : literal, 'giu');
}

function exactPlaces(
  sources: readonly Source[],
  name: string,
  pattern: RegExp,
): { text: string; files: string[] } {
  const forms = new Map<string, number>();
  const found = sources.flatMap(({ file, lines }) => {
    const text = lines.join('\n');
    const places = new Set<number>();
    let line = 0;
    let passed = 0;
    for (const match of text.matchAll(pattern)) {
      for (let next = text.indexOf('\n', passed); next >= 0 && next < match.index;) {
        line++;
        passed = next + 1;
        next = text.indexOf('\n', passed);
      }
      places.add(line);
      const before = /[\p{L}\p{N}_$-]*$/u.exec(
        text.slice(Math.max(0, match.index - 60), match.index),
      );
      const after = /^[\p{L}\p{N}_$-]*/u.exec(
        text.slice(match.index + match[0].length).slice(0, 60),
      );
      const form = `${before?.[0] ?? ''}${match[0]}${after?.[0] ?? ''}`.replace(
        /\s+[*#>|;/-]*\s*/g,
        ' ',
      );
      forms.set(form, (forms.get(form) ?? 0) + 1);
    }
    return places.size > 0 ? [{ file, lines, places: [...places] }] : [];
  });
  const named = sources.map(({ file }) => file).filter((file) => file.match(pattern));
  const inNames = named.length > 0 ? [`In the names of files: ${short(named, 20)}`] : [];
  const count = found.reduce((sum, { places }) => sum + places.length, 0);
  const files = found.map(({ file }) => file);
  if (count === 0)
    return { files, text: [`No line contains "${name}" in any spelling.`, ...inNames].join('\n') };

  const spelled = [...forms].sort((a, b) => b[1] - a[1]).map(([form, times]) => `${form} ${times}`);
  const text = [
    `"${name}" in every spelling: ${plural(count, 'line')} in ${plural(found.length, 'file')}. This list is complete.`,
    `Written as: ${short(spelled, 20)}`,
    ...inNames,
    ...(count <= WITH_TEXT
      ? found.flatMap(({ file, lines, places }) => [
          file,
          ...(secret.test(file)
            ? [`  ${spans(places)} (not shown, because the file may hold secrets)`]
            : places.map((at) => `  ${at + 1}: ${clip(lines[at]!.trim())}`)),
        ])
      : numbered(found)),
  ].join('\n');
  return { text, files };
}

/** Files with their line numbers. Where that is too long, the longest entries keep only their count. */
function numbered(found: readonly { file: string; places: readonly number[] }[]): string[] {
  const entries = found.map(({ file, places }) => ({
    file,
    count: places.length,
    text: `${file}: ${spans(places)}`,
  }));
  let length = entries.reduce((sum, { text }) => sum + text.length + 1, 0);
  let shortened = 0;
  for (const entry of entries.toSorted((a, b) => b.text.length - a.text.length)) {
    if (length <= EXACT) break;
    const text = `${entry.file}: ${plural(entry.count, 'line')}`;
    if (text.length >= entry.text.length) continue;
    length -= entry.text.length - text.length;
    entry.text = text;
    shortened++;
  }
  const hint =
    shortened > 0 ? ['Grep names the lines of a file that shows only their number.'] : [];
  if (length <= EXACT) return [...entries.map(({ text }) => text), ...hint];

  // > Deep folders say more, so take the deepest ones that fit.
  const summaries = [3, 2, 1].map((depth) => byFolder(entries, depth));
  const fitting = summaries.find((lines) => lines.join('\n').length <= EXACT) ?? summaries.at(-1)!;
  return ['Too many files to name, so this counts them by folder:', ...fitting];
}

function byFolder(entries: readonly { file: string; count: number }[], depth: number): string[] {
  const folders = new Map<string, { files: number; lines: number }>();
  for (const { file, count } of entries) {
    const folder = file.split('/').slice(0, -1).slice(0, depth).join('/') || '(top level)';
    const { files, lines } = folders.get(folder) ?? { files: 0, lines: 0 };
    folders.set(folder, { files: files + 1, lines: lines + count });
  }
  return [...folders].map(
    ([folder, { files, lines }]) =>
      `${folder}: ${plural(lines, 'line')} in ${plural(files, 'file')}`,
  );
}

/** `3 5-7 12` for the lines 2, 4, 5, 6 and 11, counted from 0. */
function spans(places: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const at of places) {
    const last = ranges.at(-1);
    if (last && last[1] === at - 1) last[1] = at;
    else ranges.push([at, at]);
  }
  return ranges
    .map(([from, to]) => (from === to ? `${from + 1}` : `${from + 1}-${to + 1}`))
    .join(' ');
}

/** Takes from both lists in turn, so that neither ranking crowds out the other. */
function alternate<T>(first: readonly T[], second: readonly T[]): T[] {
  const turns = Math.max(first.length, second.length);
  const both = Array.from({ length: turns }, (_, at) => [first[at], second[at]]).flat();
  return [...new Set(both.filter((each): each is T => each !== undefined))];
}

function onePerFile(pieces: readonly Piece[]): Piece[] {
  const seen = new Set<string>();
  return pieces.filter(({ file }) => !seen.has(file) && seen.add(file));
}

function show({ file, line, end, name, text }: Piece, chosen: readonly number[]): string {
  const lines = text.split('\n');
  return [
    `${file}:${line}-${end}${name ? ` ${name}` : ''}`,
    ...chosen.map((at) => `  ${line + at}: ${clip(lines[at]!.trim())}`),
  ].join('\n');
}

const clip = (text: string) => (text.length > 160 ? `${text.slice(0, 157)}...` : text);
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const short = (items: readonly string[], most: number) =>
  items.slice(0, most).join(', ') +
  (items.length > most ? `, and ${items.length - most} more` : '');
