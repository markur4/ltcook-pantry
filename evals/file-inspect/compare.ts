/**
 * Compares `file_inspect` with Claude Code's Read and Grep on eight tasks over real files, in
 * characters of tool output and without a model. Usage, from the repository root:
 *
 *   bun evals/file-inspect/compare.ts <LTCook checkout>
 *
 * Read and Grep are rebuilt from the file: Read prefixes each line with its number, as Claude
 * Code shows it, and Grep prints `line:text` for a match and `line-text` for context. Both
 * sides know exactly what to ask for: Read and Grep the lines and patterns, file_inspect the
 * keys and headings. jq and yq run for real where they are installed; they are not part of the rule,
 * because Windows lacks them. Run `bun run build` first, because the tool starts the built parser.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { createFileInspectTool } from '../../src/files/tool.js';

const ltcook = process.argv[2];
if (!ltcook) throw new Error('Name the LTCook checkout: bun evals/file-inspect/compare.ts <path>');
const pantry = path.join(import.meta.dir, '../..');
const tool = createFileInspectTool({ node: Bun.which('node')! });

/** What the agent gets: an object reaches it as JSON. */
async function inspect(file: string, request: object = {}): Promise<string> {
  const { signal } = new AbortController();
  const answer = await tool.invoke({ file, ...request }, { workspace: pantry, signal });
  return typeof answer === 'string' ? answer : JSON.stringify(answer);
}

// ===============================================================
// The built-in tools, rebuilt
// ===============================================================

function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

function read(text: string, offset = 1, limit?: number): string {
  const lines = linesOf(text);
  const end = limit === undefined ? lines.length : offset - 1 + limit;
  return lines
    .slice(offset - 1, end)
    .map((line, index) => `${String(offset + index).padStart(6)}\t${line}`)
    .join('\n');
}

function grep(text: string, pattern: RegExp, { after = 0, max = Infinity } = {}): string {
  const lines = linesOf(text);
  const shown = new Map<number, boolean>();
  let found = 0;
  for (const [index, line] of lines.entries()) {
    if (found >= max) break;
    if (!pattern.test(line)) continue;
    found++;
    shown.set(index, true);
    for (let next = index + 1; next <= index + after && next < lines.length; next++)
      if (!shown.has(next)) shown.set(next, false);
  }
  const out: string[] = [];
  let last = -2;
  for (const index of [...shown.keys()].sort((a, b) => a - b)) {
    if (last >= 0 && index > last + 1) out.push('--');
    out.push(`${index + 1}${shown.get(index) ? ':' : '-'}${lines[index]}`);
    last = index;
  }
  return out.join('\n');
}

/** The first line, counted from 1, that matches after a given line. */
function lineOf(text: string, pattern: RegExp, after = 0): number {
  return linesOf(text).findIndex((line, index) => index >= after && pattern.test(line)) + 1;
}

function program(name: string, args: string[]): string | undefined {
  const done = spawnSync(name, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return done.status === 0 ? done.stdout : undefined;
}

// ===============================================================
// The tasks
// ===============================================================

interface Task {
  file: string;
  question: string;
  /** Every one of these must appear in a route's output. */
  answer: string[];
  /** Each route is a list of calls, as an agent would make them. */
  builtIn: Record<string, (text: string) => string[]>;
  inspect: object;
  shell?: (file: string) => string | undefined;
}

const at = (root: string, file: string) => path.join(root, file);
const lock = JSON.parse(readFileSync(at(ltcook, 'package-lock.json'), 'utf8'));
const uv = Bun.TOML.parse(readFileSync(at(ltcook, 'uv.lock'), 'utf8')) as {
  package: { name: string; version: string }[];
};
const ci = parseYaml(readFileSync(at(ltcook, '.github/workflows/ci.yml'), 'utf8')) as {
  jobs: Record<string, { 'runs-on': string }>;
};
const pydantic = uv.package.find((each) => each.name === 'pydantic')!.version;
const rootDependencies = Object.keys(lock.packages[''].devDependencies);

/** The headings of levels 1 and 2, outside code fences. */
function topHeadings(text: string): string[] {
  let fenced = false;
  return linesOf(text).flatMap((line) => {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) fenced = !fenced;
    return !fenced && /^#{1,2} /.test(line) ? [line.replace(/^#+ /, '')] : [];
  });
}
const references = topHeadings(readFileSync(at(ltcook, 'docs/References.md'), 'utf8'));

const tasks: Task[] = [
  {
    file: at(ltcook, 'pyproject.toml'),
    question: 'What does the small `pyproject.toml` configure?',
    answer: ['[project.scripts]', 'ltcook = "ltcook.main:main"'],
    builtIn: { 'Read the file': (text) => [read(text)] },
    inspect: {},
  },
  {
    file: at(pantry, 'package.json'),
    question: 'Which scripts and dependencies does a small `package.json` list?',
    answer: ['"build": "bun build.ts"', '"zod"'],
    builtIn: { 'Read the file': (text) => [read(text)] },
    inspect: {},
  },
  {
    file: at(ltcook, 'package-lock.json'),
    question: 'Which version of `yaml` is locked?',
    answer: [lock.packages['node_modules/yaml'].version],
    builtIn: {
      'Grep the entry with 3 lines after it': (text) => [
        grep(text, /^ {4}"node_modules\/yaml": \{$/, { after: 3 }),
      ],
    },
    inspect: { paths: ['packages["node_modules/yaml"].version'] },
    shell: (file) => program('jq', ['-r', '.packages["node_modules/yaml"].version', file]),
  },
  {
    file: at(ltcook, 'package-lock.json'),
    question: 'Which packages does the root project need for development?',
    answer: rootDependencies.map((name) => `"${name}"`),
    builtIn: {
      'Grep where the root entry ends, Read up to there': (text) => {
        const end = lineOf(text, /^ {4}"node_modules\//);
        return [grep(text, /^ {4}"node_modules\//, { max: 1 }), read(text, 1, end - 1)];
      },
      'Grep the block with exact context': (text) => {
        const start = lineOf(text, /^ {6}"devDependencies": \{$/);
        const end = lineOf(text, /^ {6}\},?$/, start);
        return [grep(text, /^ {6}"devDependencies": \{$/, { after: end - start, max: 1 })];
      },
    },
    inspect: { paths: ['packages[""].devDependencies'] },
    shell: (file) => program('jq', ['.packages[""].devDependencies', file]),
  },
  {
    file: at(ltcook, '.github/workflows/ci.yml'),
    question: 'Which jobs does CI run, and on which runners?',
    answer: Object.entries(ci.jobs).flatMap(([job, { 'runs-on': runner }]) => [job, runner]),
    builtIn: {
      'Read the file': (text) => [read(text)],
      'Grep two-space keys and `runs-on`': (text) => [grep(text, /^ {2}[\w-]+:\s*$|^\s+runs-on:/)],
    },
    inspect: { paths: ['jobs.*.runs-on'] },
    shell: (file) =>
      program('yq', ['.jobs | to_entries | .[] | .key + ": " + .value."runs-on"', file]),
  },
  {
    file: at(ltcook, 'uv.lock'),
    question: 'Which version of `pydantic` is locked?',
    answer: [pydantic],
    builtIn: {
      'Grep the name with 1 line after it': (text) => [
        grep(text, /^name = "pydantic"$/, { after: 1 }),
      ],
    },
    inspect: { paths: ['package[name=pydantic].version'] },
  },
  {
    file: at(ltcook, 'docs/References.md'),
    question: 'Which sections does a long reference have, and where?',
    answer: references,
    builtIn: { 'Grep the headings': (text) => [grep(text, /^#{1,6} /)] },
    inspect: { limit: 100, maxOutputTokens: 4_000 },
  },
  {
    file: at(pantry, 'docs/Design.md'),
    question: 'What does the Design say about worktrees?',
    answer: ['### Create and remove worktrees with two tools'],
    builtIn: {
      'Grep the headings, Read the section': (text) => {
        const start = lineOf(text, /^### Create and remove worktrees/);
        const end = lineOf(text, /^#{1,3} /, start);
        return [grep(text, /^#{1,3} /), read(text, start, end - start)];
      },
      'Grep the heading, Read the section': (text) => {
        const start = lineOf(text, /^### Create and remove worktrees/);
        const end = lineOf(text, /^#{1,3} /, start);
        return [grep(text, /^### Create and remove worktrees/), read(text, start, end - start)];
      },
    },
    inspect: { section: 'Create and remove worktrees with two tools', maxOutputTokens: 4_000 },
  },
];

// ===============================================================
// Counting
// ===============================================================

const count = (value: number) => value.toLocaleString('en-US');
const rows: string[] = [];
for (const task of tasks) {
  const text = readFileSync(task.file, 'utf8');
  if (task.answer.length === 0) throw new Error(`No answer to check: ${task.question}`);
  const name = path.basename(task.file);
  const answered = (outputs: string[]) =>
    task.answer.every((part) => outputs.some((output) => output.includes(part)));
  const size = (outputs: string[]) => outputs.reduce((sum, output) => sum + output.length, 0);
  const builtIn = Object.entries(task.builtIn)
    .map(([route, calls]) => ({ route, outputs: calls(text) }))
    .filter(({ outputs }) => answered(outputs))
    .map(({ route, outputs }) => ({ route, characters: size(outputs), calls: outputs.length }))
    .sort((a, b) => a.characters - b.characters)[0];
  const mine = [await inspect(task.file, task.inspect)];
  if (!builtIn) throw new Error(`No built-in route answers: ${task.question}`);
  const shell = task.shell?.(task.file);
  const complete = answered(mine.map((answer) => answer.replaceAll('\\"', '"')));
  const wins = complete && size(mine) < builtIn.characters;
  const inspected = `${count(size(mine))}${complete ? '' : ', incomplete'}`;
  rows.push(
    `| ${task.question} | \`${name}\`, ${count(text.length)} | ${builtIn.route}: ${count(builtIn.characters)} in ${builtIn.calls} | ${inspected} | ${shell === undefined ? 'n/a' : count(shell.length)} | ${wins ? 'yes' : 'no'} |`,
  );
}
console.log(
  [
    '| Task | File and its characters | Cheapest Read or Grep route: characters in calls | file_inspect: characters in one call | jq or yq | file_inspect wins |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n'),
);
