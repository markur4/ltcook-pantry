/**
 * Asks the question behind each past commit: its message, in the state before it. A listed place is
 * right when the commit changed it. This shows how often the choice that `code_trace` gives for a
 * question has a right place. It calls no model and ranks by words only.
 *
 * Usage: bun evals/code-trace/commits.ts <checkout>...
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { readCode, type Code } from '../../src/code/code.js';
import { isTest, type Source } from '../../src/code/repository.js';
import { SimilarPlaces, type Fitting } from '../../src/code-trace/similar.js';

/** So many commits of each kind and repository, spread over the whole history. */
const COMMITS = 60;
/** A commit that changes more files is seldom about one thing. */
const MOST_FILES = 8;
/** Files that a commit changes whatever it is about, or that no person writes. */
const beside =
  /(?:^|\/)(?:CHANGELOG|BACKLOG|TODO)[^/]*$|(?:^|\/)(?:dist|vendor|node_modules)\/|^plugin\/server\/|[.-]lock/i;
const prose = /\.(?:md|mdx|rst|txt)$/i;
const program = /\.(?:[cm]?[jt]sx?|py|sh|bash|zsh|rs|go|ps1)(?:\.tmpl)?$/;

const kinds: {
  list: 'code' | 'documents' | 'tests';
  type: RegExp;
  counts: (file: string) => boolean;
}[] = [
  {
    list: 'code',
    type: /^(?:feat|fix|perf|refactor)\b/,
    counts: (file) => program.test(file) && !isTest(file),
  },
  { list: 'documents', type: /^docs\b/, counts: (file) => prose.test(file) },
  { list: 'tests', type: /^test\b/, counts: (file) => isTest(file) && program.test(file) },
];

const checkouts = process.argv.slice(2);
if (checkouts.length === 0) throw new Error('Name at least one checkout.');
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync('git', args, { cwd, input, maxBuffer: 1024 ** 3, stdio: 'pipe' });

type Lines = readonly [first: number, last: number][];

/** The lines that a commit changed, by their file, in the state before it. */
function changed(cwd: string, commit: string): Map<string, Lines> {
  const lines = new Map<string, Lines>();
  let file = '';
  const diff = git(cwd, ['diff', '-U0', '--no-renames', '--no-ext-diff', `${commit}^`, commit]);
  for (const line of diff.toString().split('\n')) {
    // > A removed line such as `-- soup` looks like the head of a file, but names none.
    const head = /^--- (?:a\/(.+)|\/dev\/null)$/.exec(line);
    if (head) file = head[1] ?? '';
    const hunk = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
    if (!hunk || !file || beside.test(file)) continue;
    const [first, count] = [Number(hunk[1]), Number(hunk[2] ?? 1)];
    // > New lines stand between two old ones.
    const own = [first, count === 0 ? first + 1 : first + count - 1] as const;
    lines.set(file, [...(lines.get(file) ?? []), [...own]]);
  }
  return lines;
}

const contents = new Map<string, string>();
/** Every text file before a commit. */
function before(cwd: string, commit: string): Source[] {
  const tree = git(cwd, ['ls-tree', '-r', `${commit}^`])
    .toString()
    .trim()
    .split('\n');
  const files = tree.flatMap((line) => {
    const [, hash, file] = /^\S+ blob (\S+)\t(.*)$/.exec(line) ?? [];
    return hash && file ? [{ hash, file }] : [];
  });
  const missing = [...new Set(files.map(({ hash }) => hash))].filter((hash) => !contents.has(hash));
  if (missing.length > 0) {
    const all = git(cwd, ['cat-file', '--batch'], `${missing.join('\n')}\n`);
    let at = 0;
    for (const hash of missing) {
      const start = all.indexOf('\n', at) + 1;
      const size = Number(all.subarray(at, start).toString().split(' ')[2]);
      const content = all.subarray(start, start + size);
      contents.set(hash, content.includes(0) ? '' : content.toString());
      at = start + size + 1;
    }
  }
  return files
    .map(({ hash, file }) => ({ file, text: contents.get(hash)! }))
    .filter(({ text }) => text);
}

const structures = new Map<string, Code | undefined>();
function structure({ file, text }: Source): Code | undefined {
  const key = `${file}\0${Bun.hash(text)}`;
  if (!structures.has(key)) structures.set(key, readCode(file, text));
  return structures.get(key);
}

const similar = new SimilarPlaces({ similar: async () => ({ problem: 'it was left out' }) });
async function ask(sources: readonly Source[], question: string): Promise<Fitting> {
  const texts = new Map(sources.map((source) => [source.file, source]));
  const where = { place: { directory: '/' }, repository: '', sources };
  return similar.fitting(where, question, {
    holds: () => true,
    codeOf: (file) => structure(texts.get(file)!),
    signal: new AbortController().signal,
  });
}

for (const { list, type, counts } of kinds) {
  /** For each commit the position of the first right place, or -1. */
  const found: number[] = [];
  for (const cwd of checkouts) {
    const log = git(cwd, ['log', '--no-merges', '--format=%H %s']).toString().trim().split('\n');
    const own = log.map((line) => [line.slice(0, 40), line.slice(41)] as const);
    const fitting = own.filter(([, subject]) => type.test(subject));
    // > About half of them are left out below.
    const step = Math.max(1, Math.floor(fitting.length / (COMMITS * 2.2)));
    let count = 0;
    for (let at = 0; at < fitting.length && count < COMMITS; at += step) {
      const [commit, subject] = fitting[at]!;
      const question = subject
        .replace(/^\w+(?:\(([^)]*)\))?!?:\s*/, '$1 ')
        .replace(/[^\p{L}\p{N}\p{P} ]/gu, '')
        .trim();
      let lines: Map<string, Lines>;
      try {
        lines = changed(cwd, commit);
      } catch {
        continue; // < The first commit has no state before it.
      }
      for (const file of lines.keys()) if (!counts(file)) lines.delete(file);
      if (lines.size === 0 || lines.size > MOST_FILES || question.split(/\s+/).length < 4) continue;
      const answer = await ask(before(cwd, commit), question);
      const right = ({ file, line, end }: Fitting['code'][number]) =>
        (lines.get(file) ?? []).some(([first, last]) => first <= end && last >= line);
      found.push(answer[list].findIndex(right));
      count++;
    }
    console.log(`${path.basename(path.resolve(cwd))}: ${count} commits for ${list}`);
  }
  const share = (most: number) =>
    `${Math.round((100 * found.filter((at) => at >= 0 && at < most).length) / (found.length || 1))} %`;
  const cells = [1, 3, 5, 8, 15].map((most) => `first ${most}: ${share(most)}`);
  console.log(`${list}, ${found.length} commits, a right place among the ${cells.join(', ')}`);
}
