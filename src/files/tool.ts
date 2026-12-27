/** The `file_inspect` tool: its description, and which reader answers a call. */
import * as z from 'zod';
import { missingFolder } from '../place/paths.js';
import { createRun, type Run } from '../place/run.js';
import { sessionPlace } from '../place/session.js';
import { BinaryFiles } from './binary-files.js';
import { FolderReader } from './folder.js';
import { Explorer } from './explorer.js';
import { withChanges } from './git-view.js';
import { input, MOST_PARTS, withFile, withRest } from './input.js';
import { entriesOf, placeOf, type Call } from './parts.js';
import { packagedProgram } from './program.js';
import { Queue } from './queue.js';
import { GitReader } from './revision.js';
import { readOrAnswer } from './several-files.js';
import { Refusal, reasonOf, type Tool } from '../tools/tool.js';
import { OPENED, TextFiles, WHOLE } from './text-files.js';

/** The options are for tests: `seconds` shortens the time that the parser may take. */
export function createFileInspectTool({
  run = createRun(),
  node = process.execPath,
  worker = packagedProgram('inspect-worker.mjs'),
  binaryWorker = packagedProgram('binary-worker.mjs'),
  seconds = Infinity,
}: {
  run?: Run;
  node?: string;
  worker?: string;
  binaryWorker?: string;
  seconds?: number;
} = {}): Tool {
  const queue = new Queue();
  const texts = new TextFiles({ node, worker, seconds }, queue);
  const binaries = new BinaryFiles({ node, worker: binaryWorker, seconds }, queue, texts);
  const explorer = new Explorer(new FolderReader(run), texts, binaries);

  return {
    name: 'file_inspect',
    description:
      'Opens and searches files and folders, and shows what changed in Git. In place of `git diff`, ' +
      '`git log` and `git show`, name `main...HEAD`, a commit or `changes` in `file`. It returns the commits ' +
      'with their texts, the files, and each changed line of code inside its whole function, so no second ' +
      'call has to open the changed files. Use it as the first look at a file whose size you do not ' +
      'know, in place of `wc -l`, `cat`, `head` or Read, and in place of `grep` in files that you can ' +
      'name. One call takes several files, each with its own part. Code or other text under ' +
      `${OPENED.toLocaleString('en-US')} characters comes back whole, with line numbers. Longer code ` +
      'comes back as its length and its classes and functions with their lines: read the ones you ' +
      'need in one more call with `names`, or the one around a line with `around`. Longer text ' +
      'comes back from its first line, and `lines` reads on. `match` returns every line that fits a ' +
      'pattern, with the whole function or section around it, so no second call has to read it. ' +
      '`question` returns the functions and sections that fit it. Mode `structure` lists the functions ' +
      'of a short code file too. A folder of code comes back as the top-level declarations of each ' +
      'file with their signatures, and what it re-exports. ' +
      'JSON, JSONL, YAML, TOML, XML, CSV or Markdown, also a huge file, comes back as an ' +
      'overview: its fields, counts and the paths to use next, or the headings of Markdown. Then ' +
      'read exact values with `paths`, filter rows with mode `select`, and ' +
      'summarize with `profile` or `aggregate`. Use it in place of jq, yq, xmllint or a script. ' +
      `Data and Markdown under ${WHOLE.toLocaleString('en-US')} characters come back whole too. ` +
      'It also reads binary files, in place of a script with openpyxl, PIL or sqlite3: Excel and ' +
      'SQLite (tables, columns, and rows with SQL), PDF, Word and PowerPoint (as Markdown), images ' +
      '(pixel size, sha256, embedded text, EXIF), safetensors, and ZIP or tar archives with the ' +
      'files inside. ' +
      'It never writes. To edit a file, Read it first, as editing requires.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,
    // > It should be the first look at a file. An agent that must load it first takes the shell.
    alwaysVisible: true,

    async invoke(raw, { workspace, signal }) {
      const { file, question, checkout, ...request } = input.parse(withFile(raw));
      if (queue.isFull) throw new Refusal('file_inspect is busy with other files. Try again.');
      await queue.whenFree(signal);
      try {
        const names = typeof file === 'string' ? [file] : file;
        const session = await sessionPlace(workspace, [checkout, ...names]);
        const home = checkout === undefined ? session : placeOf(checkout, session);
        const missing = checkout === undefined ? undefined : await missingFolder(home);
        if (missing)
          throw new Refusal(`${missing} Name a folder in \`checkout\`, or leave it out.`);
        const git = new GitReader(run, home, signal);
        const call: Call = { home, checkout, signal, git, kept: new Map() };
        // > One wrong name among several must not cost the agent the others.
        const problems: string[] = [];
        const found = await Promise.all(
          names.map((each) =>
            entriesOf(each, call).catch((error: unknown) => {
              if (names.length === 1) throw error;
              problems.push(`=== ${each}\n${reasonOf(error)}`);
              return [];
            }),
          ),
        );
        const entries = found.flatMap((each) => (Array.isArray(each) ? each : []));
        const comparisons = found.flatMap((each) => (Array.isArray(each) ? [] : [each]));
        if (entries.length > MOST_PARTS)
          throw new Refusal(
            `One call reads up to ${MOST_PARTS} parts, and these are ${entries.length}. Split them over several calls.`,
          );
        const known = async () => {
          if (comparisons.length > 0)
            return withChanges(
              explorer,
              comparisons,
              entries,
              { ...request, question, checkout },
              call,
            );
          // > One file alone can answer with data, and it takes all inputs.
          return question === undefined && entries.length === 1 && problems.length === 0
            ? explorer.explore(withRest(entries[0]!, request), call)
            : readOrAnswer(explorer, entries, question, request, call);
        };
        if (problems.length === 0) return await known();
        if (found.every((each) => Array.isArray(each) && each.length === 0))
          throw new Refusal(problems.join('\n\n'));
        const others = await known().catch((error: unknown) => {
          throw new Refusal([...problems, reasonOf(error)].join('\n\n'));
        });
        return [...problems, others].join('\n\n');
      } finally {
        queue.release();
      }
    },
  };
}
