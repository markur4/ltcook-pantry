/**
 * Asks code_trace about ten renames that really happened, in the state before each rename.
 * Of the files that the commit changed, it counts how many the answer names: first of those with
 * the old name in any spelling, when only the name is asked for. The others never contain the name,
 * so a text search misses them. Of those it counts how many the list of similar places names.
 *
 * Usage: bun evals/code-trace/renames.ts <folder with checkouts of the three repositories>
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createColgrep, type Colgrep } from '../../src/code-trace/colgrep.js';
import { patternOf } from '../../src/code-trace/spelling.js';
import { createCodeTraceTool } from '../../src/code-trace/tool.js';
import { createRun } from '../../src/place/run.js';

interface Rename {
  repository: string;
  /** The commit that renamed. The question is asked in its parent. */
  commit: string;
  name: string;
  meaning: string;
}

const renames: Rename[] = [
  {
    ...{ repository: 'ltcook-pantry', commit: '513d71e', name: 'dev workflow' },
    meaning: 'A just recipe, package script or script that a repository keeps for a recurring job.',
  },
  {
    ...{ repository: 'LTCook-classic', commit: 'ec74e4e4', name: 'IBB' },
    meaning: 'Measures how well agents solve tasks and compares their results.',
  },
  {
    ...{ repository: 'LTCook-classic', commit: '79ca73b8', name: 'Orchestrator' },
    meaning: 'The agent that talks to the user, hands out work and merges the results.',
  },
  {
    ...{ repository: 'LTCook-classic', commit: 'eb93da9f', name: 'Agent Evals' },
    meaning: 'Runs agents on test tasks and scores the answers.',
  },
  {
    ...{ repository: 'LTCook-classic', commit: 'a24d50f6', name: 'Terra' },
    meaning: 'The model in the middle of the price range that workers use by default.',
  },
  {
    ...{ repository: 'apprc', commit: 'd5e0121', name: 'config file' },
    meaning: 'The TOML file that records which storage folders an application has registered.',
  },
  {
    ...{ repository: 'apprc', commit: 'a863c1f', name: 'registry' },
    meaning: 'The file that records where an application keeps its storage.',
  },
  {
    ...{ repository: 'apprc', commit: '129a93c', name: 'default storage' },
    meaning: 'The storage folder that is used when the user names none.',
  },
  {
    ...{ repository: 'apprc', commit: '8b09177', name: 'CLI bridge' },
    meaning: 'Lets the command line of a host application set up and inspect its configuration.',
  },
  {
    ...{ repository: 'apprc', commit: '6a449cb', name: 'version bump' },
    meaning: 'Raises the number of a release in the project files.',
  },
];

const run = createRun();
const without: Colgrep = { similar: async () => ({ problem: 'it was left out' }) };
const checkouts = process.argv[2];
if (!checkouts) throw new Error('Name the folder that holds the checkouts.');
// > ColGREP's index goes by the repository's path. A folder that stays makes a second run fast.
const scratch = path.join(homedir(), '.cache', 'pantry-evals', 'renames');
mkdirSync(scratch, { recursive: true });
const withColgrep = createColgrep(run, { patience: 3_600, cache: path.join(scratch, 'cache') });
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
/** Files that no person renames by hand. */
const generated =
  /(?:^|\/)(?:CHANGELOG\.md|[^/]*lock[^/]*)$|\.(?:png|svg|webp|snap)$|^plugin\/server\//;

/** For each way to ask: in how many renames it named a hidden file, and the share of them all. */
const totals = new Map<string, number[]>();
const written = { files: 0, named: 0, length: 0 };
for (const { repository, commit, name, meaning } of renames) {
  const directory = path.join(scratch, repository);
  if (!existsSync(directory))
    git(scratch, 'clone', '--quiet', '--no-checkout', path.join(checkouts, repository), directory);
  git(directory, 'checkout', '--quiet', '--force', '--detach', `${commit}~1`);
  const before = ['diff', '--no-renames', '--diff-filter=MD', '--name-only', `${commit}~1`, commit];
  const changed = git(directory, ...before)
    .split('\n')
    .filter((file) => !generated.test(file));
  const has = (file: string) =>
    patternOf(name).test(readFileSync(path.join(directory, file), 'utf8'));
  const hidden = changed.filter((file) => !has(file));
  const open = changed.filter(has);
  const places = String(
    await createCodeTraceTool(run, without).invoke(
      { names: [name], code: 'none' },
      { workspace: directory, signal: AbortSignal.timeout(60_000) },
    ),
  );
  const listed = open.filter((file) => places.includes(file)).length;
  written.files += open.length;
  written.named += listed;
  written.length += places.length;
  const cells = [`files with the name: ${listed} of ${open.length}, ${places.length} characters`];
  for (const [question, asked] of [
    ['name', { names: [name], question: name, code: 'none' }],
    ['name and meaning', { names: [name], question: meaning, code: 'none' }],
  ] as const)
    for (const [part, colgrep] of [
      ['keywords', without],
      ['both', withColgrep],
    ] as const) {
      const context = { workspace: directory, signal: AbortSignal.timeout(3_600_000) };
      const answer = String(await createCodeTraceTool(run, colgrep).invoke(asked, context));
      const list = answer.slice(answer.search(/^Places that may belong to it/m));
      const named = new Set([...list.matchAll(/^(\S.*?):\d+-\d+/gm)].map((match) => match[1]!));
      const count = hidden.filter((file) => named.has(file)).length;
      const key = `${question}, ${part}`;
      // > The list has twelve places, so more hidden files than that cannot all be in it.
      const share = count / Math.min(12, hidden.length);
      if (hidden.length > 0) totals.set(key, [...(totals.get(key) ?? []), share]);
      cells.push(`${key}: ${count}`);
    }
  console.log(`${repository} ${name}, ${hidden.length} hidden files\n  ${cells.join(' | ')}`);
}
console.log(
  `files with the name: ${written.named} of ${written.files}, ` +
    `${Math.round(written.length / renames.length)} characters on average`,
);
for (const [key, shares] of totals) {
  const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
  const hit = shares.filter((share) => share > 0).length;
  console.log(
    `${key}: ${Math.round(100 * mean)} % of the hidden files, at least one in ${hit} of ${shares.length} renames`,
  );
}
