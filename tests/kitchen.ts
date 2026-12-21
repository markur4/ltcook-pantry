/** A throwaway Git repository with stand-ins for GitHub, for the tests of the tools. */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTurns } from '../src/git/turns.js';
import { createDeliverEngine } from '../src/deliver/engine.js';
import { createDeliverTools, type DeliverResult } from '../src/deliver/seam.js';
import { createRun, type Run, type RunResult } from '../src/place/run.js';
import { createWorktreeTools } from '../src/worktree/tools.js';

/** What comes back from a program that did not finish in time. */
export const tooLate = (seconds = 30) => ({
  ...{ code: 1, stdout: '', stderr: '', timedOut: true, seconds },
});

/** The same `run`, in which something else answers for one command of a program. */
export function withGit(run: Run, command: string, reply: () => Promise<RunResult>): Run {
  return Object.assign(
    (...[place, program, args, options]: Parameters<Run>) =>
      [program, ...args].includes(command) ? reply() : run(place, program, args, options),
    { commandLine: run.commandLine },
  );
}

const places: string[] = [];
/** Remove what the tests of one file made. */
export function cleanKitchens() {
  for (const place of places.splice(0)) rmSync(place, { recursive: true, force: true });
}

/**
 * A real repository on `main` with one commit, optionally with a GitHub-like remote. `ssh` is
 * a script that stands in for a key that does not work. `seconds` shortens every time limit.
 */
export function kitchen({
  remote = false,
  gh = true,
  ssh,
  seconds = Infinity,
  worktrees = 'worktrees',
}: { remote?: boolean; gh?: boolean; ssh?: string; seconds?: number; worktrees?: string } = {}) {
  // > Git and `just` resolve links, and macOS reaches its temporary folder through one.
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'pantry-')));
  places.push(base);
  const at = (...parts: string[]) => path.join(base, ...parts);
  const bin = at('bin');
  mkdirSync(bin);
  const script = (name: string, body: string) => {
    writeFileSync(at(name), `#!/bin/sh\n${body}\n`);
    chmodSync(at(name), 0o755);
    return at(name);
  };
  if (!gh) for (const tool of ['git', 'sh']) symlinkSync(Bun.which(tool)!, at('bin', tool));
  if (gh) script('bin/gh', `exec node '${path.join(import.meta.dir, 'fake-gh.mjs')}' "$@"`);
  writeFileSync(at('gh.json'), JSON.stringify({ pulls: [], calls: [] }));
  writeFileSync(at('config'), '[user]\nname = Cook\nemail = cook@example.com\n');
  // > Git calls this program for https addresses. It notes the login that Git found, then
  // > serves the local repository.
  mkdirSync(at('exec'));
  script(
    'exec/git-remote-https',
    `printf 'protocol=https\\nhost=github.com\\n\\n' |
  GIT_ASKPASS=false GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null >> '${at('logins')}'
while read -r command service; do
  case "$command" in
    capabilities) printf 'connect\\n\\n' ;;
    connect) echo; exec git "\${service#git-}" '${at('remote.git')}' ;;
  esac
done`,
  );
  const env = {
    ...process.env,
    PATH: gh ? `${bin}:${process.env.PATH}` : bin,
    GIT_CONFIG_GLOBAL: at('config'),
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_EXEC_PATH: at('exec'),
    FAKE_GH_STATE: at('gh.json'),
    FAKE_GH_REPOSITORY: at('remote.git'),
    AGENT_WORKTREES: worktrees && at(worktrees),
    HOME: base,
  };
  const repo = at('menu');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  };
  mkdirSync(repo);
  git('init', '--quiet', '-b', 'main');
  write('menu.md', 'soup\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'start');
  if (remote) {
    git('init', '--quiet', '--bare', '-b', 'main', at('remote.git'));
    git('remote', 'add', 'origin', 'https://github.com/cook/menu.git');
    git('push', '--quiet', '-u', 'origin', 'main');
  }
  if (ssh) {
    git('remote', 'set-url', 'origin', 'git@github.com:cook/menu.git');
    git('config', 'core.sshCommand', script('ssh', ssh));
  }
  const started = createRun(env, false);
  const run: Run = Object.assign(
    (...[place, command, args, options]: Parameters<Run>) =>
      started(place, command, args, {
        ...options,
        timeoutSeconds: Math.min(options.timeoutSeconds, seconds),
      }),
    { commandLine: started.commandLine },
  );
  const mutations: string[] = [];
  const host: { refuses: boolean; onMutation?: (mutation: string) => unknown } = {
    refuses: false,
  };
  const inTurn = createTurns();
  const tools = createDeliverTools({
    // > `false` keeps this PATH, so that the stand-in `gh` wins over a real one.
    engine: createDeliverEngine({ run, inTurn }),
    host: {
      authorize: async ({ mutation }) => {
        if (mutation && host.refuses) return { allowed: false, reason: 'Paused.' };
        if (mutation) mutations.push(mutation);
        if (mutation) host.onMutation?.(mutation);
        return { allowed: true, scopeId: 'test', scope: undefined };
      },
    },
    onUnexpectedError: () => {}, // < Some tests cause these on purpose.
  });
  const deliver = (action: string, input: object = {}, signal = new AbortController().signal) =>
    tools
      .find(({ name }) => name === `git_deliver_${action}`)!
      .invoke(input, {
        workspace: repo,
        signal,
      }) as Promise<DeliverResult>;
  const worktree = (action: string, input: object, workspace = repo) =>
    createWorktreeTools({ run, inTurn })
      .find(({ name }) => name === `git_worktree_${action}`)!
      .invoke(input, { workspace, signal: new AbortController().signal }) as Promise<DeliverResult>;
  /** A branch with one committed change. Returns its commit. */
  const cook = (branch: string, dish = branch) => {
    git('switch', '--quiet', '-c', branch);
    write(`${dish}.md`, `${dish}\n`);
    git('add', '.');
    git('commit', '--quiet', '-m', dish);
    return git('rev-parse', 'HEAD');
  };
  const github = () => JSON.parse(readFileSync(at('gh.json'), 'utf8'));
  return {
    at,
    repo,
    env,
    git,
    write,
    script,
    deliver,
    worktree,
    cook,
    mutations,
    host,
    github,
    run,
  };
}
