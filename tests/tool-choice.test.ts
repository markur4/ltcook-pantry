import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { choices, readCalls, report } from '../evals/tool-choice/count.js';

const folder = mkdtempSync(path.join(tmpdir(), 'tool-choice-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const pantry = (tool: string) => `mcp__plugin_pantry_pantry__${tool}`;
const connected = (...tools: string[]) => ({
  type: 'attachment',
  attachment: { type: 'deferred_tools_delta', addedNames: tools.map(pantry), removedNames: [] },
});
let calls = 0;
const call = (name: string, input: object, id = `call${++calls}`) => ({
  type: 'assistant',
  timestamp: '2026-12-01T12:00:00Z',
  cwd: '/home/cook/pies',
  message: { model: 'claude', content: [{ type: 'tool_use', id, name, input }] },
});
const bash = (command: string, id?: string) => call('Bash', { command }, id);
const result = (id: string, content: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
});

/** Writes one log and returns what was chosen for each job. */
function chosen(entries: object[], file = `project/session${++calls}.jsonl`): string[] {
  const root = mkdtempSync(path.join(folder, 'logs-'));
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), entries.map((entry) => JSON.stringify(entry)).join('\n'));
  return choices(readCalls([root])).map(({ job, by, own }) => `${job}: ${by}${own ? ', own' : ''}`);
}
/** What a shell command counts as, when the agent has the matching tool. */
const byHand = (command: string) =>
  chosen([
    connected(
      ...['deliver_commit', 'deliver_push', 'deliver_pr', 'deliver_merge', 'deliver_status'],
      ...['deliver_comment', 'worktree_create', 'worktree_remove', 'file_inspect'],
    ),
    bash(command),
  ]).map((choice) => choice.replace(': hand', ''));

test('counts a tool and the same job by hand only while the agent has the tool', () => {
  expect(
    chosen([
      bash('git commit -m Early'),
      connected('deliver_commit'),
      bash('git commit -m Late'),
      call(pantry('deliver_commit'), { checkout: '/home/cook/ltcook-pantry' }),
      // > The name since the Git tools share a prefix.
      call(pantry('git_deliver_commit'), {}),
    ]),
  ).toEqual(['Commit: hand, no tool', 'Commit: hand', 'Commit: pantry, own', 'Commit: pantry']);
});

test('counts a tool under the full name with its own server', () => {
  const tool = 'mcp__plugin_pantry_pantry-git__git_deliver_commit';
  const attachment = { type: 'deferred_tools_delta', addedNames: [tool], removedNames: [] };
  expect(
    chosen([{ type: 'attachment', attachment }, bash('git commit -m Late'), call(tool, {})]),
  ).toEqual(['Commit: hand', 'Commit: pantry']);
});

test('counts a search for a name as the job of code_trace', () => {
  const name = 'Search for a name such as `saveOrder`';
  const there = connected('file_inspect');
  const inWsl = `wsl -d fedora -- zsh -ic 'cd /home/cook/pies && grep -rn "bakePie" src'`;
  for (const searched of [
    ...[bash('cd src && rg "bakePie|cutPie"'), bash('git grep bakePie'), bash(inWsl)],
    call('Grep', { pattern: 'function bakePie' }),
  ])
    expect(chosen([there, searched])).toEqual([`${name}: hand`]);
  for (const other of [
    'grep -rn salt src',
    'git branch | grep bakePie',
    'echo "grep -rn bakePie src"',
  ])
    expect(chosen([there, bash(other)])).toEqual([]);
  expect(chosen([there, call(pantry('code_trace'), {})])).toEqual([`${name}: pantry`]);
});

test('names the version with which a session started', () => {
  const root = mkdtempSync(path.join(folder, 'logs-'));
  const at = (version: string) => ({
    content: `/plugins/cache/ltcook-pantry/pantry/${version}/skills`,
  });
  const entries = [at('0.9.0'), connected('file_inspect'), bash('cat menu.md'), at('0.10.0')];
  writeFileSync(
    path.join(root, 'a.jsonl'),
    entries.map((entry) => JSON.stringify(entry)).join('\n'),
  );
  expect(report(readCalls([root]))).toContain('| 0.9.0 | 1 | 0 of 1 | – | – | – |');
});

test('counts what changed in Git only since the version that shows it', () => {
  const job = 'See what changed in Git';
  const session = (version: string, ...entries: object[]) =>
    chosen([
      { content: `/plugins/cache/ltcook-pantry/pantry/${version}/skills` },
      connected('file_inspect'),
      ...entries,
    ]);
  const inspect = (file: unknown) => call(pantry('file_inspect'), { file });
  expect(session('0.39.2', bash('git diff main...HEAD'))).toEqual([`${job}: hand, no tool`]);
  for (const byHand of ['git diff main...HEAD', 'git -C ../pies log -5', 'git show HEAD~1'])
    expect(session('0.40.0', bash(byHand))).toEqual([`${job}: hand`]);
  for (const other of ['git log --format=%H', 'git diff --check', 'git status'])
    expect(session('0.40.0', bash(other))).toEqual([]);
  for (const file of ['main...HEAD', 'changes', 'HEAD~2', '1a2b3c4', 'main:src/pie.ts', '...side'])
    expect(session('0.40.0', inspect(file))).toEqual([`${job}: pantry`]);
  for (const file of [
    'src/pie.ts:bake',
    '../pies/menu.md',
    'C:/pies/menu.md',
    'changes.md',
    'src/../menu.md',
    'Headings',
  ])
    expect(session('0.40.0', inspect(file))).toEqual([expect.not.stringContaining('Git')]);
  expect(session('0.40.0', inspect(['main...HEAD', 'menu.md']))).toHaveLength(2);
});

test('stops counting the tool once the session removes it', () => {
  expect(
    chosen([
      connected('deliver_push'),
      {
        type: 'attachment',
        attachment: {
          type: 'deferred_tools_delta',
          addedNames: [],
          removedNames: [pantry('deliver_push')],
        },
      },
      bash('git push'),
    ]),
  ).toEqual(['Push a branch: hand, no tool']);
});

test('counts a call once, however often the logs repeat it', () => {
  const repeated = bash('git push', 'same');
  expect(
    chosen([
      connected('deliver_push'),
      repeated,
      repeated,
      { ...repeated, type: 'api-request-blob' },
    ]),
  ).toEqual(['Push a branch: hand']);
});

test('finds the commands that agents really write', () => {
  expect(byHand('cd x && git add -A && timeout 60 git -C "/a b" -c k=v commit -F m')).toEqual([
    'Commit',
  ]);
  expect(byHand(`wsl -d fedora -e bash -c "git push -q -u origin fix/pie"`)).toEqual([
    'Push a branch',
  ]);
  expect(byHand('wsl.exe -d fedora -- /usr/bin/gh pr edit 3 --title Pie')).toEqual([
    'Open or edit a pull request',
  ]);
  expect(byHand('url=$(gh pr comment 3 --body-file pie.md)')).toEqual([
    'Comment on a pull request',
  ]);
  expect(byHand("cat > go.sh <<'EOF'\ngit commit -m Pie\ngh pr merge 3 --merge\nEOF")).toEqual([
    'Commit',
    'Merge a pull request',
  ]);
  expect(byHand('gh pr view 3 --json state,mergeable; gh pr checks 3')).toEqual([
    'Look at a pull request',
  ]);
  expect(byHand('git worktree add ../pie -b feat/pie; git worktree remove ../pie')).toEqual([
    'Create a worktree',
    'Remove a worktree',
  ]);
  expect(byHand('gh pr view 3 -R cook/pies')).toEqual(['Look at a pull request']);
  for (const command of [
    "sed -n '/^## Pie/,/^## Soup/p' docs/menu.md | head -40",
    'head -3 session.jsonl',
    'cat menu.xml',
  ])
    expect({ command, counts: byHand(command) }).toEqual({
      command,
      counts: ['Read a JSON, JSONL, YAML, TOML, XML, CSV or Markdown file'],
    });
});

test('finds a command inside a quoted text that a shell runs', () => {
  for (const command of [
    'wsl.exe -d fedora -e git push',
    `wsl -d fedora -e zsh -lc 'cd /home/cook/pies && git push -q origin feat/main-menu'`,
    'powershell -Command "git push"',
    'echo "pushed: $(git push 2>&1 | tail -1)"',
    "git branch # the cook's branch\ngit push",
  ])
    expect({ command, counts: byHand(command) }).toEqual({ command, counts: ['Push a branch'] });
  expect(byHand('gh -R cook/pies pr create --title Pie')).toEqual(['Open or edit a pull request']);
  expect(byHand('cat "docs/menu.md"')).toEqual([
    'Read a JSON, JSONL, YAML, TOML, XML, CSV or Markdown file',
  ]);
  expect(byHand('git commit -m "docs: pie; git push later"')).toEqual(['Commit']);
  expect(byHand('gh pr create --title Pie --body "Bake (git push) it"')).toEqual([
    'Open or edit a pull request',
  ]);
});

test('leaves out what the tools do not offer, and commands that are only mentioned', () => {
  for (const command of [
    'git commit --amend --no-edit',
    'git push --force-with-lease',
    'git push origin main',
    'git push origin refs/tags/pie',
    'git push origin --delete feat/pie',
    'gh pr edit 3 --add-label pie',
    'gh pr merge 3 --squash',
    'gh pr view 3 --json files',
    'git worktree add --detach /tmp/pie HEAD',
    'git init -q && git commit -qm base',
    '# git push\ngit log --grep commit',
    'echo "then run git push"',
    'grep -n "`gh pr checks` or `git push`" src/pie.ts',
    'git branch | head -3 > pie.md',
    "cat > guide.md <<'EOF'\ngit push\nEOF",
    "python3 - <<'PY'\ngit commit\nPY",
    "cat > guide.md <<'EOF'\r\ngit push\r\nEOF",
    'head -3 session.log',
    'echo "then git push"',
    'grep -c "git push" log.txt',
    'git commit-tree HEAD',
    'git push origin HEAD:main',
  ])
    expect({ command, counts: byHand(command) }).toEqual({ command, counts: [] });
});

test('reads a << without an end line as a shift, and keeps the command after it', () => {
  expect(byHand('node -e "console.log(1<<2)"\ngit commit -m Pie')).toEqual(['Commit']);
});

test('reads a subagent as part of its session, and the size and outcome of results', () => {
  const root = mkdtempSync(path.join(folder, 'logs-'));
  mkdirSync(path.join(root, 'project/abc/subagents'), { recursive: true });
  const write = (file: string, entries: object[]) =>
    writeFileSync(path.join(root, file), entries.map((entry) => JSON.stringify(entry)).join('\n'));
  write('project/abc.jsonl', [
    connected('deliver_push', 'web_fetch'),
    call(pantry('deliver_push'), {}, 'push'),
    result('push', '{"status":"blocked","code":"NOT_PUSHED"}'),
    call('WebFetch', { url: 'https://example.com/pie' }, 'large'),
    result('large', 'x'.repeat(5_000)),
    call('WebFetch', { url: 'https://example.com/salt' }, 'small'),
    result('small', '{}'),
  ]);
  write('project/abc/subagents/agent-1.jsonl', [
    bash('just check', 'check'),
    result('check', 'x'.repeat(20_000)),
  ]);
  const text = report(readCalls([root]));
  expect(text).toContain('4 calls in 1 sessions');
  expect(text).toContain('| Push a branch | `git_deliver_push` | – | 1 of 1 | 1 | 0 |');
  expect(text).toContain('| `web_fetch` | – | 0 of 2 | 0 | 0 |');
  expect(text).toContain('| Checks | 1 | 20000 | 1 | 20000 |');
  expect(text).toContain('| Ran a dev routine | 1 |');
  expect(report([])).toBe('These logs hold no calls in this time.');
});

test('reads a project folder given as the argument, with its subagents in the same session', () => {
  const root = mkdtempSync(path.join(folder, 'logs-'));
  mkdirSync(path.join(root, 'abc/subagents'), { recursive: true });
  const write = (file: string, entries: object[]) =>
    writeFileSync(path.join(root, file), entries.map((entry) => JSON.stringify(entry)).join('\n'));
  write('abc.jsonl', [connected('deliver_push'), call(pantry('deliver_push'), {}, 'push')]);
  write('abc/subagents/agent-1.jsonl', [bash('git push', 'sub')]);
  expect(readCalls([root]).map(({ session }) => session)).toEqual(['abc', 'abc']);
});
