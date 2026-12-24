/**
 * Counts how often agents chose a pantry tool and how often they did the same job by hand, from
 * Claude Code's session logs. It calls no model. Usage, from the repository root:
 *
 *   just tool-choice [--since 2026-12-01] [--until 2026-12-31] [folder with session logs ...]
 *
 * The times are in UTC, as in the logs.
 * Inside WSL it reads the logs of Claude Code on Windows too.
 * It prints counts, dates, model names and the first characters of session IDs, never a command or
 * a text from a log.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isCompound } from '../../src/code/names.js';
import { whatRan } from '../../src/tools/ran.js';

// ===============================================================
// What counts as the same job
// ===============================================================

const word = String.raw`(?:"[^"]*"|'[^']*'|[^\s;&|"'])+`;
/** A shell that runs the quoted text after it, such as `bash -lc`. */
const shellWithText = String.raw`\b(?:(?:ba|da|k|pw|z)?sh|powershell)(?:\.exe)?\s+(?:-\w+\s+)*-(?:[a-z]*c|Command)\s+`;
// > Where a shell starts a command: a new line, after ; & | (, after `bash -c "`, or after
// > `wsl -e` and `wsl --`.
const start = String.raw`(?:^|[\n;&|(]|${shellWithText}["']|\bwsl(?:\.exe)?\s[^\n;&|]*\s-e\s|\s--\s|\b(?:then|do|else)\s)\s*`;
const before = String.raw`(?:(?:\w+=${word}|timeout\s+\S+|exec|command|env)\s+)*(?:[\w.~/$-]*/)?`;
const rest = String.raw`[^\n;&|]*`;

/** Finds a command where a shell would run it, unless its own arguments contain `without`. */
function command(program: string, without?: string): RegExp {
  const unless = without ? String.raw`(?!${rest}(?:${without}))` : '';
  return new RegExp(`${start}${before}${program}(?![\\w-])${unless}`);
}
const git = (action: string) =>
  String.raw`git(?:\s+(?:-[Cc]\s+${word}|--[\w-]+(?:=${word})?))*\s+${action}`;
const pullRequest = (action: string) => String.raw`gh\s+(?:-R\s+${word}\s+)?pr\s+(?:${action})`;

interface Job {
  name: string;
  tool: string;
  /** The same job in a shell. Left out is what the pantry's tool does not offer. */
  shell?: RegExp;
  /** The same job by a rule that needs more than a pattern, or with one of Claude Code's own tools. */
  builtIn?: (call: Call) => boolean;
  /** Which calls of the tool do this job, when it does several. */
  isMeant?: (call: Call) => boolean;
  /** The first version whose tool does this job. An older session had no choice. */
  since?: string;
}

/** What a name in `file` looks like when only Git knows it, such as `main...HEAD` or `main:src/order.ts`. */
const inGit =
  /^\.{2,3}[^./\\]|[^./\\]\.{2,3}|^changes(?![\w./-])|^(?:HEAD|[0-9a-f]{7,40})(?![\w.-])|^[\w-]+[~^]|^[\w-]{2,}:[^:]*[./]/; // < One letter is a drive of Windows.
const filesOf = ({ input }: Call) => [input.file].flat().map(textOf);

const jobs: Job[] = [
  {
    name: 'Commit',
    tool: 'git_deliver_commit',
    shell: command(git('commit'), String.raw`--amend|--dry-run`),
  },
  {
    name: 'Push a branch',
    tool: 'git_deliver_push',
    shell: command(
      git('push'),
      String.raw`--(?:delete|tags|dry-run|force)|\s-[df]\s|\s:|refs/tags/|[\s:/](?:main|master)(?![\w./-])`,
    ),
  },
  {
    name: 'Open or edit a pull request',
    tool: 'git_deliver_pr',
    shell: command(pullRequest('create|edit'), '--(?:add|remove)-'),
  },
  {
    name: 'Comment on a pull request',
    tool: 'git_deliver_comment',
    shell: command(pullRequest('comment')),
  },
  {
    name: 'Merge a pull request',
    tool: 'git_deliver_merge',
    shell: command(pullRequest('merge'), String.raw`--squash|--rebase|\s-[sr]\s`),
  },
  {
    name: 'Look at a pull request',
    tool: 'git_deliver_status',
    shell: command(
      pullRequest(
        // > Without `--json`, `view` prints the state and the text.
        `checks|status|view(?!${rest}--json)|view(?=${rest}(?:state|title|body|isDraft|merge|headRef|baseRef|[cC]heck|comments|reviews))`,
      ),
    ),
  },
  {
    name: 'Create a worktree',
    tool: 'git_worktree_create',
    shell: command(git(String.raw`worktree\s+add`), String.raw`--detach`),
  },
  {
    name: 'Remove a worktree',
    tool: 'git_worktree_remove',
    shell: command(git(String.raw`worktree\s+remove`)),
  },
  { name: 'Search the web', tool: 'web_search', builtIn: ({ tool }) => tool === 'WebSearch' },
  { name: 'Read a web page', tool: 'web_fetch', builtIn: ({ tool }) => tool === 'WebFetch' },
  {
    name: 'Read a JSON, JSONL, YAML, TOML, XML, CSV or Markdown file',
    tool: 'file_inspect',
    shell: command(
      String.raw`(?:cat|head|tail|jq|yq|sed\s+-n)\s[^\n;&|<>]*\.(?:jsonl?|ya?ml|toml|xml|csv|md)`,
    ),
    builtIn: ({ tool, input }) =>
      tool === 'Read' && /\.(?:jsonl?|ya?ml|toml|xml|csv|md)$/i.test(textOf(input.file_path)),
    isMeant: (call) => filesOf(call).some((file) => !inGit.test(file)),
  },
];

/** The job of `code_trace` that a log can show: a search for the name of something in the code. */
const nameSearch: Job = {
  name: 'Search for a name such as `saveOrder`',
  tool: 'code_trace',
  builtIn: ({ tool, input, folder }) => {
    const hasName = (text: string) => (text.match(/[A-Za-z_$][\w$]{3,}/g) ?? []).some(isCompound);
    if (tool === 'Grep') return hasName(textOf(input.pattern));
    if (tool !== 'Bash') return false;
    // > The logs of a Windows session can lie on Linux, where this count runs.
    const command = textOf(input.command);
    const platform = /\bwsl(?:\.exe)?\s/.test(command) ? 'win32' : process.platform;
    return whatRan(command, folder || '/', platform).commands.some(({ words }) => {
      const [program, action] = words.map(({ text }) => text);
      const isSearch =
        program === 'grep' || program === 'rg' || (program === 'git' && action === 'grep');
      const given = words
        .slice(program === 'git' ? 2 : 1)
        .filter(({ text }) => !text.startsWith('-'));
      // > Without a file it filters the output of another command.
      const readsFiles = program !== 'grep' || given.length > 1;
      return isSearch && readsFiles && hasName(given[0]?.text ?? '');
    });
  },
};
/** The second job of `file_inspect`. A call can do both, because its list takes files too. */
const gitChanges: Job = {
  name: 'See what changed in Git',
  tool: 'file_inspect',
  // > A format of one's own and a search through the history are questions that the tool does not answer.
  shell: command(
    git('(?:diff|log|show)'),
    String.raw`--(?:format|pretty|check|quiet|grep|follow)|\s-[GLS]`,
  ),
  isMeant: (call) => filesOf(call).some((file) => inGit.test(file)),
  since: '0.40.0',
};
jobs.push(nameSearch, gitChanges);

const devRoutine = new RegExp(
  `${start}${before}(?:just\\s+(?!-)|(?:bun|npm|pnpm)\\s+run\\s|(?:(?:ba|z)?sh\\s+)?(?:\\./)?agents/dev/)`,
);
const script = String.raw`\.(?:sh|zsh|bash|ps1|py|[mc]?[jt]s)\b`;
const inlineScript = new RegExp(
  String.raw`\b(?:python3?|node|bun|deno)\s+(?:-I?[ce]\b|-\s*<<|<<)|>\s*${word}${script}["']?\s*<<|<<[^\n]*>\s*\S*${script}`,
);
const temporary = /(?:^|[\\/])(?:te?mp|scratchpad)(?:[\\/]|$)/i;
const check = new RegExp(
  `${start}${before}(?:(?:just|(?:bun|npm|pnpm)(?:\\s+run)?)\\s+(?:check|test|lint)|(?:uv\\s+run\\s+|bunx\\s+|npx\\s+)?(?:pytest|tsc|ruff|eslint|prettier|vitest|mypy))\\b`,
);

const quoted = new RegExp(String.raw`(${shellWithText})?("(?:[^"\\]|\\.)*"|'[^']*')`, 'g');

/**
 * Empties quoted texts, such as a message that mentions a command. What stays is a single word,
 * the text that a shell runs, and a `$(...)` in double quotes.
 */
function withoutQuotedText(shell: string): string {
  return shell.replace(quoted, (all, shellBefore: string | undefined, text: string) => {
    const [quote, inside] = [text[0]!, text.slice(1, -1)];
    if (shellBefore) return shellBefore + quote + withoutQuotedText(inside) + quote;
    if (!/[\s;&|()]/.test(inside)) return all;
    const runs = quote === '"' ? inside.indexOf('$(') : -1;
    return runs < 0 ? '""' : `"" ${inside.slice(runs)}`;
  });
}

/**
 * The part of a shell text that runs. A comment does not, and neither does a text that the command
 * only writes into a file or hands to another program, such as a document or a commit message.
 */
export function whatRuns(shell: string): string {
  const commands = shell
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, '')
    // > Without its end line, a `<<` is a shift such as `1<<2`, not a heredoc, and it stays.
    .replace(
      /^(.*?)<<-?[ \t]*(["']?)(\w+)\2(.*)\r?\n([\s\S]*?)\n[ \t]*\3[ \t]*(?=\r?\n|$)/gm,
      (_, first: string, _quote, _end, last: string, body: string) => {
        const line = first + last;
        const runs =
          /\.(?:sh|zsh|bash)\b/.test(line) || /\b(?:(?:ba|z)?sh|ssh|wsl(?:\.exe)?)\b/.test(line);
        return runs ? `${line}\n${body}` : line;
      },
    )
    .replace(/(^|\s)#\s.*$|^\s*#.*$/gm, '$1');
  return withoutQuotedText(commands);
}

// ===============================================================
// Read the logs
// ===============================================================

interface Call {
  id: string;
  session: string;
  at: string;
  model: string;
  tool: string;
  input: Record<string, unknown>;
  /** Characters of the result. */
  output: number;
  /** A pantry tool answered that it did not do the job. */
  refused: boolean;
  /** Working folder of the session when it made the call. */
  folder: string;
  /** The pantry tools that the agent had at this moment. */
  available: ReadonlySet<string>;
  /** The pantry with which the session started. It keeps that one until it is restarted. */
  version?: string;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The pantry's name of a tool. The full name holds the server, and older logs have one server
 *  for all tools. Older logs also have the Git tools without `git_` in front, and
 *  `dev_routines_list`, which `repo_env_overview` has replaced. */
const pantryTool = (name: unknown) =>
  /^mcp__(?:plugin_pantry_)?pantry(?:-git|-images|-web)?__(\w+)$/
    .exec(textOf(name))?.[1]
    ?.replace(/^(?=deliver_|worktree_)/, 'git_')
    .replace(/^dev_routines_list$/, 'repo_env_overview');

/** Every call in the logs, once, even if a second log should repeat it. */
export function readCalls(folders: string[]): Call[] {
  const calls = new Map<string, Call>();
  const versions = new Map<string, string>();
  for (const folder of folders)
    for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort())
      if (file.endsWith('.jsonl')) {
        const session = sessionOf(file);
        const version = readLog(path.join(folder, file), session, calls);
        if (version && !versions.has(session)) versions.set(session, version);
      }
  for (const call of calls.values()) call.version = versions.get(call.session);
  return [...calls.values()].sort((one, other) => one.at.localeCompare(other.at));
}

/**
 * The session of a log, whether the folder given is the projects folder or one project's folder.
 * > A subagent's log lies in a folder that has the name of its session, below `subagents`.
 */
function sessionOf(file: string): string {
  const parts = file.split(/[\\/]/);
  const subagents = parts.indexOf('subagents');
  return subagents > 0 ? parts[subagents - 1]! : (parts.at(-1) ?? file).replace(/\.jsonl$/, '');
}

/** Returns the version of the pantry whose folder the log names first, if it names one. */
function readLog(file: string, session: string, calls: Map<string, Call>): string | undefined {
  let available: ReadonlySet<string> = new Set();
  const log = readFileSync(file, 'utf8');
  for (const line of log.split('\n')) {
    const entry = parsed(line);
    if (!entry) continue;
    if (entry.attachment?.type === 'deferred_tools_delta') {
      const names = (list: unknown) =>
        (Array.isArray(list) ? list : []).flatMap((name) => pantryTool(name) ?? []);
      const removed = names(entry.attachment.removedNames);
      available = new Set(
        [...available, ...names(entry.attachment.addedNames)].filter(
          (name) => !removed.includes(name),
        ),
      );
    }
    const content = Array.isArray(entry.message?.content) ? entry.message.content : [];
    for (const block of content) {
      // > Other entries repeat the messages that were sent, so only these two types count.
      if (entry.type === 'assistant' && block.type === 'tool_use' && !calls.has(block.id))
        calls.set(block.id, {
          id: block.id,
          session,
          at: textOf(entry.timestamp),
          model: textOf(entry.message.model),
          tool: block.name,
          input: block.input ?? {},
          output: 0,
          refused: false,
          folder: textOf(entry.cwd),
          available,
        });
      const call =
        entry.type === 'user' && block.type === 'tool_result' && calls.get(block.tool_use_id);
      if (call) {
        const text = resultText(block.content);
        call.output = text.length;
        call.refused =
          block.is_error === true || /^\{"status":"(?:blocked|failure|partial|unknown)"/.test(text);
      }
    }
  }
  return /ltcook-pantry[\\/]+pantry[\\/]+(\d+\.\d+\.\d+)/.exec(log)?.[1];
}

/** The format is Claude Code's own and not documented, so nothing about it is certain. */
function parsed(line: string): any {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((part) => textOf(part?.text)).join('\n') : '';
}

// ===============================================================
// Count
// ===============================================================

export interface Choice {
  job: string;
  by: 'pantry' | 'hand' | 'hand, no tool';
  refused: boolean;
  /** The work was done in the pantry's own repository. */
  own: boolean;
  call: Call;
}

/** A call can do several jobs, such as a script that commits and pushes. Each counts once. */
export function choices(calls: Call[]): Choice[] {
  return calls.flatMap((call) => {
    const own = /ltcook-pantry(?![\w-])/.test(`${JSON.stringify(call.input)} ${call.folder}`);
    const shell = shellOf(call);
    // > A new repository in a shell text is a test or a demonstration, and not a delivery.
    const runs = shell && !command(git('init')).test(shell) ? shell : '';
    const called = pantryTool(call.tool);
    return jobs.flatMap(({ name, tool, shell: pattern, builtIn, isMeant, since }): Choice[] => {
      const choice = { job: name, refused: call.refused, own, call };
      if (called === tool) return !isMeant || isMeant(call) ? [{ ...choice, by: 'pantry' }] : [];
      if (!pattern?.test(runs) && !builtIn?.(call)) return [];
      // > Claude Code loads `code_trace` at once, so no list in the log names it.
      const isThere =
        call.available.has(tool === 'code_trace' ? 'file_inspect' : tool) &&
        (!since || isSince(call.version, since));
      return [{ ...choice, by: isThere ? 'hand' : 'hand, no tool' }];
    });
  });
}

const isSince = (version: string | undefined, first: string) =>
  version !== undefined && version.localeCompare(first, 'en', { numeric: true }) >= 0;

/** The shell text of a call, also when it writes a shell script to run later. */
function shellOf({ tool, input }: Call): string {
  if (tool === 'Bash' || tool === 'PowerShell') return whatRuns(textOf(input.command));
  return tool === 'Write' && /\.(?:sh|zsh|bash|ps1)$/.test(textOf(input.file_path))
    ? whatRuns(textOf(input.content))
    : '';
}

// ===============================================================
// Report
// ===============================================================

const table = (head: string[], rows: (string | number)[][]) =>
  [head, head.map((_, index) => (index ? '---:' : '---')), ...rows]
    .map((row) => `| ${row.join(' | ')} |`)
    .join('\n');

function share(found: Choice[]): string {
  const pantry = found.filter(({ by }) => by === 'pantry').length;
  const all = pantry + found.filter(({ by }) => by === 'hand').length;
  return all ? `${pantry} of ${all}` : '–';
}

export function report(calls: Call[], long = 10_000): string {
  if (!calls.length) return 'These logs hold no calls in this time.';
  const found = choices(calls);
  const had = new Set(calls.filter((call) => call.available.size).map((call) => call.session));
  const sessions = [...new Set(calls.map((call) => call.session))];
  const own = found.filter((choice) => choice.own);
  const elsewhere = found.filter((choice) => !choice.own);
  const of = (list: Choice[], job: string) => list.filter((choice) => choice.job === job);
  const models = [
    ...new Set(found.filter(({ by }) => by !== 'hand, no tool').map(({ call }) => call.model)),
  ];
  const shells = calls.filter(({ tool }) => tool === 'Bash' || tool === 'PowerShell');
  const isCheck = (call: Call) => check.test(shellOf(call));
  const size = (list: Call[]) => list.reduce((sum, { output }) => sum + output, 0);
  const output = (name: string, list: Call[]) => {
    const tooLong = list.filter((call) => call.output > long);
    return [name, list.length, size(list), tooLong.length, size(tooLong)];
  };
  return [
    `${calls.length} calls in ${sessions.length} sessions, ${calls[0]?.at.slice(0, 10)} to ${calls.at(-1)?.at.slice(0, 10)}. The pantry was connected in ${had.size} of them.`,
    '## Pantry tool or by hand, while the agent had the tool',
    table(
      ['Job', 'Tool', 'In the pantry', 'Elsewhere', 'Not completed', 'By hand without the tool'],
      jobs.map(({ name, tool }) => [
        name,
        `\`${tool}\``,
        share(of(own, name)),
        share(of(elsewhere, name)),
        of(found, name).filter(({ by, refused }) => by === 'pantry' && refused).length,
        of(found, name).filter(({ by }) => by === 'hand, no tool').length,
      ]),
    ),
    '## By model',
    table(
      ['Job', ...models],
      jobs.map(({ name }) => [
        name,
        ...models.map((model) => share(of(found, name).filter(({ call }) => call.model === model))),
      ]),
    ),
    '## By version with which a session started',
    table(
      [
        'Version',
        'Sessions',
        ...['file_inspect', 'code_trace', 'git_deliver_status'].map((tool) => `\`${tool}\``),
        '`file_inspect` for Git',
      ],
      [
        ...new Set(
          calls.filter(({ session }) => had.has(session)).map(({ version }) => version ?? ''),
        ),
      ]
        .sort((one, other) => one.localeCompare(other, 'en', { numeric: true }))
        .map((version) => {
          const its = found.filter(({ call }) => (call.version ?? '') === version);
          const inIt = calls.filter(
            (call) => had.has(call.session) && (call.version ?? '') === version,
          );
          return [
            version || 'not named',
            new Set(inIt.map(({ session }) => session)).size,
            ...['file_inspect', 'code_trace', 'git_deliver_status'].map((tool) =>
              share(of(its, jobs.find((job) => job.tool === tool)!.name)),
            ),
            share(of(its, gitChanges.name)),
          ];
        }),
    ),
    '## By session with the pantry',
    table(
      ['Session', 'First call', 'In the pantry', 'Elsewhere'],
      sessions
        .filter((session) => had.has(session))
        .map((session) => [
          session.slice(0, 8),
          calls.find((call) => call.session === session)!.at.slice(0, 10),
          share(own.filter(({ call }) => call.session === session)),
          share(elsewhere.filter(({ call }) => call.session === session)),
        ]),
    ),
    '## Other pantry tools, dev routines and scripts',
    table(
      ['What', 'Calls'],
      [
        ...['repo_env_overview', 'web_content', 'web_verify'].map((tool) => [
          `\`${tool}\``,
          calls.filter((call) => pantryTool(call.tool) === tool).length,
        ]),
        ['Ran a dev routine', calls.filter((call) => devRoutine.test(shellOf(call))).length],
        ['Wrote a script to use once', calls.filter(wroteScript).length],
      ],
    ),
    `## Shell output, long above ${long.toLocaleString('en')} characters`,
    table(
      ['Output of', 'Calls', 'Characters', 'Long', 'Characters in long ones'],
      [
        output('Checks', shells.filter(isCheck)),
        output(
          'Everything else',
          shells.filter((call) => !isCheck(call)),
        ),
      ],
    ),
  ].join('\n\n');
}

function wroteScript({ tool, input }: Call): boolean {
  if (tool === 'Write') {
    const file = textOf(input.file_path);
    return temporary.test(file) && new RegExp(`${script}$`).test(file);
  }
  return (tool === 'Bash' || tool === 'PowerShell') && inlineScript.test(textOf(input.command));
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      since: { type: 'string', default: '' },
      until: { type: 'string', default: '9999' },
    },
  });
  const configured = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
  // > A session on Windows can work in a repository inside WSL, and its log stays on Windows.
  const windows = process.env.WSL_DISTRO_NAME
    ? readdirSync('/mnt/c/Users').map((user) => `/mnt/c/Users/${user}/.claude/projects`)
    : [];
  const folders = positionals.length
    ? positionals
    : [path.join(configured, 'projects'), ...windows.filter((each) => existsSync(each))];
  const calls = readCalls(folders).filter(({ at }) => at >= values.since && at < values.until);
  // > The test runs of this repository start in a temporary folder, and they are no real work.
  const first = new Map(calls.toReversed().map(({ session, folder }) => [session, folder]));
  const isTrial = ({ session }: Call) =>
    /^(?:\/\/wsl[^/]*\/[^/]+)?\/(?:private\/)?tmp\//.test(
      first.get(session)!.replaceAll('\\', '/'),
    );
  const trials = new Set(calls.filter(isTrial).map(({ session }) => session)).size;
  const real = positionals.length ? calls : calls.filter((call) => !isTrial(call));
  console.log(report(real));
  if (real.length < calls.length)
    console.log(`\nLeft out: ${trials} sessions that started in a temporary folder.`);
}
